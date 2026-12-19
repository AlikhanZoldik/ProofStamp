import { describe, expect, it } from "vitest";
import {
  SYNTHETIC_CANNOT_DECRYPT,
  SYNTHETIC_FETCH_NOT_FOUND_STDERR,
  SYNTHETIC_FETCH_NOT_FOUND_STDOUT,
  SYNTHETIC_MEMO_MISMATCH,
  SYNTHETIC_NOT_FOUND,
  SYNTHETIC_PENDING,
  SYNTHETIC_VALID,
  SYNTHETIC_VALID_COLOURED,
} from "./__fixtures__/syntheticVerifyOutput.js";
import { classifyVerifyOutput, cleanOutput } from "./verifyOutput.js";
import type { ZotsRunResult } from "./zotsRunner.js";

const ok = (stdout: string): ZotsRunResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  timedOut: false,
  truncated: false,
  spawnFailed: false,
});

// All inputs here are SYNTHETIC (see __fixtures__/syntheticVerifyOutput.ts),
// not captured from a real zots run.
describe("classifyVerifyOutput (synthetic output)", () => {
  it("classifies the success output as valid", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID))).toBe("valid");
  });

  it("strips colour codes and OSC 8 links before matching", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID_COLOURED))).toBe("valid");
  });

  it("handles CRLF line endings", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID.replace(/\n/g, "\r\n")))).toBe("valid");
  });

  it("classifies the explicit not-found reason as not_found", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_NOT_FOUND))).toBe("not_found");
  });

  it("classifies the decrypt failure as cannot_verify", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_CANNOT_DECRYPT))).toBe("cannot_verify");
  });

  it("treats a memo mismatch as error", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_MEMO_MISMATCH))).toBe("error");
  });

  it("treats pending output (exit 0, no success line) as error", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_PENDING))).toBe("error");
  });

  it("never returns valid on exit code 0 alone", () => {
    expect(classifyVerifyOutput(ok(""))).toBe("error");
    expect(classifyVerifyOutput(ok("Verifying Timestamp\n"))).toBe("error");
  });

  it("returns error on a non-zero exit, even with a success line", () => {
    expect(classifyVerifyOutput({ ...ok(SYNTHETIC_VALID), exitCode: 1 })).toBe("error");
  });

  it("returns error on timeout, truncation or spawn failure", () => {
    expect(classifyVerifyOutput({ ...ok(SYNTHETIC_VALID), timedOut: true })).toBe("error");
    expect(classifyVerifyOutput({ ...ok(SYNTHETIC_VALID), truncated: true })).toBe("error");
    expect(classifyVerifyOutput({ ...ok(SYNTHETIC_VALID), spawnFailed: true, exitCode: null })).toBe("error");
  });

  it("rejects duplicate success lines", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID + "✓ VALID TIMESTAMP (verified on-chain)\n"))).toBe("error");
  });

  it("rejects a success line together with any failure line", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID + "✗ VERIFICATION FAILED\n"))).toBe("error");
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID + "✗ Hash does NOT match original file!\n"))).toBe("error");
  });

  it("rejects a success line together with a Reason line", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID + "  Reason: anything\n"))).toBe("error");
  });

  it("rejects a near-miss success line", () => {
    const near = SYNTHETIC_VALID.replace("✓ VALID TIMESTAMP (verified on-chain)", "VALID TIMESTAMP (verified on-chain)");
    expect(classifyVerifyOutput(ok(near))).toBe("error");
    const suffixed = SYNTHETIC_VALID.replace("(verified on-chain)", "(verified on-chain) maybe");
    expect(classifyVerifyOutput(ok(suffixed))).toBe("error");
  });

  it("requires exactly one Reason line for not_found and cannot_verify", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_NOT_FOUND + "  Reason: Transaction not found on blockchain\n"))).toBe("error");
    expect(classifyVerifyOutput(ok(SYNTHETIC_CANNOT_DECRYPT.replace(/ {2}Reason: .*\n/, "")))).toBe("error");
  });

  it("rejects an unknown failure reason", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_NOT_FOUND.replace("Transaction not found on blockchain", "Something else")))).toBe("error");
  });

  it("rejects output with leftover control characters", () => {
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID + "\u0007\n"))).toBe("error");
    expect(classifyVerifyOutput(ok(SYNTHETIC_VALID + "\u001b\n"))).toBe("error");
  });
});

