/**
 * In-memory stamp jobs. Jobs disappear when the server restarts (hackathon MVP).
 * Stamps run one at a time through the shared zots queue.
 */
import { randomUUID } from "node:crypto";
import type { StampErrorCode, StampJobResponse, StampJobStatus } from "../../../shared/src/api.js";
import type { PathStep } from "../../../shared/src/merkle.js";
import type { ZotsProof } from "../../../shared/src/proof.js";
import { logError, logEvent } from "../log.js";
import type { ReceiptBlockSetter } from "../services/receiptBlock.js";
import type { Stamper, StampResult } from "../services/stamp.js";
import type { SerialQueue } from "./serialQueue.js";

interface StampJob {
  id: string;
  hash: string;
  status: StampJobStatus;
  createdAt: number;
  proof?: ZotsProof;
  blockVerified?: boolean;
  error?: string;
  errorCode?: StampErrorCode;
  txid?: string;
  /** Batch jobs: `hash` is the Merkle root; these are the file digests and their paths to it. */
  batch?: StampBatch;
}

export interface StampBatch {
  leaves: string[];
  paths: PathStep[][];
}

export interface StampJobLimits {
  /** Pending plus running jobs allowed at once. Each stamp spends funds and takes minutes. */
  maxActive: number;
  /** Total jobs kept in memory; the oldest finished jobs are dropped first. */
  maxStored: number;
}

export type CreateResult =
  | { kind: "created"; job: StampJobResponse }
  /** A job for the same hash is already pending or running. */
  | { kind: "duplicate"; jobId: string }
  | { kind: "busy" };

const isActive = (job: StampJob) => job.status === "pending" || job.status === "running";

export class StampJobs {
  private readonly jobs = new Map<string, StampJob>();

  constructor(
    private readonly stamper: Stamper,
    private readonly queue: SerialQueue,
    private readonly limits: StampJobLimits = { maxActive: 3, maxStored: 200 },
    /** Corrects the block in a new receipt. Runs outside the queue, so it never holds up other stamps or checks. */
    private readonly setBlock?: ReceiptBlockSetter,
  ) {}

  /** Why a stamp for `hash` cannot start right now, or null if it can. Creates nothing. */
  precheck(hash: string): Exclude<CreateResult, { kind: "created" }> | null {
    for (const job of this.jobs.values()) {
      if (isActive(job) && job.hash === hash) return { kind: "duplicate", jobId: job.id };
    }
    if (this.activeCount() >= this.limits.maxActive) return { kind: "busy" };
    return null;
  }

  /** `hash` is what zots stamps: the file digest, or for a batch the Merkle root. */
  create(hash: string, batch?: StampBatch): CreateResult {
    const blocked = this.precheck(hash);
    if (blocked) return blocked;
    this.evictFinished();
    const job: StampJob = { id: randomUUID(), hash, status: "pending", createdAt: Date.now(), ...(batch ? { batch } : {}) };
    this.jobs.set(job.id, job);
    void this.execute(job);
    return { kind: "created", job: toResponse(job) };
  }

  get(id: string): StampJobResponse | null {
    const job = this.jobs.get(id);
    return job ? toResponse(job) : null;
  }

  private async execute(job: StampJob): Promise<void> {
    let started = Date.now();
    try {
      const result = await this.queue.run<StampResult>(() => {
        job.status = "running";
        started = Date.now();
        return this.stamper(job.hash);
      });
      if (result.ok) {
        job.proof = result.proof;
        if (this.setBlock) {
          // A failure here must not lose the receipt zots already wrote.
          const settled = await this.setBlock(result.proof).catch(() => ({ proof: result.proof, blockVerified: false }));
          job.proof = settled.proof;
          job.blockVerified = settled.blockVerified;
        }
        job.status = "succeeded";
      } else {
        job.status = result.txid ? "incomplete" : "failed";
        job.error = result.error;
        job.errorCode = result.code;
        if (result.txid) job.txid = result.txid;
      }
    } catch {
      job.status = "failed";
      job.error = "Stamping failed because of an unexpected server error.";
      job.errorCode = "server_error";
    }
    // Status, code and duration only: never CLI output, hashes, txids or environment values.
    const fields = { job: job.id, status: job.status, code: job.errorCode ?? null, seconds: Math.round((Date.now() - started) / 1000) };
    if (job.status === "succeeded") logEvent("stamp", "finished", fields);
    else logError("stamp", "finished", fields);
  }

  private activeCount(): number {
    let n = 0;
    for (const job of this.jobs.values()) if (isActive(job)) n++;
    return n;
  }

  private evictFinished(): void {
    if (this.jobs.size < this.limits.maxStored) return;
    const finished = [...this.jobs.values()].filter((j) => !isActive(j)).sort((a, b) => a.createdAt - b.createdAt);
    for (const job of finished) {
      if (this.jobs.size < this.limits.maxStored) break;
      this.jobs.delete(job.id);
    }
  }
}

function toResponse(job: StampJob): StampJobResponse {
  const response: StampJobResponse = { jobId: job.id, status: job.status };
  if (job.status === "succeeded" && job.proof) {
    response.proof = job.proof;
    if (job.blockVerified !== undefined) response.blockVerified = job.blockVerified;
  }
  if (job.batch) {
    response.batchSize = job.batch.leaves.length;
    const proof = job.status === "succeeded" ? job.proof : undefined;
    if (proof) {
      response.receipts = job.batch.leaves.map((leaf_hash, i) => ({
        proofstamp_batch: 1,
        leaf_hash,
        path: job.batch!.paths[i]!,
        zots: proof,
      }));
    }
  }
  if ((job.status === "failed" || job.status === "incomplete") && job.error) {
    response.error = job.error;
    if (job.errorCode) response.errorCode = job.errorCode;
  }
  if (job.status === "incomplete" && job.txid) response.txid = job.txid;
  return response;
}
