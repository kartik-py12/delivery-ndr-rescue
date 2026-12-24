import { describe, expect, it } from "vitest";
import { positiveInt } from "@/lib/db";
import { safeEqual } from "@/lib/crypto";

describe("positiveInt (pool sizes from the environment)", () => {
  it("falls back when the variable is unset, empty, zero or junk", () => {
    for (const raw of [undefined, "", "  ", "0", "-2", "abc", "2.5"]) expect(positiveInt(raw, 5)).toBe(5);
  });
  it("uses a valid positive integer", () => {
    expect(positiveInt("8", 5)).toBe(8);
  });
});

describe("safeEqual", () => {
  it("matches only identical strings, whatever the length", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "x")).toBe(false);
  });
});
