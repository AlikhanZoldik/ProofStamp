import { describe, expect, it } from "vitest";
import { MAX_PROOF_BYTES, parseProofText, validateProof } from "./proof.js";

const HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const TXID = "1f".repeat(32);

const attestation = () => ({
  network: "testnet",
  txid: TXID,
  block_height: 3_000_000,
  block_time: 1_766_000_000,
  memo_offset: 0,
});

const confirmed = () => ({ version: 1, hash: HASH, hash_algorithm: "sha256", attestations: [attestation()] });

describe("validateProof", () => {
  it("accepts a confirmed testnet proof and returns a fresh copy", () => {
    const input = confirmed();
    const result = validateProof(input);
    expect(result.ok).toBe(true);
    if (!result.ok || result.state !== "confirmed") throw new Error("expected confirmed");
    expect(result.proof).toEqual(input);
    expect(result.proof).not.toBe(input);
    expect(result.attestation.block_height).toBe(3_000_000);
  });

  it("accepts only proofs for the expected network", () => {
    expect(validateProof(confirmed()).ok).toBe(true);
    const mainnet = { ...confirmed(), attestations: [{ ...attestation(), network: "mainnet" }] };
    const onTestnet = validateProof(mainnet);
    expect(onTestnet).toEqual({ ok: false, errors: ["This receipt is for Zcash mainnet, but this server works on testnet."] });
    const onMainnet = validateProof(mainnet, "mainnet");
    expect(onMainnet).toMatchObject({ ok: true, state: "confirmed", attestation: { network: "mainnet" } });
    expect(validateProof(confirmed(), "mainnet").ok).toBe(false);
    expect(parseProofText(JSON.stringify(mainnet), "mainnet").ok).toBe(true);
  });

  it("treats zero attestations as pending", () => {
    const result = validateProof({ ...confirmed(), attestations: [] });
    expect(result).toMatchObject({ ok: true, state: "pending" });
  });

  it("rejects more than one attestation", () => {
    expect(validateProof({ ...confirmed(), attestations: [attestation(), attestation()] }).ok).toBe(false);
  });

  it.each([
    ["an array", []],
    ["null", null],
    ["a string", "proof"],
  ])("rejects %s", (_label, value) => {
    expect(validateProof(value).ok).toBe(false);
  });

  it("rejects unknown or missing top-level keys", () => {
    expect(validateProof({ ...confirmed(), extra: 1 }).ok).toBe(false);
    const { hash_algorithm: _omit, ...missing } = confirmed();
    expect(validateProof(missing).ok).toBe(false);
  });

  it("rejects unknown or missing attestation keys", () => {
    expect(validateProof({ ...confirmed(), attestations: [{ ...attestation(), note: "x" }] }).ok).toBe(false);
    const { memo_offset: _omit, ...missing } = attestation();
    expect(validateProof({ ...confirmed(), attestations: [missing] }).ok).toBe(false);
  });

  it.each([
    ["version 2", { version: 2 }],
    ["version as string", { version: "1" }],
    ["blake3", { hash_algorithm: "blake3" }],
    ["uppercase hash", { hash: HASH.toUpperCase() }],
    ["short hash", { hash: HASH.slice(1) }],
    ["attestations not an array", { attestations: {} }],
  ])("rejects %s", (_label, patch) => {
    expect(validateProof({ ...confirmed(), ...patch }).ok).toBe(false);
  });

  it.each([
    ["mainnet", { network: "mainnet" }],
    ["uppercase txid", { txid: TXID.toUpperCase() }],
    ["short txid", { txid: "ab" }],
    ["block height 0", { block_height: 0 }],
    ["negative block time", { block_time: -1 }],
    ["fractional block height", { block_height: 1.5 }],
    ["block height as string", { block_height: "100" }],
    ["block height above u32", { block_height: 4_294_967_296 }],
    ["memo offset above u16", { memo_offset: 65_536 }],
    ["control character in network", { network: "testnet\n" }],
  ])("rejects an attestation with %s", (_label, patch) => {
    expect(validateProof({ ...confirmed(), attestations: [{ ...attestation(), ...patch }] }).ok).toBe(false);
  });

  it("accepts the u32 and u16 boundaries", () => {
    const edge = { ...attestation(), block_height: 4_294_967_295, block_time: 0, memo_offset: 65_535 };
    expect(validateProof({ ...confirmed(), attestations: [edge] }).ok).toBe(true);
  });
});

describe("parseProofText", () => {
  it("parses a proof as written by the CLI (pretty-printed JSON)", () => {
    expect(parseProofText(JSON.stringify(confirmed(), null, 2))).toMatchObject({ ok: true, state: "confirmed" });
  });

  it("rejects invalid JSON", () => {
    expect(parseProofText("{not json").ok).toBe(false);
  });

  it("rejects oversized input before parsing", () => {
    expect(parseProofText(" ".repeat(MAX_PROOF_BYTES + 1)).ok).toBe(false);
  });
});
