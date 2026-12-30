/** API shapes shared by the server and the browser client. */
import type { BlockFacts } from "./blockCheck.js";
import type { ZcashNetwork } from "./network.js";
import type { Attestation, ZotsProof } from "./proof.js";
import type { BatchReceipt } from "./receipt.js";

/**
 * - `pending`: queued behind another zots run.
 * - `running`: zots is stamping (broadcast, then waiting for a block).
 * - `succeeded`: a confirmed, validated proof is available.
 * - `failed`: no proof, and as far as the server knows nothing was broadcast.
 * - `incomplete`: zots reported a transaction ID but stopped (or was stopped)
 *   before writing a confirmed proof. The transaction may be on-chain, but there
 *   is no receipt. `txid` carries what is known.
 */
export type StampJobStatus = "pending" | "running" | "succeeded" | "failed" | "incomplete";

export interface StampJobResponse {
  jobId: string;
  status: StampJobStatus;
  proof?: ZotsProof;
  /**
   * For `succeeded`: true when the height and time in the receipt were read from the
   * transaction's block, false when that lookup failed and they are what zots wrote.
   */
  blockVerified?: boolean;
  /** Human-readable explanation for `failed` and `incomplete`. Never contains CLI output. */
  error?: string;
  /** Machine-readable reason for `failed` and `incomplete`. */
  errorCode?: StampErrorCode;
  /** For `incomplete` only: the transaction ID zots printed before it stopped. */
  txid?: string;
  /** Present and true when the server runs in simulation mode: nothing real happened. */
  simulated?: true;
  /** Batch jobs: how many files share this stamp. */
  batchSize?: number;
  /** Batch jobs, once succeeded: one receipt per file, in the order the hashes were sent. */
  receipts?: BatchReceipt[];
}

/** POST /api/stamp/batch: 2 to 64 file digests, computed in the browser. File names are never sent. */
export interface BatchStampRequest {
  hashes: string[];
}

export type StampErrorCode =
  /** zots was stopped by the server's timeout. */
  | "timeout"
  /** zots exited with an error (for example, it gave up waiting for a block). */
  | "zots_failed"
  /** zots exited normally but the proof file was missing or failed validation. */
  | "bad_proof"
  /** Nothing was sent: the issuer wallet's funds are transparent, and zots stamps only from shielded funds. */
  | "funds_not_shielded"
  /** Nothing was sent: the issuer wallet has too little to pay for a stamp. */
  | "insufficient_funds"
  /** Anything else on the server side. */
  | "server_error";

export type VerifyStatus =
  | "invalid_proof"
  | "modified"
  | "pending"
  | "verification_not_ready"
  | "valid"
  | "not_found"
  | "cannot_verify"
  | "error";

export interface VerifyResponse {
  status: VerifyStatus;
  message: string;
  /** Present only for `valid`: what the receipt says. Not verified; see `chain` for the real block. */
  recorded?: Pick<Attestation, "network" | "txid" | "block_height" | "block_time">;
  /**
   * Present only for `valid`, when the block lookup succeeded: the block the transaction is
   * really in and that block's own timestamp, from lightwalletd.
   */
  chain?: BlockFacts & {
    /** False when the receipt records another block, or a time more than two hours away. */
    receiptAgrees: boolean;
  };
  errors?: string[];
  /** Present and true when the receipt is one file of a batch stamp (checked through its Merkle path). */
  batch?: true;
  /** Present and true when the server runs in simulation mode: nothing was checked on-chain. */
  simulated?: true;
  /** Present and true when the check used a viewing key sent with the request, not this server's wallet. */
  independent?: true;
}

/** POST /api/verify body. `viewingKey` (a UFVK) makes the check independent of this server's wallet. */
export interface VerifyRequest {
  proof: ZotsProof | BatchReceipt;
  fileHash: string;
  viewingKey?: string;
}

export interface HealthResponse {
  status: "ok";
  network: ZcashNetwork;
  /** Simulation mode: a fake zots inside the server; no transactions, no wallet. */
  simulated: boolean;
  /** `zots --version`, "simulated", or null when unknown. */
  zotsVersion: string | null;
  zotsBinaryFound: boolean;
  seedConfigured: boolean;
  /** True only when zots is configured and the wallet check says it is synced and funded (always true when simulated). */
  stampReady: boolean;
  /** Last result of `zots wallet balance`: a state code only, never the amount. */
  wallet: WalletState;
  /** Why stamping is off, for the UI; null when stampReady is true. */
  stampBlocker: StampBlocker | null;
  /** True only after a real, sanitized `zots verify` fixture exists and the gate is enabled. */
  liveVerifyEnabled: boolean;
  /** True when this server can check a receipt with a viewing key sent by the client (zots present, on-chain checks on; no seed needed). */
  independentCheckReady: boolean;
  /** Simulation mode only: the made-up key of the demo issuer, so the independent check can be tried. */
  simulatedViewingKey?: string;
}

/**
 * Issuer wallet, as `zots wallet balance` last reported it.
 * - checking: the first check after start has not finished yet
 * - ready: synced, and the total balance covers one stamp (zots 0.1.1 cannot report the shielded part on its own)
 * - low_balance: synced, but below the 20000 zatoshis zots needs for a stamp
 * - unavailable: the check failed (lightwalletd unreachable, zots error, unexpected output); retried every minute
 * - not_configured: no zots binary or no seed, so nothing was checked
 * - simulated: simulation mode, no wallet exists
 */
export type WalletState = "checking" | "ready" | "low_balance" | "unavailable" | "not_configured" | "simulated";

export type StampBlockerCode = "not_configured" | "wallet_checking" | "wallet_low_balance" | "wallet_unavailable";

export interface StampBlocker {
  code: StampBlockerCode;
  message: string;
}

/** Every error code the API sends in `ApiError.error`. */
export type ApiErrorCode =
  /** The body is not JSON or does not have the expected shape. */
  | "invalid_request"
  /** A hash is not exactly 64 lowercase hex characters. */
  | "invalid_hash"
  /** A viewing key is not a unified full viewing key for this server's network. */
  | "invalid_viewing_key"
  /** The request body is over the size limit. */
  | "too_large"
  /** zots is not configured on this server. */
  | "not_configured"
  /** The issuer wallet is not synced or not funded; see /api/health stampBlocker. */
  | "wallet_not_ready"
  /** Too many stamp jobs are active on the server. */
  | "busy"
  /** This client sent too many requests; see `retryAfterSeconds`. */
  | "rate_limited"
  /** The server's daily stamp limit (all clients together) is used up; see `retryAfterSeconds`. */
  | "daily_limit"
  /** A stamp for this hash is already queued or running; see `jobId`. */
  | "already_stamping"
  /** No stamp job with this ID (jobs are kept in memory only). */
  | "job_not_found"
  /** Unknown API route. */
  | "not_found"
  | "server_error";

export interface ApiError {
  error: ApiErrorCode;
  message: string;
  /** For `already_stamping`: the existing job to poll. */
  jobId?: string;
  /** For `rate_limited` and `daily_limit`: also sent as the Retry-After header. */
  retryAfterSeconds?: number;
}
