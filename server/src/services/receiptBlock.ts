/**
 * Puts the real block into a freshly stamped receipt.
 *
 * zots writes the chain tip and the server's clock into a proof. This replaces both with
 * the height and timestamp of the block the transaction is in, waiting for it to be mined
 * if needed. If that fails, the proof comes back as zots wrote it with `blockVerified: false`:
 * a failed lookup never costs the user a paid-for receipt.
 *
 * It needs no zots and no wallet, so it runs outside the one-at-a-time zots queue.
 */
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { BlockLookup } from "./blockLookup.js";

export interface BlockWait {
  /** Lookups before giving up on a transaction that is not mined yet. Testnet makes a block about every 75 seconds. */
  attempts: number;
  /** Lookups without an answer before giving up on the server. */
  maxUnknown: number;
  delayMs: number;
}

/** 2 minutes of waiting between lookups. */
const DEFAULT_WAIT: BlockWait = { attempts: 9, maxUnknown: 3, delayMs: 15_000 };

export type ReceiptBlockResult = { proof: ZotsProof; blockVerified: boolean };
export type ReceiptBlockSetter = (proof: ZotsProof) => Promise<ReceiptBlockResult>;

export function createReceiptBlockSetter(lookup: BlockLookup, wait: BlockWait = DEFAULT_WAIT): ReceiptBlockSetter {
  return async (proof) => {
    const attestation = proof.attestations[0];
    if (!attestation) return { proof, blockVerified: false };
    let unknown = 0;
    for (let attempt = 1; ; attempt++) {
      const block = await lookup(attestation.txid);
      if (block.state === "mined") {
        return { proof: { ...proof, attestations: [{ ...attestation, block_height: block.height, block_time: block.time }] }, blockVerified: true };
      }
      if (block.state === "unknown") unknown++;
      if (attempt >= wait.attempts || unknown >= wait.maxUnknown) return { proof, blockVerified: false };
      await new Promise((resolve) => setTimeout(resolve, wait.delayMs));
    }
  };
}
