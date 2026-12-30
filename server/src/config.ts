/**
 * Server configuration from environment variables.
 *
 * Never log, return or include any environment value in errors. Only booleans
 * derived from it ("is the seed configured?") ever leave this module.
 */
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { ZcashNetwork } from "../../shared/src/network.js";
import type { RateLimitRule } from "./services/rateLimiter.js";

export interface AppConfig {
  /**
   * Zcash network for zots and for accepted proofs. Testnet unless ZOTS_NETWORK
   * is "mainnet" AND PROOFSTAMP_ALLOW_MAINNET is exactly "true".
   */
  network: ZcashNetwork;
  /**
   * Demo mode: an in-process fake zots (services/simulatedZots.ts) replaces the
   * binary. Nothing is spawned and no wallet is touched. Every API response and
   * the UI are marked as simulated.
   */
  simulate: boolean;
  /** Absolute path to the zots binary, or null when ZOTS_BIN is unset. */
  zotsBin: string | null;
  seedConfigured: boolean;
  /**
   * lightwalletd server asked for a transaction's block and time: ZOTS_LIGHTWALLETD, the
   * one zots uses. Null when it is set to something that is not an http(s) URL; block
   * times then stay unverified.
   */
  lightwalletd: URL | null;
  /**
   * Gate for on-chain verification. Defaults to false. Enable it only after a real
   * `zots verify` output has been captured, sanitized and covered by a fixture test
   * (CLAUDE.md, verify contract step 7). While it is false, /api/verify answers
   * `verification_not_ready` instead of running zots.
   */
  liveVerifyEnabled: boolean;
  host: string;
  port: number;
  /** zots stamp polls up to 10 x 30 s after syncing, so allow well over 5 minutes. */
  stampTimeoutMs: number;
  verifyTimeoutMs: number;
  /** Cap on captured stdout and stderr. Larger output counts as truncated, so the result is an error. */
  maxOutputBytes: number;
  /** Per-IP limit on POST /api/stamp. Each stamp spends wallet funds. */
  stampRateLimit: RateLimitRule;
  /**
   * Limit on stamps from all clients together, per day. The per-IP limit can be dodged
   * with many addresses; this caps what the wallet can spend in a day whatever the source.
   */
  stampDailyLimit: RateLimitRule;
  /** Per-IP limit on POST /api/verify. A verify that reaches zots syncs the wallet. */
  verifyRateLimit: RateLimitRule;
  /**
   * Take the client IP from the first X-Forwarded-For hop. Turn on only behind a
   * reverse proxy you control; otherwise clients could pick their own IP.
   */
  trustProxy: boolean;
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** Default stamps per day from all clients: lower on mainnet, where each one costs real ZEC. */
const DEFAULT_STAMPS_PER_DAY = { testnet: 48, mainnet: 10 } as const;

/** Public servers used when ZOTS_LIGHTWALLETD is unset. */
const DEFAULT_LIGHTWALLETD = { testnet: "https://testnet.zec.rocks:443", mainnet: "https://zec.rocks:443" } as const;

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): AppConfig {
  const networkRaw = env.ZOTS_NETWORK;
  let network: ZcashNetwork = "testnet";
  if (networkRaw === "mainnet") {
    if (env.PROOFSTAMP_ALLOW_MAINNET !== "true") {
      throw new ConfigError(
        'ZOTS_NETWORK is "mainnet", which spends real ZEC. Set PROOFSTAMP_ALLOW_MAINNET=true as well to confirm, or use testnet.',
      );
    }
    // zots (upstream and our fork) uses testnet consensus parameters for every wallet operation;
    // ZOTS_NETWORK only labels the proof. A real mainnet run would mislabel testnet stamps or fail,
    // so only the fake zots of simulation mode may run on "mainnet".
    if (env.PROOFSTAMP_SIMULATE !== "true") {
      throw new ConfigError(
        'ZOTS_NETWORK is "mainnet", but zots supports only testnet: it builds every transaction with testnet parameters and only labels the proof "mainnet". ProofStamp refuses to start. Use testnet.',
      );
    }
    network = "mainnet";
  } else if (networkRaw !== undefined && networkRaw !== "" && networkRaw !== "testnet") {
    throw new ConfigError('ZOTS_NETWORK must be "testnet" (the default) or "mainnet". ProofStamp refuses to start on anything else.');
  }

  const binRaw = env.ZOTS_BIN?.trim();
  let zotsBin: string | null = null;
  if (binRaw) {
    if (!isAbsolute(binRaw)) throw new ConfigError("ZOTS_BIN must be an absolute path to the zots binary.");
    zotsBin = binRaw;
  }

  const portRaw = env.PORT?.trim();
  const port = portRaw ? Number(portRaw) : 8787;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new ConfigError("PORT must be a whole number from 1 to 65535.");

  return {
    network,
    simulate: env.PROOFSTAMP_SIMULATE === "true",
    zotsBin,
    seedConfigured: typeof env.ZOTS_SEED === "string" && env.ZOTS_SEED.trim().length > 0,
    lightwalletd: lightwalletdUrl(env.ZOTS_LIGHTWALLETD, network),
    liveVerifyEnabled: env.PROOFSTAMP_ENABLE_LIVE_VERIFY === "true",
    host: env.HOST?.trim() || "127.0.0.1",
    port,
    stampTimeoutMs: 15 * 60_000,
    verifyTimeoutMs: 3 * 60_000,
    maxOutputBytes: 256 * 1024,
    stampRateLimit: { max: perHour(env, "PROOFSTAMP_STAMP_LIMIT_PER_HOUR", 6), windowMs: HOUR_MS },
    stampDailyLimit: { max: perHour(env, "PROOFSTAMP_STAMP_LIMIT_PER_DAY", DEFAULT_STAMPS_PER_DAY[network]), windowMs: DAY_MS },
    verifyRateLimit: { max: perHour(env, "PROOFSTAMP_VERIFY_LIMIT_PER_HOUR", 60), windowMs: HOUR_MS },
    trustProxy: env.PROOFSTAMP_TRUST_PROXY === "true",
  };
}

/** Never throws and never reports the value: it may hold a private host name. */
export function lightwalletdUrl(raw: string | undefined, network: ZcashNetwork): URL | null {
  try {
    const url = new URL(raw?.trim() || DEFAULT_LIGHTWALLETD[network]);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** A whole number of requests per window; 0 turns the limit off. */
function perHour(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value)) throw new ConfigError(`${name} must be a whole number (0 turns the limit off).`);
  return value;
}

/** True when the configured path exists and is a regular file. Never throws. */
export function binaryExists(path: string | null): boolean {
  if (!path) return false;
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
