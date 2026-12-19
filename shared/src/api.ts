/** API shapes shared by the server and the browser client. */
import type { Attestation, ZotsProof } from "./proof.js";

export type StampJobStatus = "pending" | "running" | "succeeded" | "failed";

export interface StampJobResponse {
  jobId: string;
  status: StampJobStatus;
  proof?: ZotsProof;
  error?: string;
}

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
}

export interface HealthResponse {
  status: "ok";
  network: "testnet";
  zotsBinaryFound: boolean;
  seedConfigured: boolean;
  stampReady: boolean;
  /** True only after a real, sanitized `zots verify` fixture exists and the gate is enabled. */
  liveVerifyEnabled: boolean;
}

export interface ApiError {
  error: string;
  message: string;
}
