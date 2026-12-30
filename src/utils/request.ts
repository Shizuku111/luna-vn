import { fetch } from "@tauri-apps/plugin-http";
import {
  getBangumiMaxConcurrent,
  subscribeBangumiMaxConcurrency,
} from "@/features/bangumi/bangumiConcurrency";
import {
  BANGUMI_API_BASE,
  BANGUMI_USER_AGENT,
} from "@/features/bangumi/constants";
import { getStoredToken } from "@/features/bangumi/storage/tokenStorage";
import { BangumiApiError } from "@/features/bangumi/types";

type QueryValue = string | number | boolean | null | undefined;
type QueryParams = Record<string, QueryValue>;

export type ApiRequestOptions = {
  url: string;
  params?: QueryParams;
  data?: unknown;
  errorMessage?: string;
  withToken?: boolean;
};

let activeBangumiRequests = 0;
const bangumiWaiters: Array<() => void> = [];

const MAX_REQUEST_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 400;
const RETRY_MAX_DELAY_MS = 5000;
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

function parseRetryAfter(response: Response): number | null {
  const raw = response.headers.get("Retry-After");
  if (!raw) return null;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const date = Date.parse(raw);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }
  return null;
}

function pumpBangumiWaiters() {
  while (
    bangumiWaiters.length > 0 &&
    activeBangumiRequests < getBangumiMaxConcurrent()
  ) {
    const next = bangumiWaiters.shift();
    if (!next) break;
    activeBangumiRequests += 1;
    next();
  }
}

subscribeBangumiMaxConcurrency(pumpBangumiWaiters);

function acquireBangumiSlot(): Promise<void> {
  if (activeBangumiRequests < getBangumiMaxConcurrent()) {
    activeBangumiRequests += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    bangumiWaiters.push(resolve);
  });
}

function releaseBangumiSlot() {
  activeBangumiRequests = Math.max(0, activeBangumiRequests - 1);
  pumpBangumiWaiters();
}

async function withBangumiConcurrencyLimit<T>(
  run: () => Promise<T>,
): Promise<T> {
  await acquireBangumiSlot();
  try {
    return await run();
  } finally {
    releaseBangumiSlot();
  }
}

function resolveUrl(url: string, params?: QueryParams) {
  const absolute = /^https?:\/\//i.test(url)
    ? url
    : `${BANGUMI_API_BASE}/${url.replace(/^\//, "")}`;
  const resolved = new URL(absolute);

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value == null) continue;
      resolved.searchParams.set(key, String(value));
    }
  }

  return resolved.toString();
}

async function request<T>(
  method: "GET" | "POST",
  {
    url,
    params,
    data,
    errorMessage,
    withToken = true,
  }: ApiRequestOptions,
): Promise<T> {
  return withBangumiConcurrencyLimit(async () => {
    const token = (await getStoredToken())?.trim() || null;
    const query: QueryParams = { ...params };

    const headers: Record<string, string> = {
      "User-Agent": BANGUMI_USER_AGENT,
      Accept: "application/json",
      // 空值会让 plugin-http 省略自动注入的 WebView Origin，bgm.tv 的 Cloudflare 会对此返回 403
      Origin: "",
    };

    if (data !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    if (withToken && token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const init: RequestInit = {
      method,
      headers,
    };

    if (data !== undefined) {
      init.body = JSON.stringify(data);
    }

    const resolvedUrl = resolveUrl(url, query);

    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await fetch(resolvedUrl, init);
      } catch (err) {
        if (attempt < MAX_REQUEST_ATTEMPTS - 1) {
          await sleep(
            Math.min(
              RETRY_MAX_DELAY_MS,
              RETRY_BASE_DELAY_MS * 2 ** attempt,
            ),
          );
          continue;
        }
        throw err;
      }

      if (response.ok) {
        return (await response.json()) as T;
      }

      if (
        RETRYABLE_STATUSES.has(response.status) &&
        attempt < MAX_REQUEST_ATTEMPTS - 1
      ) {
        const delay =
          parseRetryAfter(response) ??
          RETRY_BASE_DELAY_MS * 2 ** attempt;
        try {
          await response.body?.cancel();
        } catch {
          // ignore body cancel failures before retrying
        }
        await sleep(Math.min(RETRY_MAX_DELAY_MS, Math.max(0, delay)));
        continue;
      }

      throw new BangumiApiError(
        `${errorMessage ?? "请求失败"}（${response.status}）`,
        response.status,
      );
    }
  });
}

export const api = {
  get<T>(options: Omit<ApiRequestOptions, "data">) {
    return request<T>("GET", options);
  },
  post<T>(options: ApiRequestOptions) {
    return request<T>("POST", options);
  },
};
