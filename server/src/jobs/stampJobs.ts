/**
 * In-memory stamp jobs. Jobs disappear when the server restarts (hackathon MVP).
 * Stamps run one at a time through the shared zots queue.
 */
import { randomUUID } from "node:crypto";
import type { StampJobResponse, StampJobStatus } from "../../../shared/src/api.js";
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { Stamper } from "../services/stamp.js";
import type { SerialQueue } from "./serialQueue.js";

interface StampJob {
  id: string;
  hash: string;
  status: StampJobStatus;
  createdAt: number;
  proof?: ZotsProof;
  error?: string;
}

export interface StampJobLimits {
  /** Pending plus running jobs allowed at once. Each stamp spends testnet funds and takes minutes. */
  maxActive: number;
  /** Total jobs kept in memory; the oldest finished jobs are dropped first. */
  maxStored: number;
}

export class StampJobs {
  private readonly jobs = new Map<string, StampJob>();

  constructor(
    private readonly stamper: Stamper,
    private readonly queue: SerialQueue,
    private readonly limits: StampJobLimits = { maxActive: 3, maxStored: 200 },
  ) {}

  /** Returns null when too many jobs are already active. */
  create(hash: string): StampJobResponse | null {
    if (this.activeCount() >= this.limits.maxActive) return null;
    this.evictFinished();
    const job: StampJob = { id: randomUUID(), hash, status: "pending", createdAt: Date.now() };
    this.jobs.set(job.id, job);
    void this.queue.run(() => this.execute(job));
    return toResponse(job);
  }

  get(id: string): StampJobResponse | null {
    const job = this.jobs.get(id);
    return job ? toResponse(job) : null;
  }

  private async execute(job: StampJob): Promise<void> {
    job.status = "running";
    try {
      const result = await this.stamper(job.hash);
      if (result.ok) {
        job.status = "succeeded";
        job.proof = result.proof;
      } else {
        job.status = "failed";
        job.error = result.error;
      }
    } catch {
      job.status = "failed";
      job.error = "Stamping failed because of an unexpected server error.";
    }
    // Log the job status only: never CLI output, hashes or environment values.
    console.info(`[stamp ${job.id}] ${job.status}`);
  }

  private activeCount(): number {
    let n = 0;
    for (const job of this.jobs.values()) if (job.status === "pending" || job.status === "running") n++;
    return n;
  }

  private evictFinished(): void {
    if (this.jobs.size < this.limits.maxStored) return;
    const finished = [...this.jobs.values()]
      .filter((j) => j.status === "succeeded" || j.status === "failed")
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const job of finished) {
      if (this.jobs.size < this.limits.maxStored) break;
      this.jobs.delete(job.id);
    }
  }
}

function toResponse(job: StampJob): StampJobResponse {
  return {
    jobId: job.id,
    status: job.status,
    ...(job.status === "succeeded" && job.proof ? { proof: job.proof } : {}),
    ...(job.status === "failed" && job.error ? { error: job.error } : {}),
  };
}
