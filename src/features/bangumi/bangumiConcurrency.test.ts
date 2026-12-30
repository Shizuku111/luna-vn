import { afterEach, describe, expect, it } from "vitest";
import {
  getBangumiMaxConcurrent,
  setBangumiMaxConcurrent,
  subscribeBangumiMaxConcurrency,
} from "./bangumiConcurrency";
import { BANGUMI_MAX_CONCURRENT } from "./constants";

describe("bangumiConcurrency", () => {
  afterEach(() => {
    setBangumiMaxConcurrent(BANGUMI_MAX_CONCURRENT);
  });

  it("notifies listeners only when the value changes", () => {
    let calls = 0;
    const unsubscribe = subscribeBangumiMaxConcurrency(() => {
      calls += 1;
    });
    setBangumiMaxConcurrent(3);
    setBangumiMaxConcurrent(3);
    expect(getBangumiMaxConcurrent()).toBe(3);
    expect(calls).toBe(1);
    unsubscribe();
    setBangumiMaxConcurrent(4);
    expect(calls).toBe(1);
  });
});
