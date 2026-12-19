/**
 * Classifies `zots verify` output, following CLAUDE.md "Verify contract" steps 2-4.
 *
 * zots 0.1.1 has no machine-readable output, and exit code 0 is returned for
 * several failures. So a result is `valid` only when the exact success line is
 * present and nothing contradicts it. Anything unexpected is `error`.
 *
 * One non-zero exit is recognized: when lightwalletd answers the transaction
 * lookup with gRPC `NotFound`, zots-zcash's `verify_timestamp_tx` propagates
 * `Failed to fetch transaction: {status:?}` with `?`, and anyhow's `main` prints
 * `Error: Failed to fetch transaction: Status { code: NotFound, ... }` to stderr
 * and exits with code 1. That exact shape is classified as `not_found`; every
 * other non-zero exit stays `error`.
 *
 * The line formats come from reading zots-cli/src/output.rs and commands/verify.rs,
 * and were confirmed against real output of zots 0.2.0 on testnet (contract step 7;
 * __fixtures__/realVerifyOutput.testnet.json, verifyOutput.real.test.ts). Live
 * verification is still opt-in via PROOFSTAMP_ENABLE_LIVE_VERIFY.
 */
import type { ZotsRunResult } from "./zotsRunner.js";

export type VerifyClassification = "valid" | "not_found" | "cannot_verify" | "error";

export const SUCCESS_LINE = "✓ VALID TIMESTAMP (verified on-chain)";
export const FAILED_LINE = "✗ VERIFICATION FAILED";
export const REASON_NOT_FOUND = "Reason: Transaction not found on blockchain";
export const REASON_CANNOT_DECRYPT =
  "Reason: Could not decrypt transaction outputs. This may be a transaction from a different wallet.";

// OSC sequences (ESC ] ... BEL or ESC ] ... ESC \), which cover OSC 8 hyperlinks.
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
// CSI sequences (ESC [ params intermediates final-byte), which cover SGR colours.
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
// Anything left that is a control character other than \n and \t.
const RESIDUAL_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/** Normalize newlines and strip escapes. Returns null if other control characters remain. */
export function cleanOutput(stdout: string): string | null {
  const text = stdout.replace(/\r\n/g, "\n").replace(OSC, "").replace(CSI, "");
  return RESIDUAL_CONTROL.test(text) ? null : text;
}

/** anyhow's `main` prints a propagated error as `Error: <message>` on stderr. */
export const FETCH_ERROR_PREFIX = "Error: Failed to fetch transaction:";
// The gRPC status code as printed by tonic's Debug output (`code: NotFound`).
// Anchored on `code:` so that the word NotFound inside some other status's
// message does not count, and as a whole word so that `NotFoundX` does not.
const GRPC_NOT_FOUND = /\bcode: NotFound\b/;

function toLines(text: string): string[] {
  return text.split("\n").map((line) => line.trim());
}

/** No verdict lines at all in stdout: no success, no ✗, no FAILED, no Reason. */
function hasNoVerdict(lines: string[]): boolean {
  return !lines.some(
    (l) => l === SUCCESS_LINE || l.startsWith("✓") || l.startsWith("✗") || l.includes("VERIFICATION FAILED") || l.startsWith("Reason:"),
  );
}

/**
 * Exit code 1 with exactly one anyhow `Error:` line on stderr, which is the
 * transaction-fetch error carrying gRPC NotFound, and no verdict on stdout.
 */
function isFetchNotFound(result: ZotsRunResult): boolean {
  if (result.exitCode !== 1) return false;
  const out = cleanOutput(result.stdout);
  const err = cleanOutput(result.stderr);
  if (out === null || err === null) return false;
  if (!hasNoVerdict(toLines(out))) return false;
  const errorLines = toLines(err).filter((l) => l.startsWith("Error:"));
  return errorLines.length === 1 && errorLines[0]!.startsWith(FETCH_ERROR_PREFIX) && GRPC_NOT_FOUND.test(errorLines[0]!);
}

export function classifyVerifyOutput(result: ZotsRunResult): VerifyClassification {
  if (result.spawnFailed || result.timedOut || result.truncated) return "error";
  if (result.exitCode !== 0) return isFetchNotFound(result) ? "not_found" : "error";

  const text = cleanOutput(result.stdout);
  if (text === null) return "error";

  const lines = toLines(text);
  const count = (predicate: (line: string) => boolean) => lines.filter(predicate).length;

  const successLines = count((l) => l === SUCCESS_LINE);
  const crossLines = count((l) => l.startsWith("✗"));
  const failedMentions = count((l) => l.includes("VERIFICATION FAILED"));
  const failedLines = count((l) => l === FAILED_LINE);
  const reasonLines = lines.filter((l) => l.startsWith("Reason:"));

  if (successLines === 1 && crossLines === 0 && failedMentions === 0 && reasonLines.length === 0) {
    return "valid";
  }

  const singleFailure =
    successLines === 0 && failedLines === 1 && crossLines === 1 && failedMentions === 1 && reasonLines.length === 1;
  if (singleFailure && reasonLines[0] === REASON_NOT_FOUND) return "not_found";
  if (singleFailure && reasonLines[0] === REASON_CANNOT_DECRYPT) return "cannot_verify";

  return "error";
}
