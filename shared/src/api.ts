/** API shapes shared by the server and the browser client. */
import type { ZcashNetwork } from "./network.js";
import type { Attestation, ZotsProof } from "./proof.js";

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
  /** Human-readable explanation for `failed` and `incomplete`. Never contains CLI output. */
  error?: string;
  /** Machine-readable reason for `failed` and `incomplete`. */
  errorCode?: StampErrorCode;
  /** For `incomplete` only: the transaction ID zots printed before it stopped. */
  txid?: string;
  /** Present and true when the server runs in simulation mode: nothing real happened. */
  simulated?: true;
}

export type StampErrorCode =
  /** zots was stopped by the server's timeout. */
  | "timeout"
  /** zots exited with an error (for example, it gave up waiting for a block). */
  | "zots_failed"
  /** zots exited normally but the proof file was missing or failed validation. */
  | "bad_proof"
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
  /** Present only for `valid`. All values are recorded in the proof, not verified by zots. */
  recorded?: Pick<Attestation, "network" | "txid" | "block_height" | "block_time">;
  errors?: string[];
  /** Present and true when the server runs in simulation mode: nothing was checked on-chain. */
  simulated?: true;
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
  stampReady: boolean;
  /** True only after a real, sanitized `zots verify` fixture exists and the gate is enabled. */
  liveVerifyEnabled: boolean;
}

/** Every error code the API sends in `ApiError.error`. */
export type ApiErrorCode =
  /** The body is not JSON or does not have the expected shape. */
  | "invalid_request"
  /** A hash is not exactly 64 lowercase hex characters. */
  | "invalid_hash"
  /** The request body is over the size limit. */
  | "too_large"
  /** zots is not configured on this server. */
  | "not_configured"
  /** Too many stamp jobs are active on the server. */
  | "busy"
  /** This client sent too many requests; see `retryAfterSeconds`. */
  | "rate_limited"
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
  /** For `rate_limited`: also sent as the Retry-After header. */
  retryAfterSeconds?: number;
}
