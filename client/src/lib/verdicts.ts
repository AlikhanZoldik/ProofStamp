import type { VerifyStatus } from "../../../shared/src/api.js";

export type Tone = "valid" | "modified" | "missing" | "unclear";

/** Headline, colour and next step for every verify status. Only `valid` may say Valid. */
export const VERDICTS: Record<VerifyStatus, { word: string; tone: Tone; next: string }> = {
  valid: { word: "Valid", tone: "valid", next: "The document is unchanged since it was stamped." },
  modified: { word: "Modified", tone: "modified", next: "Ask the sender for the original file, or check that you chose the right receipt." },
  not_found: { word: "Not found", tone: "missing", next: "The receipt points to a transaction that this server cannot find. Treat the receipt as unconfirmed." },
  cannot_verify: {
    word: "Wrong issuer",
    tone: "unclear",
    next: "Only the ProofStamp server that stamped the document can read its memo. Check the receipt on the issuer's server.",
  },
  verification_not_ready: {
    word: "Not checked on-chain",
    tone: "unclear",
    next: "The file matches the receipt, but the transaction was not checked on-chain. Do not treat this as Valid.",
  },
  pending: { word: "Pending", tone: "unclear", next: "The stamp is not confirmed in a block, so it does not prove a date. Do not treat this as Valid." },
  invalid_proof: { word: "Not a receipt", tone: "modified", next: "Choose the .zots file that was saved when the document was stamped." },
  error: { word: "Error", tone: "unclear", next: "The check gave no clear answer, so the receipt is not confirmed. Try again in a minute." },
};

/**
 * The verdict to show. A simulated `valid` gets its own word and explanation,
 * so a demo result never reads like a real one.
 */
export function verdictFor(status: VerifyStatus, simulated: boolean, independent = false): { word: string; tone: Tone; next: string } {
  const base = verdictWithoutDemoMark(status, simulated, independent);
  // In demo mode, every headline that comes from the fake zots says so. Valid has its own wording, and the other
  // statuses (Modified, Not a receipt, Pending, Not checked on-chain) are decided by the real comparison and validation,
  // not by the fake zots. The Verdict component adds a "Demo mode (simulated)" note to every result.
  if (!simulated || !FROM_ZOTS.has(status)) return base;
  return { ...base, word: `${base.word} (simulated)` };
}

const FROM_ZOTS: ReadonlySet<VerifyStatus> = new Set(["not_found", "cannot_verify", "error"]);

function verdictWithoutDemoMark(status: VerifyStatus, simulated: boolean, independent: boolean): { word: string; tone: Tone; next: string } {
  if (independent && status === "cannot_verify") {
    return {
      word: "Key does not match",
      tone: "unclear",
      next: "The viewing key cannot read this transaction: the receipt was stamped by another wallet, or the key is not the issuer's. Not confirmed.",
    };
  }
  if (simulated && status === "valid") {
    return {
      word: "Valid (simulated)",
      tone: "valid",
      next: "Demo mode: the fake zots on this server knows this fingerprint. No chain was checked, so this proves nothing.",
    };
  }
  return VERDICTS[status];
}
