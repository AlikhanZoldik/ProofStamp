/**
 * Strict validation of `.zots` proofs, following the "Verify contract" in CLAUDE.md.
 *
 * The format mirrors what zots 0.1.1 writes (zots-core/src/proof.rs). It is
 * deliberately stricter than the CLI: only SHA-256, only the server's network
 * (testnet unless configured otherwise), exact keys and at most one
 * attestation, because zots verifies only `attestations[0]`.
 */
import { isSha256Hex } from "./hash.js";
import type { ZcashNetwork } from "./network.js";

export interface Attestation {
  network: ZcashNetwork;
  txid: string;
  block_height: number;
  block_time: number;
  memo_offset: number;
}

export interface ZotsProof {
  version: 1;
  hash: string;
  hash_algorithm: "sha256";
  attestations: Attestation[];
}

export type ProofCheck =
  | { ok: true; state: "confirmed"; proof: ZotsProof; attestation: Attestation }
  | { ok: true; state: "pending"; proof: ZotsProof }
  | { ok: false; errors: string[] };

/** Size cap for a proof file, in bytes or characters. A real proof is about 300 bytes. */
export const MAX_PROOF_BYTES = 16 * 1024;

const PROOF_KEYS = ["version", "hash", "hash_algorithm", "attestations"] as const;
const ATTESTATION_KEYS = ["network", "txid", "block_height", "block_time", "memo_offset"] as const;
const U32_MAX = 4_294_967_295;
const U16_MAX = 65_535;
// C0 controls, DEL and C1 controls.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(obj);
  return actual.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function checkAttestation(value: unknown, network: ZcashNetwork, errors: string[]): Attestation | null {
  if (!isPlainObject(value)) {
    errors.push("Attestation must be an object.");
    return null;
  }
  if (!hasExactKeys(value, ATTESTATION_KEYS)) {
    errors.push(`Attestation must have exactly these fields: ${ATTESTATION_KEYS.join(", ")}.`);
    return null;
  }
  const before = errors.length;
  if (value.network !== network) {
    errors.push(
      value.network === "testnet" || value.network === "mainnet"
        ? `This receipt is for Zcash ${value.network}, but this server works on ${network}.`
        : `Network must be "${network}".`,
    );
  }
  if (typeof value.txid !== "string" || !/^[0-9a-f]{64}$/.test(value.txid)) {
    errors.push("Transaction ID must be 64 lowercase hex characters.");
  }
  if (!isIntInRange(value.block_height, 1, U32_MAX)) errors.push("Block height must be a whole number from 1 to 4294967295.");
  if (!isIntInRange(value.block_time, 0, U32_MAX)) errors.push("Block time must be a whole number from 0 to 4294967295.");
  if (!isIntInRange(value.memo_offset, 0, U16_MAX)) errors.push("Memo offset must be a whole number from 0 to 65535.");
  if (errors.length > before) return null;
  return {
    network,
    txid: value.txid as string,
    block_height: value.block_height as number,
    block_time: value.block_time as number,
    memo_offset: value.memo_offset as number,
  };
}

/**
 * Validate an already-parsed proof value. On success, returns a fresh object holding
 * only the validated fields, never the caller's object. That copy is what gets
 * re-serialized for zots.
 */
export function validateProof(value: unknown, network: ZcashNetwork = "testnet"): ProofCheck {
  const errors: string[] = [];
  if (!isPlainObject(value)) return { ok: false, errors: ["Proof must be a JSON object."] };
  if (!hasExactKeys(value, PROOF_KEYS)) {
    return { ok: false, errors: [`Proof must have exactly these fields: ${PROOF_KEYS.join(", ")}.`] };
  }
  if (value.version !== 1) errors.push("Unsupported proof version (expected 1).");
  if (value.hash_algorithm !== "sha256") errors.push("Only SHA-256 proofs are accepted.");
  if (!isSha256Hex(value.hash)) errors.push("Proof hash must be 64 lowercase hex characters.");
  if (!Array.isArray(value.attestations)) {
    errors.push("Attestations must be a list.");
    return { ok: false, errors };
  }
  if (value.attestations.length > 1) {
    errors.push("Proofs with more than one attestation are not accepted: zots checks only the first.");
    return { ok: false, errors };
  }
  const attestation = value.attestations.length === 1 ? checkAttestation(value.attestations[0], network, errors) : null;
  if (errors.length > 0) return { ok: false, errors };

  const proof: ZotsProof = {
    version: 1,
    hash: value.hash as string,
    hash_algorithm: "sha256",
    attestations: attestation ? [attestation] : [],
  };
  // Guard from the contract: every format check above already excludes control characters.
  if (CONTROL_CHARS.test(JSON.stringify(proof))) return { ok: false, errors: ["Proof contains control characters."] };

  return attestation
    ? { ok: true, state: "confirmed", proof, attestation }
    : { ok: true, state: "pending", proof };
}

/** Parse proof file text (size-capped), then validate it. */
export function parseProofText(text: string, network: ZcashNetwork = "testnet"): ProofCheck {
  if (text.length > MAX_PROOF_BYTES) return { ok: false, errors: ["Proof file is too large to be a .zots proof."] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["Proof file is not valid JSON."] };
  }
  return validateProof(parsed, network);
}
