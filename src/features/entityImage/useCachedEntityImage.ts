import { useEffect, useState } from "react";
import {
  ensureEntityImage,
  pickRemoteEntityImageUrl,
  resolveEntityImagePath,
  toLocalImageSrc,
  type EntityImageKind,
  type EntityImageSources,
} from "./entityImageCache";

type UseCachedEntityImageOptions = {
  kind: EntityImageKind;
  id: number;
  images?: EntityImageSources;
};

export function useCachedEntityImage({
  kind,
  id,
  images,
}: UseCachedEntityImageOptions): string | null {
  const remoteUrl = pickRemoteEntityImageUrl(images);
  const [localSrc, setLocalSrc] = useState<string | null>(null);

  useEffect(() => {
    setLocalSrc(null);
  }, [kind, id]);

  useEffect(() => {
    if (id <= 0) return;

    let cancelled = false;

    void (async () => {
      try {
        const existing = await resolveEntityImagePath(kind, id);
        if (cancelled) return;
        if (existing) {
          setLocalSrc(toLocalImageSrc(existing));
          return;
        }
      } catch {
        // fall through to ensure when resolving the local cache fails
      }
      if (cancelled || !remoteUrl) return;

      try {
        const path = await ensureEntityImage(kind, id, remoteUrl);
        if (!cancelled && path) {
          setLocalSrc(toLocalImageSrc(path));
        }
      } catch {
        // keep remoteUrl fallback when local cache ensure fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [kind, id, remoteUrl]);

  return localSrc || remoteUrl;
}
