/**
 * Batch stamping: many file fingerprints, one Zcash transaction.
 *
 * The files' SHA-256 digests (computed in the browser) become the leaves of a
 * binary Merkle tree. zots stamps only the root. Each file then gets a receipt
 * with its own digest and the sibling hashes on the way up to the root, so it
 * can be checked on its own without the other files or their receipts.
 *
 * Construction (same domain separation as RFC 6962 / Certificate Transparency):
 *   leaf   = SHA-256(0x00 || fileDigest)
 *   parent = SHA-256(0x01 || left || right)
 * A leaf can therefore never be passed off as an inner node or the other way
 * round. A node without a partner on its level is carried up unchanged instead
 * of being paired with itself, which avoids the duplicated-last-leaf ambiguity
 * (CVE-2012-2459 in Bitcoin's tree).
 *
 * Uses Web Crypto (`crypto.subtle`), available in browsers and in Node 20+.
 */
import { isSha256Hex } from "./hash.js";

export const MIN_BATCH_FILES = 2;
export const MAX_BATCH_FILES = 64;
/** ceil(log2(MAX_BATCH_FILES)): the longest possible path. */
export const MAX_PATH_LENGTH = 6;

/** One step up the tree: the sibling's hash and on which side of us it sits. */
export interface PathStep {
  side: "left" | "right";
  hash: string;
}

export interface MerkleTree {
  root: string;
  /** paths[i] leads from fileDigests[i] to root. */
  paths: PathStep[][];
}

const LEAF_PREFIX = 0x00;
const NODE_PREFIX = 0x01;

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

async function sha256(prefix: number, ...parts: string[]): Promise<string> {
  const data = new Uint8Array(1 + parts.length * 32);
  data[0] = prefix;
  parts.forEach((p, i) => data.set(hexToBytes(p), 1 + i * 32));
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}

export const leafNode = (fileDigest: string) => sha256(LEAF_PREFIX, fileDigest);
export const parentNode = (left: string, right: string) => sha256(NODE_PREFIX, left, right);

/** Why these digests cannot form a batch, or null if they can. */
export function batchProblem(fileDigests: unknown): string | null {
  if (!Array.isArray(fileDigests)) return "hashes must be a list.";
  if (fileDigests.length < MIN_BATCH_FILES || fileDigests.length > MAX_BATCH_FILES) {
    return `A batch holds ${MIN_BATCH_FILES} to ${MAX_BATCH_FILES} files.`;
  }
  if (!fileDigests.every(isSha256Hex)) return "Every hash must be exactly 64 lowercase hex characters (a SHA-256 digest).";
  if (new Set(fileDigests).size !== fileDigests.length) return "The same file appears twice in the batch.";
  return null;
}

export async function buildMerkleTree(fileDigests: string[]): Promise<MerkleTree> {
  const problem = batchProblem(fileDigests);
  if (problem) throw new Error(problem);

  const paths: PathStep[][] = fileDigests.map(() => []);
  // Each node remembers which leaves sit under it, so their paths can be extended.
  let level = await Promise.all(fileDigests.map(async (d, i) => ({ hash: await leafNode(d), leaves: [i] })));
  while (level.length > 1) {
    const next: typeof level = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!;
      const right = level[i + 1];
      if (!right) {
        next.push(left); // carried up unchanged
        continue;
      }
      for (const leaf of left.leaves) paths[leaf]!.push({ side: "right", hash: right.hash });
      for (const leaf of right.leaves) paths[leaf]!.push({ side: "left", hash: left.hash });
      next.push({ hash: await parentNode(left.hash, right.hash), leaves: [...left.leaves, ...right.leaves] });
    }
    level = next;
  }
  return { root: level[0]!.hash, paths };
}

/** Recomputes the root from one file digest and its path. */
export async function rootFromPath(fileDigest: string, path: readonly PathStep[]): Promise<string> {
  let node = await leafNode(fileDigest);
  for (const step of path) node = step.side === "left" ? await parentNode(step.hash, node) : await parentNode(node, step.hash);
  return node;
}
