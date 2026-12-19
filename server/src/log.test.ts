import { describe, expect, it } from "vitest";
import { formatLogLine } from "./log.js";

describe("formatLogLine", () => {
  it("writes scope, event and short identifier fields", () => {
    expect(formatLogLine("stamp", "finished", { job: "6f1c2d3e-0000-4000-8000-000000000000", status: "incomplete", seconds: 912, ok: false, code: null })).toBe(
      "[stamp] finished job=6f1c2d3e-0000-4000-8000-000000000000 status=incomplete seconds=912 ok=false code=null",
    );
  });

  it("redacts strings that are not short identifiers", () => {
    const line = formatLogLine("verify", "finished", {
      out: "✓ VALID TIMESTAMP (verified on-chain)",
      path: "C:\\Users\\someone\\proof.zots",
      hash: "a".repeat(64),
      words: "abandon ability able about",
      ipv4: "203.0.113.7",
      ipv6: "2001:db8::1",
    });
    expect(line).toBe("[verify] finished out=[redacted] path=[redacted] hash=[redacted] words=[redacted] ipv4=[redacted] ipv6=[redacted]");
  });

  it("redacts unsafe scope and event names and drops unsafe keys", () => {
    expect(formatLogLine("a b", "c\nd", { "bad key": "x", good: "y" })).toBe("[[redacted]] [redacted] good=y");
  });
});
