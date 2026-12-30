import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { MessagePlugin } from "@/components/Message";
import { getShowNsfw } from "@/features/settings";
import { formatTimestampToDateTime } from "@/utils/format";
import { openExternalUrl } from "@/utils/externalUrl";
import {
  getMe,
  getSubjectById,
  getTokenStatus,
  searchSubjects as searchSubjectsApi,
} from "./api";
import { BangumiContext, type BangumiControllerValue } from "./bangumiContext";
import { BANGUMI_TOKEN_CREATE_URL } from "./constants";
import { isSubjectIdKeyword } from "./filterSearchSubjects";
import {
  deleteStoredToken,
  getStoredToken,
  setStoredToken,
} from "./storage/tokenStorage";
import {
  clearCachedSession,
  getCachedTokenExpires,
  getCachedUser,
  setCachedTokenExpires,
  setCachedUser,
} from "./storage/userCache";
import { BangumiApiError, type BangumiUser } from "./types";

function resolveErrorMessage(err: unknown) {
  if (err instanceof BangumiApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "请求失败";
}

function isAuthFailure(err: unknown) {
  return (
    err instanceof BangumiApiError &&
    (err.status === 401 || err.status === 403)
  );
}

function useBangumiControllerState(): BangumiControllerValue {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<BangumiUser | null>(null);
  const [tokenExpiresAt, setTokenExpiresAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hydrating, setHydrating] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const savedTokenRef = useRef<string | null>(null);

  const syncSession = useCallback(async () => {
    const [meResult, statusResult] = await Promise.allSettled([
      getMe(),
      getTokenStatus(),
    ]);
    if (meResult.status === "rejected") {
      throw meResult.reason;
    }
    const me = meResult.value;
    const expires =
      statusResult.status === "fulfilled" ? statusResult.value.expires : null;

    setUser(me);
    setTokenExpiresAt(
      expires == null ? null : formatTimestampToDateTime(expires),
    );
    await Promise.all([setCachedUser(me), setCachedTokenExpires(expires)]);
    return me;
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      try {
        const [storedToken, cachedUser, cachedExpires] = await Promise.all([
          getStoredToken(),
          getCachedUser(),
          getCachedTokenExpires(),
        ]);

        if (cancelled) return;

        if (storedToken) {
          setToken(storedToken);
          savedTokenRef.current = storedToken.trim();
        }
        if (cachedUser) {
          setUser(cachedUser);
        }
        if (cachedExpires) {
          setTokenExpiresAt(formatTimestampToDateTime(cachedExpires));
        }

        if (storedToken) {
          setLoading(true);
          setError(null);
          try {
            await syncSession();
            if (cancelled) return;
          } catch (err) {
            if (cancelled) return;
            const message = resolveErrorMessage(err);
            setError(message);
            if (isAuthFailure(err)) {
              setUser(null);
              setTokenExpiresAt(null);
              await clearCachedSession();
              MessagePlugin.error(message);
            }
          } finally {
            if (!cancelled) {
              setLoading(false);
            }
          }
        }
      } finally {
        if (!cancelled) {
          setHydrating(false);
        }
      }
    }

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, [syncSession]);

  const openTokenCreatePage = useCallback(async () => {
    await openExternalUrl(BANGUMI_TOKEN_CREATE_URL);
  }, []);

  const logout = useCallback(async () => {
    savedTokenRef.current = null;
    setToken("");
    setUser(null);
    setTokenExpiresAt(null);
    setError(null);
    await deleteStoredToken();
    await clearCachedSession();
  }, []);

  const fetchSession = useCallback(async () => {
    const trimmed = token.trim() || (await getStoredToken())?.trim() || "";
    if (!trimmed) {
      setError("请先填写 Access Token");
      setUser(null);
      setTokenExpiresAt(null);
      return null;
    }

    setLoading(true);
    setError(null);

    try {
      const me = await syncSession();
      MessagePlugin.success("Bangumi 登录成功");
      return me;
    } catch (err) {
      const message = resolveErrorMessage(err);
      setError(message);
      if (isAuthFailure(err)) {
        setUser(null);
        setTokenExpiresAt(null);
        await clearCachedSession();
      }
      MessagePlugin.error(message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [syncSession, token]);

  const saveToken = useCallback(
    async (nextToken = token) => {
      const trimmed = nextToken.trim();
      if (trimmed === (savedTokenRef.current ?? "") && !error) {
        return user;
      }
      setToken(trimmed);
      setError(null);

      if (!trimmed) {
        await logout();
        return null;
      }

      await setStoredToken(trimmed);
      savedTokenRef.current = trimmed;
      return fetchSession();
    },
    [error, fetchSession, logout, token, user],
  );

  const searchSubjects = useCallback(async (keyword: string) => {
    const trimmed = keyword.trim();

    if (isSubjectIdKeyword(trimmed)) {
      try {
        const subject = await getSubjectById(Number(trimmed));
        return [subject];
      } catch (err) {
        if (err instanceof BangumiApiError && err.status === 404) {
          return [];
        }
        throw err;
      }
    }

    const nsfw = await getShowNsfw();
    const result = await searchSubjectsApi({
      keyword: trimmed.replace(/\s+/g, ""),
      filter: { nsfw, type: [4] },
    });
    return result.data ?? [];
  }, []);

  return useMemo(
    () => ({
      token,
      setToken,
      user,
      tokenExpiresAt,
      loading,
      hydrating,
      error,
      isLoggedIn: Boolean(user),
      openTokenCreatePage,
      saveToken,
      fetchMe: fetchSession,
      logout,
      searchSubjects,
    }),
    [
      token,
      user,
      tokenExpiresAt,
      loading,
      hydrating,
      error,
      openTokenCreatePage,
      saveToken,
      fetchSession,
      logout,
      searchSubjects,
    ],
  );
}

export function BangumiProvider({ content }: { content: ReactNode }) {
  const value = useBangumiControllerState();
  return (
    <BangumiContext.Provider value={value}>{content}</BangumiContext.Provider>
  );
}
