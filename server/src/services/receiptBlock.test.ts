import { describe, expect, it } from "vitest";
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { BlockLookup, BlockLookupResult } from "./blockLookup.js";
import { createReceiptBlockSetter } from "./receiptBlock.js";

const attestation = { network: "testnet" as const, txid: "d".repeat(64), block_height: 3_100_000, block_time: 1_766_100_000, memo_offset: 0 };
const proof: ZotsProof = { version: 1, hash: "c".repeat(64), hash_algorithm: "sha256", attestations: [attestation] };
const wait = { attempts: 5, maxUnknown: 2, delayMs: 1 };

/** Gives the results in order, then repeats the last one. */
function chain(...results: BlockLookupResult[]) {
  let calls = 0;
  const lookup: BlockLookup = async () => results[Math.min(calls++, results.length - 1)]!;
  return { set: createReceiptBlockSetter(lookup, wait), calls: () => calls };
}

describe("createReceiptBlockSetter", () => {
  it("waits until the transaction is mined, then records that block instead of zots's tip and clock", async () => {
    const c = chain({ state: "not_mined" }, { state: "unknown" }, { state: "mined", height: 3_100_001, time: 1_766_100_050 });
    expect(await c.set(proof)).toEqual({
      blockVerified: true,
      proof: { ...proof, attestations: [{ ...attestation, block_height: 3_100_001, block_time: 1_766_100_050 }] },
    });
    expect(c.calls()).toBe(3);
  });

  it.each<[string, BlockLookupResult, number]>([
    ["the transaction stays unmined", { state: "not_mined" }, 5],
    ["the server does not answer, giving up sooner", { state: "unknown" }, 2],
  ])("keeps the receipt as zots wrote it, marked unverified, when %s", async (_label, result, calls) => {
    const c = chain(result);
    expect(await c.set(proof)).toEqual({ proof, blockVerified: false });
    expect(c.calls()).toBe(calls);
  });
});
