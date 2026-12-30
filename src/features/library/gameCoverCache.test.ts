import { beforeEach, describe, expect, it, vi } from "vitest";

const getLibraryGame = vi.fn();

vi.mock("./libraryStore", () => ({
  getLibraryGame: (...args: unknown[]) => getLibraryGame(...args),
}));

import {
  clearGameCoverCache,
  loadLocalGameCover,
  mergeCachedGameCover,
  subscribeGameCoverCache,
} from "./gameCoverCache";

describe("gameCoverCache", () => {
  beforeEach(() => {
    clearGameCoverCache();
    getLibraryGame.mockReset();
  });

  it("notifies subscribers when clearing cached covers", async () => {
    getLibraryGame.mockResolvedValue({ id: 1, coverPath: "/tmp/1.jpg" });
    await loadLocalGameCover(1);

    let calls = 0;
    const unsubscribe = subscribeGameCoverCache(() => {
      calls += 1;
    });
    clearGameCoverCache();
    expect(calls).toBe(1);
    expect(
      mergeCachedGameCover({ id: 1, coverPath: null }).coverPath,
    ).toBe(null);
    unsubscribe();
  });

  it("ignores in-flight results that resolve after a clear", async () => {
    let resolveRequest: (value: { id: number; coverPath: string }) => void =
      () => undefined;
    getLibraryGame.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );

    const pending = loadLocalGameCover(1);
    clearGameCoverCache();
    resolveRequest({ id: 1, coverPath: "/tmp/old.jpg" });
    await pending;

    expect(mergeCachedGameCover({ id: 1, coverPath: null }).coverPath).toBe(
      null,
    );
  });
});
