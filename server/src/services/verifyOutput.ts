/**
 * Classifies `zots verify` output, following CLAUDE.md "Verify contract" steps 2-4.
 *
 * zots 0.1.1 has no machine-readable output, and exit code 0 is returned for
 * several failures. So a result is `valid` only when the exact success line is
 * present and nothing contradicts it. Anything unexpected is `error`.
 *
 * The line formats come from reading zots-cli/src/output.rs and commands/verify.rs.
 * They have NOT yet been confirmed against real CLI output (contract step 7).
 * That is why live verification stays behind PROOFSTAMP_ENABLE_LIVE_VERIFY.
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

export function classifyVerifyOutput(result: ZotsRunResult): VerifyClassification {
  if (result.spawnFailed || result.timedOut || result.truncated || result.exitCode !== 0) return "error";

  const text = cleanOutput(result.stdout);
  if (text === null) return "error";

  const lines = text.split("\n").map((line) => line.trim());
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
