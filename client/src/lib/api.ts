import type { ApiError, HealthResponse, StampJobResponse, VerifyResponse } from "../../../shared/src/api.js";
import type { ZotsProof } from "../../../shared/src/proof.js";

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiRequestError("The ProofStamp server could not be reached. Check that it is running.", 0);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiRequestError(`The server sent an unreadable response (HTTP ${res.status}).`, res.status);
  }
  if (!res.ok && !(path === "/api/verify" && res.status === 400 && isVerifyResponse(body))) {
    const message = isApiError(body) ? body.message : `Request failed (HTTP ${res.status}).`;
    throw new ApiRequestError(message, res.status);
  }
  return body as T;
}

function isApiError(value: unknown): value is ApiError {
  return typeof value === "object" && value !== null && typeof (value as ApiError).message === "string" && "error" in value;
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
  stampJob: (jobId: string) => request<StampJobResponse>(`/api/stamp/${encodeURIComponent(jobId)}`),
  verify: (proof: ZotsProof, fileHash: string) => request<VerifyResponse>("/api/verify", json({ proof, fileHash })),
};