describe("classifyVerifyOutput: transaction fetch NotFound (synthetic, exit code 1)", () => {
  const fetchNotFound = (over: Partial<ZotsRunResult> = {}): ZotsRunResult => ({
    exitCode: 1,
    stdout: SYNTHETIC_FETCH_NOT_FOUND_STDOUT,
    stderr: SYNTHETIC_FETCH_NOT_FOUND_STDERR,
    timedOut: false,
    truncated: false,
    spawnFailed: false,
    ...over,
  });

  it("classifies the anyhow NotFound fetch error as not_found", () => {
    expect(classifyVerifyOutput(fetchNotFound())).toBe("not_found");
  });

  it("accepts tracing log lines and colour codes around the Error line", () => {
    const stderr =
      "\u001b[2m2026-12-19T10:00:00Z\u001b[0m \u001b[32m INFO\u001b[0m Fetching transaction bbbb on testnet for verification\r\n" +
      SYNTHETIC_FETCH_NOT_FOUND_STDERR.replace("\n", "\r\n");
    expect(classifyVerifyOutput(fetchNotFound({ stderr }))).toBe("not_found");
  });

  it("requires exit code exactly 1", () => {
    expect(classifyVerifyOutput(fetchNotFound({ exitCode: 2 }))).toBe("error");
    expect(classifyVerifyOutput(fetchNotFound({ exitCode: 0 }))).toBe("error");
  });

  it("stays error on timeout, truncation or spawn failure", () => {
    expect(classifyVerifyOutput(fetchNotFound({ timedOut: true }))).toBe("error");
    expect(classifyVerifyOutput(fetchNotFound({ truncated: true }))).toBe("error");
    expect(classifyVerifyOutput(fetchNotFound({ spawnFailed: true, exitCode: null }))).toBe("error");
  });

  it("stays error for other fetch failures", () => {
    const unavailable = SYNTHETIC_FETCH_NOT_FOUND_STDERR.replace("code: NotFound", "code: Unavailable");
    expect(classifyVerifyOutput(fetchNotFound({ stderr: unavailable }))).toBe("error");
    const glued = SYNTHETIC_FETCH_NOT_FOUND_STDERR.replace("code: NotFound", "code: NotFoundish");
    expect(classifyVerifyOutput(fetchNotFound({ stderr: glued }))).toBe("error");
    const inMessage = SYNTHETIC_FETCH_NOT_FOUND_STDERR.replace("code: NotFound", "code: Internal").replace("transaction not found", "NotFound");
    expect(classifyVerifyOutput(fetchNotFound({ stderr: inMessage }))).toBe("error");
  });

  it("stays error for other propagated errors that mention NotFound", () => {
    const parse = "Error: Failed to parse transaction: NotFound\n";
    expect(classifyVerifyOutput(fetchNotFound({ stderr: parse }))).toBe("error");
  });

  it("stays error with no stderr, or with more than one Error line", () => {
    expect(classifyVerifyOutput(fetchNotFound({ stderr: "" }))).toBe("error");
    const twice = SYNTHETIC_FETCH_NOT_FOUND_STDERR + "Error: something else\n";
    expect(classifyVerifyOutput(fetchNotFound({ stderr: twice }))).toBe("error");
  });

  it("stays error when stdout carries any verdict", () => {
    expect(classifyVerifyOutput(fetchNotFound({ stdout: SYNTHETIC_VALID }))).toBe("error");
    expect(classifyVerifyOutput(fetchNotFound({ stdout: SYNTHETIC_NOT_FOUND }))).toBe("error");
  });

  it("stays error when stderr keeps stray control characters", () => {
    expect(classifyVerifyOutput(fetchNotFound({ stderr: SYNTHETIC_FETCH_NOT_FOUND_STDERR + "\u0007" }))).toBe("error");
  });
});

describe("cleanOutput", () => {
  it("removes OSC 8 links and CSI colour codes", () => {
    expect(cleanOutput("\u001b]8;;https://x\u001b\\https://x\u001b]8;;\u001b\\ \u001b[32mok\u001b[0m")).toBe("https://x ok");
  });

  it("returns null when a bare escape remains", () => {
    expect(cleanOutput("a\u001bb")).toBeNull();
  });
});
