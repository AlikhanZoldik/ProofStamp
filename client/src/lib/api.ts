import type { ApiError, ApiErrorCode, HealthResponse, StampJobResponse, VerifyResponse } from "../../../shared/src/api.js";
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { BatchReceipt } from "../../../shared/src/receipt.js";

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: ApiErrorCode | "network" | "unreadable" | "unknown",
    /** For `already_stamping`: the job that is already running for this file. */
    readonly jobId?: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiRequestError("The ProofStamp server could not be reached. Check your connection and that the server is running.", 0, "network");
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiRequestError(`The server sent an unreadable response (HTTP ${res.status}).`, res.status, "unreadable");
  }
  if (!res.ok && !(path === "/api/verify" && res.status === 400 && isVerifyResponse(body))) {
    if (isApiError(body)) throw new ApiRequestError(body.message, res.status, body.error, body.jobId);
    throw new ApiRequestError(`Request failed (HTTP ${res.status}).`, res.status, "unknown");
  }
  return body as T;
}

function isApiError(value: unknown): value is ApiError {
  return typeof value === "object" && value !== null && typeof (value as ApiError).message === "string" && typeof (value as ApiError).error === "string";
}

function isVerifyResponse(value: unknown): value is VerifyResponse {
  return typeof value === "object" && value !== null && typeof (value as VerifyResponse).status === "string";
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  health: () => request<HealthResponse>("/api/health"),
  startStamp: (hash: string) => request<Pick<StampJobResponse, "jobId" | "status">>("/api/stamp", json({ hash })),
  /** Digests only, in file order; file names stay in the browser. */
  startBatchStamp: (hashes: string[]) =>
    request<Pick<StampJobResponse, "jobId" | "status" | "batchSize">>("/api/stamp/batch", json({ hashes })),
  stampJob: (jobId: string) => request<StampJobResponse>(`/api/stamp/${encodeURIComponent(jobId)}`),
  verify: (proof: ZotsProof | BatchReceipt, fileHash: string, viewingKey?: string) =>
    request<VerifyResponse>("/api/verify", json(viewingKey ? { proof, fileHash, viewingKey } : { proof, fileHash })),
};
