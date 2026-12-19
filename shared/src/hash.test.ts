import { describe, expect, it } from "vitest";
import { isSha256Hex } from "./hash.js";

describe("isSha256Hex", () => {
  it("accepts 64 lowercase hex characters", () => {
    expect(isSha256Hex("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")).toBe(true);
    expect(isSha256Hex("0".repeat(64))).toBe(true);
  });

  it.each([
    ["uppercase hex", "E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855"],
    ["63 characters", "a".repeat(63)],
    ["65 characters", "a".repeat(65)],
    ["40-character git hash", "a".repeat(40)],
    ["0x prefix", "0x" + "a".repeat(64)],
    ["surrounding whitespace", ` ${"a".repeat(64)} `],
    ["trailing newline", "a".repeat(64) + "\n"],
    ["non-hex letter", "g".repeat(64)],
    ["empty string", ""],
  ])("rejects %s", (_label, value) => {
    expect(isSha256Hex(value)).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(isSha256Hex(undefined)).toBe(false);
    expect(isSha256Hex(null)).toBe(false);
    expect(isSha256Hex(123)).toBe(false);
    expect(isSha256Hex(["a".repeat(64)])).toBe(false);
  });
});
