/**
 * The two kinds of receipt ProofStamp hands out, and their strict validation.
 *
 * - single: a plain zots proof (what `zots stamp` writes), for one file.
 * - batch: one file out of a batch stamped in a single transaction:
 *
 *     {
 *       "proofstamp_batch": 1,
 *       "leaf_hash": "<the file's SHA-256>",
 *       "path": [{ "side": "left" | "right", "hash": "<64 hex>" }, ...],
 *       "zots": { <zots proof whose hash is the Merkle root> }
 *     }
 *
 * The batch format is ProofStamp's own; zots never sees it. The server
 * recomputes the root from leaf_hash and path, requires it to equal
 * zots.hash, and only then runs `zots verify` on the inner proof.
 */
import { isSha256Hex } from "./hash.js";
import { MAX_PATH_LENGTH, rootFromPath, type PathStep } from "./merkle.js";
import type { ZcashNetwork } from "./network.js";
import { MAX_PROOF_BYTES, validateProof, type ProofCheck, type ZotsProof } from "./proof.js";

export interface BatchReceipt {
  proofstamp_batch: 1;
  leaf_hash: string;
  path: PathStep[];
  zots: ZotsProof;
}

type ValidProof = Extract<ProofCheck, { ok: true }>;

export type ReceiptCheck =
  | {
      ok: true;
      kind: "single";
      /** The SHA-256 the checked file must have. */
      fileHash: string;
      proofCheck: ValidProof;
    }
  | { ok: true; kind: "batch"; fileHash: string; receipt: BatchReceipt; proofCheck: ValidProof }
  | { ok: false; errors: string[] };

const BATCH_KEYS = ["proofstamp_batch", "leaf_hash", "path", "zots"] as const;
const STEP_KEYS = ["side", "hash"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(obj);
  return actual.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

export function isBatchReceiptShape(value: unknown): boolean {
  return isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, "proofstamp_batch");
}

function validateBatch(value: Record<string, unknown>, network: ZcashNetwork): ReceiptCheck {
  if (!hasExactKeys(value, BATCH_KEYS)) {
    return { ok: false, errors: [`A batch receipt must have exactly these fields: ${BATCH_KEYS.join(", ")}.`] };
  }
  const errors: string[] = [];
  if (value.proofstamp_batch !== 1) errors.push("Unsupported batch receipt version (expected 1).");
  if (!isSha256Hex(value.leaf_hash)) errors.push("leaf_hash must be 64 lowercase hex characters.");
  const path: PathStep[] = [];
  if (!Array.isArray(value.path) || value.path.length < 1 || value.path.length > MAX_PATH_LENGTH) {
    errors.push(`path must be a list of 1 to ${MAX_PATH_LENGTH} steps.`);
  } else {
    for (const step of value.path) {
      if (!isPlainObject(step) || !hasExactKeys(step, STEP_KEYS) || (step.side !== "left" && step.side !== "right") || !isSha256Hex(step.hash)) {
        errors.push('Each path step must be { "side": "left" | "right", "hash": "<64 lowercase hex>" }.');
        break;
      }
      path.push({ side: step.side, hash: step.hash });
    }
  }
  const proofCheck = validateProof(value.zots, network);
  if (!proofCheck.ok) errors.push(...proofCheck.errors.map((e) => `zots: ${e}`));
  if (errors.length > 0 || !proofCheck.ok) return { ok: false, errors };

  // A fresh copy of validated fields only, like validateProof.
  const receipt: BatchReceipt = { proofstamp_batch: 1, leaf_hash: value.leaf_hash as string, path, zots: proofCheck.proof };
  return { ok: true, kind: "batch", fileHash: receipt.leaf_hash, receipt, proofCheck };
}

/** Structural validation of either receipt kind. Does not check the Merkle path; see `batchPathLeadsToRoot`. */
export function validateReceipt(value: unknown, network: ZcashNetwork = "testnet"): ReceiptCheck {
  if (isBatchReceiptShape(value)) return validateBatch(value as Record<string, unknown>, network);
  const proofCheck = validateProof(value, network);
  if (!proofCheck.ok) return proofCheck;
  return { ok: true, kind: "single", fileHash: proofCheck.proof.hash, proofCheck };
}

/** True when leaf_hash and path recompute to the root that zots stamped. */
export async function batchPathLeadsToRoot(receipt: BatchReceipt): Promise<boolean> {
  return (await rootFromPath(receipt.leaf_hash, receipt.path)) === receipt.zots.hash;
}

/** Parse receipt file text (size-capped), then validate it. */
export function parseReceiptText(text: string, network: ZcashNetwork = "testnet"): ReceiptCheck {
  if (text.length > MAX_PROOF_BYTES) return { ok: false, errors: ["The file is too large to be a ProofStamp receipt."] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["The receipt is not valid JSON."] };
  }
  return validateReceipt(parsed, network);
}
