import { describe, expect, it } from "vitest";
import { mapPool } from "./mapPool";

describe("mapPool", () => {
  it("preserves result order with bounded concurrency", async () => {
    const started: number[] = [];
    const results = await mapPool([1, 2, 3, 4], 2, async (item) => {
      started.push(item);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return item * 2;
    });
    expect(results).toEqual([2, 4, 6, 8]);
    expect(started).toEqual([1, 2, 3, 4]);
  });

  it("stops dispatching new work after a failure", async () => {
    const started: number[] = [];
    await expect(
      mapPool([1, 2, 3, 4, 5], 2, async (item) => {
        started.push(item);
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (item === 1) throw new Error("failed");
        return item;
      }),
    ).rejects.toThrow("failed");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).not.toContain(4);
    expect(started).not.toContain(5);
  });
});
