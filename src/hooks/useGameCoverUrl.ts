import { useEffect, useState } from "react";
import {
  loadLocalGameCover,
  mergeCachedGameCover,
  subscribeGameCoverCache,
  type LibraryGame,
  resolveGameCoverUrl,
} from "@/features/library";

export function useGameCoverUrl(game: LibraryGame) {
  const [, setCacheVersion] = useState(0);
  const url = resolveGameCoverUrl(mergeCachedGameCover(game));

  useEffect(() => {
    return subscribeGameCoverCache(() => {
      setCacheVersion((value) => value + 1);
    });
  }, []);

  useEffect(() => {
    if (mergeCachedGameCover(game).coverPath?.trim()) return;

    let cancelled = false;
    void loadLocalGameCover(game.id).then((found) => {
      if (!cancelled && found) {
        setCacheVersion((value) => value + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [game]);

  return url;
}
