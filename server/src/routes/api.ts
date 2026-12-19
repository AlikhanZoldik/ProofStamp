import { Router, type Response } from "express";
import type { ApiError, HealthResponse, VerifyResponse } from "../../../shared/src/api.js";
import { isSha256Hex } from "../../../shared/src/hash.js";
import { validateProof } from "../../../shared/src/proof.js";
import type { AppConfig } from "../config.js";
import type { StampJobs } from "../jobs/stampJobs.js";
import type { Verifier } from "../services/verify.js";
import { isObjectWithExactKeys, isUuid } from "../validation/body.js";

export interface ApiDeps {
  config: AppConfig;
  stampJobs: StampJobs;
  verifier: Verifier;
  binaryExists: (path: string | null) => boolean;
}

function sendError(res: Response, status: number, error: string, message: string) {
  const body: ApiError = { error, message };
  res.status(status).json(body);
}

function verifyReply(res: Response, body: VerifyResponse, httpStatus = 200) {
  res.status(httpStatus).json(body);
}

const NOT_CONFIGURED =
  "This server is missing zots configuration (ZOTS_BIN pointing to the zots binary, and ZOTS_SEED). See .env.example.";

export function createApiRouter(deps: ApiDeps): Router {
  const { config, stampJobs, verifier } = deps;
  const router = Router();

  const stampReady = () => deps.binaryExists(config.zotsBin) && config.seedConfigured;

  router.get("/health", (_req, res) => {
    const zotsBinaryFound = deps.binaryExists(config.zotsBin);
    const body: HealthResponse = {
      status: "ok",
      network: "testnet",
      zotsBinaryFound,
      seedConfigured: config.seedConfigured,
      stampReady: zotsBinaryFound && config.seedConfigured,
      liveVerifyEnabled: config.liveVerifyEnabled,
    };
    res.json(body);
  });

  router.post("/stamp", (req, res) => {
    const body: unknown = req.body;
    if (!isObjectWithExactKeys(body, ["hash"])) {
      return sendError(res, 400, "invalid_request", 'Send a JSON body of the form { "hash": "<64 lowercase hex>" }.');
    }
    if (!isSha256Hex(body.hash)) {
      return sendError(res, 400, "invalid_hash", "The hash must be exactly 64 lowercase hex characters (a SHA-256 digest).");
    }
    if (!stampReady()) return sendError(res, 503, "not_configured", NOT_CONFIGURED);

    const job = stampJobs.create(body.hash);
    if (!job) {
      return sendError(res, 429, "busy", "Several stamps are already in progress. Wait for one to finish and try again.");
    }
    res.status(202).json({ jobId: job.jobId, status: job.status });
  });

  router.get("/stamp/:id", (req, res) => {
    const id = req.params.id;
    const job = isUuid(id) ? stampJobs.get(id) : null;
    if (!job) {
      return sendError(res, 404, "job_not_found", "No stamp job with this ID. Jobs are kept in memory and are lost when the server restarts.");
    }
    res.json(job);
  });

  router.post("/verify", async (req, res) => {
    const body: unknown = req.body;
    if (!isObjectWithExactKeys(body, ["proof", "fileHash"])) {
      return sendError(res, 400, "invalid_request", 'Send a JSON body of the form { "proof": { ... }, "fileHash": "<64 lowercase hex>" }.');
    }
    if (!isSha256Hex(body.fileHash)) {
      return sendError(res, 400, "invalid_hash", "fileHash must be exactly 64 lowercase hex characters (a SHA-256 digest).");
    }

    const check = validateProof(body.proof);
    if (!check.ok) {
      return verifyReply(res, { status: "invalid_proof", message: "This is not a valid ProofStamp .zots proof.", errors: check.errors }, 400);
    }
    if (check.proof.hash !== body.fileHash) {
      return verifyReply(res, { status: "modified", message: "The file does not match the proof. It has changed since it was stamped, or it is a different file." });
    }
    if (check.state === "pending") {
      return verifyReply(res, { status: "pending", message: "This proof has no attestation yet, so there is nothing to check on-chain." });
    }
    if (!config.liveVerifyEnabled) {
      return verifyReply(res, {
        status: "verification_not_ready",
        message:
          "The file matches the proof's hash. On-chain checking is switched off on this server until its zots output parser has been confirmed against real CLI output.",
      });
    }
    if (!stampReady()) return sendError(res, 503, "not_configured", NOT_CONFIGURED);

    let outcome;
    try {
      outcome = await verifier(check.proof);
    } catch {
      outcome = "error" as const;
    }
    console.info(`[verify] ${outcome}`);

    const { network, txid, block_height, block_time } = check.attestation;
    switch (outcome) {
      case "valid":
        return verifyReply(res, {
          status: "valid",
          message: "zots found this hash in the transaction's memo on Zcash testnet.",
          recorded: { network, txid, block_height, block_time },
        });
      case "not_found":
        return verifyReply(res, { status: "not_found", message: "The transaction in this proof was not found on Zcash testnet." });
      case "cannot_verify":
        return verifyReply(res, {
          status: "cannot_verify",
          message: "This server's wallet cannot read the transaction. The proof was probably issued by a different ProofStamp server; verify it there.",
        });
      default:
        return verifyReply(res, { status: "error", message: "Verification did not give a clear result. The proof is not confirmed as valid." });
    }
  });

  return router;
}
