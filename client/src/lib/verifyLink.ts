/**
 * "Check in one click" links.
 *
 * The receipt travels inside the URL *fragment*: <origin>/#check=<base64url>.
 * Browsers never send the fragment to the server, so opening the link does not
 * put the receipt into any request or access log. The page decodes it, rebuilds
 * the receipt JSON, validates it with the same strict rules as an uploaded
 * receipt, and opens the check page with it filled in. The person checking still
 * chooses the document, which is fingerprinted in their browser as usual.
 *
 * To keep QR codes small enough to scan, the receipt is packed into bytes
 * (about 75 for a single receipt, at most about 310 for a batch one):
 *
 *   u8 format (1) | u8 kind (0 single, 1 batch) | u8 network (0 testnet, 1 mainnet)
 *   32 hash (the stamped hash: file digest, or Merkle root)
 *   32 txid | u32 block_height | u32 block_time | u16 memo_offset   (big-endian)
 *   batch only: 32 leaf_hash | u8 steps | steps x (u8 side (0 left, 1 right) | 32 hash)
 *
 * Only confirmed receipts (one attestation) can be packed; everything else
 * gets no link.
 */
import type { ZcashNetwork } from "../../../shared/src/network.js";
import type { ZotsProof } from "../../../shared/src/proof.js";
import { parseReceiptText, type BatchReceipt, type ReceiptCheck } from "../../../shared/src/receipt.js";

export const CHECK_PARAM = "check";
const FORMAT = 1;
/** Longest packed receipt: 3 + 32 + 32 + 10 + 32 + 1 + 6 * 33 = 308 bytes, so 411 base64url characters. */
const MAX_ENCODED = 600;

function hexBytes(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

function toBase64Url(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  try {
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const isBatch = (r: ZotsProof | BatchReceipt): r is BatchReceipt => "proofstamp_batch" in r;

/** Packs a validated receipt; null when it has no attestation. */
export function packReceipt(receipt: ZotsProof | BatchReceipt): number[] | null {
  const proof = isBatch(receipt) ? receipt.zots : receipt;
  const a = proof.attestations[0];
  if (!a || proof.attestations.length !== 1) return null;
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const bytes = [FORMAT, isBatch(receipt) ? 1 : 0, a.network === "mainnet" ? 1 : 0, ...hexBytes(proof.hash), ...hexBytes(a.txid)];
  bytes.push(...u32(a.block_height), ...u32(a.block_time), (a.memo_offset >>> 8) & 255, a.memo_offset & 255);
  if (isBatch(receipt)) {
    bytes.push(...hexBytes(receipt.leaf_hash), receipt.path.length);
    for (const step of receipt.path) bytes.push(step.side === "left" ? 0 : 1, ...hexBytes(step.hash));
  }
  return bytes;
}

/** Rebuilds receipt JSON from packed bytes, or null if they are malformed. Validation happens afterwards. */
export function unpackReceipt(bytes: Uint8Array): unknown | null {
  let at = 0;
  const take = (n: number) => {
    if (at + n > bytes.length) throw new Error("short");
    const part = bytes.subarray(at, at + n);
    at += n;
    return part;
  };
  const u8 = () => take(1)[0]!;
  const u32 = () => {
    const b = take(4);
    return ((b[0]! << 24) >>> 0) + (b[1]! << 16) + (b[2]! << 8) + b[3]!;
  };
  try {
    if (u8() !== FORMAT) return null;
    const kind = u8();
    const net = u8();
    if (kind > 1 || net > 1) return null;
    const hash = toHex(take(32));
    const txid = toHex(take(32));
    const block_height = u32();
    const block_time = u32();
    const memo = take(2);
    const proof = {
      version: 1,
      hash,
      hash_algorithm: "sha256",
      attestations: [{ network: net === 1 ? "mainnet" : "testnet", txid, block_height, block_time, memo_offset: (memo[0]! << 8) + memo[1]! }],
    };
    if (kind === 0) return at === bytes.length ? proof : null;
    const leaf_hash = toHex(take(32));
    const steps = u8();
    const path = [];
    for (let i = 0; i < steps; i++) {
      const side = u8();
      if (side > 1) return null;
      path.push({ side: side === 0 ? "left" : "right", hash: toHex(take(32)) });
    }
    return at === bytes.length ? { proofstamp_batch: 1, leaf_hash, path, zots: proof } : null;
  } catch {
    return null;
  }
}

/** The link to the check page at `base` (an origin plus path, no fragment) with this receipt filled in; null if it cannot be packed. */
export function verifyLinkFor(receipt: ZotsProof | BatchReceipt, base: string): string | null {
  const bytes = packReceipt(receipt);
  return bytes ? `${base}#${CHECK_PARAM}=${toBase64Url(bytes)}` : null;
}

/** The current page without its fragment: where the check link should point. */
export function currentBase(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

/** `text` is the rebuilt receipt JSON when decoding worked. */
export type LinkedReceipt = { found: false } | { found: true; check: ReceiptCheck; text?: string };

/** Reads a receipt from a fragment such as "#check=…". Anything malformed becomes a failed check, never an exception. */
export function receiptFromHash(hash: string, network: ZcashNetwork): LinkedReceipt {
  const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
  const prefix = `${CHECK_PARAM}=`;
  if (!fragment.startsWith(prefix)) return { found: false };
  const encoded = fragment.slice(prefix.length);
  const damaged: LinkedReceipt = { found: true, check: { ok: false, errors: ["The link is damaged: its receipt could not be read."] } };
  if (encoded.length > MAX_ENCODED) return damaged;
  const bytes = fromBase64Url(encoded);
  const value = bytes ? unpackReceipt(bytes) : null;
  if (value === null) return damaged;
  const text = JSON.stringify(value, null, 2);
  return { found: true, check: parseReceiptText(text, network), text };
}
