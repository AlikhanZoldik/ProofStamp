/**
 * Unified full viewing keys (ZIP 316) for independent checks.
 *
 * A viewing key lets zots decrypt the issuer wallet's memos without its seed,
 * so anyone the issuer gave the key to can check a receipt on any ProofStamp
 * server, not only the issuer's. Only the format is checked here; zots decodes
 * the key itself (checksum, network, key items) and fails on anything else.
 *
 * The key reveals every transaction and memo of that wallet (it cannot spend).
 * It is not logged and not returned by the server.
 */
import type { ZcashNetwork } from "./network.js";

/** Human-readable part of an encoded UFVK, per network (ZIP 316). */
export const UFVK_PREFIX: Record<ZcashNetwork, string> = { testnet: "uviewtest1", mainnet: "uview1" };

/** Bech32 data characters (no 1, b, i, o). Encoded UFVKs are all lowercase. */
const BECH32_DATA = /^[ac-hj-np-z02-9]+$/;

/** Generous bounds: a UFVK with all receivers is several hundred characters. */
export const UFVK_MIN_LENGTH = 100;
export const UFVK_MAX_LENGTH = 2000;

/** 12 to 24 words of lowercase letters: the shape of a BIP-39 seed phrase. */
const SEED_PHRASE = /^[a-z]+(\s+[a-z]+){11,23}$/;

/** Why `value` is not a plausible UFVK for `network`, or null if it is. */
export function viewingKeyProblem(value: unknown, network: ZcashNetwork): string | null {
  if (typeof value !== "string") return "The viewing key must be text.";
  if (SEED_PHRASE.test(value.trim())) {
    return "This looks like a seed phrase. Never paste a seed anywhere: it controls the wallet's funds. A viewing key is one long string that starts with " + UFVK_PREFIX[network] + ".";
  }
  if (/^secret-/.test(value.trim())) {
    return "This looks like a spending key. Never paste a spending key anywhere: it controls the wallet's funds. A viewing key starts with " + UFVK_PREFIX[network] + ".";
  }
  if (value.length < UFVK_MIN_LENGTH || value.length > UFVK_MAX_LENGTH) {
    return `A unified full viewing key is ${UFVK_MIN_LENGTH} to ${UFVK_MAX_LENGTH} characters long.`;
  }
  const prefix = UFVK_PREFIX[network];
  if (!value.startsWith(prefix)) {
    const other = network === "testnet" ? UFVK_PREFIX.mainnet : UFVK_PREFIX.testnet;
    return value.startsWith(other)
      ? `This viewing key is for the other network. This server checks ${network} receipts, whose keys start with ${prefix}.`
      : `A ${network} unified full viewing key starts with ${prefix}.`;
  }
  if (!BECH32_DATA.test(value.slice(prefix.length))) {
    return "The viewing key contains characters a unified full viewing key never has (it is lowercase letters and digits, without b, i, o or 1 after the prefix).";
  }
  return null;
}

/**
 * The made-up issuer key of simulation mode. It is not a real key (zots would
 * reject it); the fake zots accepts it as the demo issuer's key and treats any
 * other key as a different wallet's.
 */
export function simulatedViewingKey(network: ZcashNetwork): string {
  return UFVK_PREFIX[network] + "dem5".repeat(60);
}
