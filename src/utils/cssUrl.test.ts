import { describe, expect, it } from "vitest";
import { cssBackgroundImageUrl } from "./cssUrl";

describe("cssBackgroundImageUrl", () => {
  it("wraps plain urls in quotes", () => {
    expect(cssBackgroundImageUrl("http://asset.localhost/a.png")).toBe(
      'url("http://asset.localhost/a.png")',
    );
  });

  it("escapes quotes, backslashes and newlines", () => {
    expect(cssBackgroundImageUrl('a"b\\c\nd')).toBe(
      'url("a\\"b\\\\c\\a d")',
    );
  });
});
