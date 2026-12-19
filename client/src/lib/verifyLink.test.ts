import { describe, expect, it } from "vitest";
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { BatchReceipt } from "../../../shared/src/receipt.js";
import { qrPath } from "./qr";
import { packReceipt, receiptFromHash, unpackReceipt, verifyLinkFor } from "./verifyLink";

const BASE = "https://proofstamp.example.edu/";
const att = { network: "testnet" as const, txid: "0c".repeat(32), block_height: 3_000_000, block_time: 1_766_000_000, memo_offset: 0 };
const single: ZotsProof = { version: 1, hash: "a1".repeat(32), hash_algorithm: "sha256", attestations: [att] };
const step = (i: number) => ({ side: i % 2 ? ("right" as const) : ("left" as const), hash: i.toString(16).padStart(2, "0").repeat(32) });
const batch: BatchReceipt = { proofstamp_batch: 1, leaf_hash: "b2".repeat(32), path: [0, 1, 2, 3, 4, 5].map(step), zots: { ...single, hash: "e3".repeat(32) } };

const fragmentOf = (url: string) => url.slice(url.indexOf("#"));
const linkTo = (r: ZotsProof | BatchReceipt) => verifyLinkFor(r, BASE)!;
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("verify links", () => {
  it("round-trips a single receipt and a batch receipt exactly", () => {
    for (const receipt of [single, batch]) {
      const url = linkTo(receipt);
      expect(url).toMatch(/^https:\/\/proofstamp\.example\.edu\/#check=[A-Za-z0-9_-]+$/); // fragment only, no query string
      const linked = receiptFromHash(fragmentOf(url), "testnet");
      if (!linked.found || !linked.check.ok) throw new Error("expected a valid linked receipt");
      expect(JSON.parse(linked.text!)).toEqual(receipt);
    }
  });

  it("keeps links short enough for a scannable QR code", () => {
    expect(linkTo(single).length).toBeLessThan(BASE.length + 120);
    expect(linkTo(batch).length).toBeLessThan(BASE.length + 430); // the longest path a batch can have
  });

  it("fits the longest link into a QR code at error correction level M", () => {
    const longBase = "https://verify.registrar.some-university.example.edu/proofstamp/";
    const qr = qrPath(verifyLinkFor(batch, longBase)!);
    expect(qr).not.toBeNull();
    expect(qr!.size).toBeLessThanOrEqual(97); // version 20 or lower: still scannable from a screen
    expect(qrPath(linkTo(single))!.size).toBeLessThan(qr!.size);
  });

  it("has no link for a receipt without exactly one attestation", () => {
    expect(verifyLinkFor({ ...single, attestations: [] }, BASE)).toBeNull();
  });

  it("validates the rebuilt receipt with the strict rules", () => {
    const mainnet = { ...single, attestations: [{ ...att, network: "mainnet" as const }] };
    expect(receiptFromHash(fragmentOf(linkTo(mainnet)), "testnet")).toMatchObject({ found: true, check: { ok: false } });
    const zeroHeight = { ...single, attestations: [{ ...att, block_height: 0 }] };
    expect(receiptFromHash(fragmentOf(linkTo(zeroHeight)), "testnet")).toMatchObject({ found: true, check: { ok: false } });
  });

  it("rejects malformed packed bytes", () => {
    const good = packReceipt(single)!;
    expect(unpackReceipt(Uint8Array.from(good))).not.toBeNull();
    expect(unpackReceipt(Uint8Array.from([2, ...good.slice(1)]))).toBeNull(); // unknown format
    expect(unpackReceipt(Uint8Array.from([...good, 0]))).toBeNull(); // trailing byte
    expect(unpackReceipt(Uint8Array.from(good.slice(0, -1)))).toBeNull(); // truncated
    const goodBatch = packReceipt(batch)!;
    const badSide = [...goodBatch];
    badSide[3 + 32 + 32 + 10 + 32 + 1] = 7;
    expect(unpackReceipt(Uint8Array.from(badSide))).toBeNull();
    expect(receiptFromHash("#check=" + b64([...good, 0]), "testnet")).toMatchObject({ found: true, check: { ok: false } });
  });

  it("ignores other fragments and reports damaged links", () => {
    expect(receiptFromHash("", "testnet")).toEqual({ found: false });
    expect(receiptFromHash("#verify", "testnet")).toEqual({ found: false });
    expect(receiptFromHash("#check=not base64!", "testnet")).toMatchObject({ found: true, check: { ok: false } });
    expect(receiptFromHash("#check=" + "A".repeat(700), "testnet")).toMatchObject({ found: true, check: { ok: false } });
  });
});
