import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildMerkleTree } from "./merkle.js";
import { batchPathLeadsToRoot, parseReceiptText, validateReceipt, type BatchReceipt } from "./receipt.js";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const att = { network: "testnet", txid: "c".repeat(64), block_height: 3_000_000, block_time: 1_766_000_000, memo_offset: 0 };
const zotsFor = (hash: string) => ({ version: 1, hash, hash_algorithm: "sha256", attestations: [att] });

async function batch(n = 3) {
  const leaves = Array.from({ length: n }, (_, i) => digest(`diploma ${i}`));
  const tree = await buildMerkleTree(leaves);
  const receipts = leaves.map((leaf_hash, i) => ({ proofstamp_batch: 1, leaf_hash, path: tree.paths[i]!, zots: zotsFor(tree.root) }));
  return { leaves, tree, receipts };
}

describe("validateReceipt", () => {
  it("accepts a plain zots proof as a single receipt", () => {
    const check = validateReceipt(zotsFor("a".repeat(64)));
    expect(check).toMatchObject({ ok: true, kind: "single", fileHash: "a".repeat(64) });
  });

  it("accepts each batch receipt, whose file hash is the leaf, and each path leads to the root", async () => {
    const { receipts, tree } = await batch(5);
    for (const r of receipts) {
      const check = validateReceipt(JSON.parse(JSON.stringify(r)));
      if (!check.ok || check.kind !== "batch") throw new Error("expected a batch receipt");
      expect(check.fileHash).toBe(r.leaf_hash);
      expect(check.receipt.zots.hash).toBe(tree.root);
      expect(await batchPathLeadsToRoot(check.receipt)).toBe(true);
    }
  });

  it("returns a fresh copy without extra fields", async () => {
    const { receipts } = await batch(2);
    const check = validateReceipt(receipts[0]);
    if (!check.ok || check.kind !== "batch") throw new Error("expected a batch receipt");
    expect(check.receipt).not.toBe(receipts[0]);
    expect(check.receipt.path[0]).not.toBe(receipts[0]!.path[0]);
  });

  it("detects a tampered path, leaf or root", async () => {
    const { receipts } = await batch(4);
    const r = receipts[1]!;
    const flip = (h: string) => (h[0] === "0" ? "1" : "0") + h.slice(1);
    const variants: BatchReceipt[] = [
      { ...r, path: r.path.map((s, i) => (i === 0 ? { ...s, hash: flip(s.hash) } : s)) } as BatchReceipt,
      { ...r, path: r.path.map((s, i) => (i === 0 ? { ...s, side: s.side === "left" ? "right" : "left" } : s)) } as BatchReceipt,
      { ...r, leaf_hash: digest("diploma 1, edited") } as BatchReceipt,
      { ...r, zots: zotsFor(flip(r.zots.hash)) } as BatchReceipt,
    ];
    for (const v of variants) {
      const check = validateReceipt(v);
      if (!check.ok || check.kind !== "batch") throw new Error("still structurally valid");
      expect(await batchPathLeadsToRoot(check.receipt)).toBe(false);
    }
  });

  it.each([
    ["an extra key", (r: Record<string, unknown>) => ({ ...r, note: "x" })],
    ["a missing key", ({ path: _p, ...r }: Record<string, unknown>) => r],
    ["version 2", (r: Record<string, unknown>) => ({ ...r, proofstamp_batch: 2 })],
    ["an empty path", (r: Record<string, unknown>) => ({ ...r, path: [] })],
    ["a path that is too long", (r: Record<string, unknown>) => ({ ...r, path: Array(7).fill({ side: "left", hash: "a".repeat(64) }) })],
    ["a bad side", (r: Record<string, unknown>) => ({ ...r, path: [{ side: "up", hash: "a".repeat(64) }] })],
    ["an extra step key", (r: Record<string, unknown>) => ({ ...r, path: [{ side: "left", hash: "a".repeat(64), x: 1 }] })],
    ["an uppercase leaf", (r: Record<string, unknown>) => ({ ...r, leaf_hash: "A".repeat(64) })],
    ["a mainnet inner proof", (r: Record<string, unknown>) => ({ ...r, zots: { ...zotsFor("a".repeat(64)), attestations: [{ ...att, network: "mainnet" }] } })],
    ["an inner proof with two attestations", (r: Record<string, unknown>) => ({ ...r, zots: { ...zotsFor("a".repeat(64)), attestations: [att, att] } })],
  ])("rejects a batch receipt with %s", async (_name, mutate) => {
    const { receipts } = await batch(2);
    expect(validateReceipt(mutate(receipts[0] as unknown as Record<string, unknown>)).ok).toBe(false);
  });
});

describe("parseReceiptText", () => {
  it("parses both kinds and rejects junk", async () => {
    const { receipts } = await batch(2);
    expect(parseReceiptText(JSON.stringify(receipts[0]))).toMatchObject({ ok: true, kind: "batch" });
    expect(parseReceiptText(JSON.stringify(zotsFor("b".repeat(64))))).toMatchObject({ ok: true, kind: "single" });
    expect(parseReceiptText("{").ok).toBe(false);
    expect(parseReceiptText("x".repeat(20_000)).ok).toBe(false);
  });
});
