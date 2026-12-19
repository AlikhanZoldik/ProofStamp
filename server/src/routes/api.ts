import { Router, type Request, type Response } from "express";
import type { ApiError, ApiErrorCode, HealthResponse, StampBlocker, VerifyResponse, WalletState } from "../../../shared/src/api.js";
import { isSha256Hex } from "../../../shared/src/hash.js";
import { isSimulatedTxid } from "../../../shared/src/network.js";
import { validateProof } from "../../../shared/src/proof.js";
import type { AppConfig } from "../config.js";
import type { StampJobs } from "../jobs/stampJobs.js";
import { logEvent } from "../log.js";
import { RateLimiter, rateLimitKey } from "../services/rateLimiter.js";
import type { Verifier } from "../services/verify.js";
import { isObjectWithExactKeys, isUuid } from "../validation/body.js";

export interface ApiDeps {
  config: AppConfig;
  stampJobs: StampJobs;
  verifier: Verifier;
  binaryExists: (path: string | null) => boolean;
  /** Last known `zots --version` (or "simulated"); null when unknown. */
  zotsVersion?: () => string | null;
  /** Last wallet check (see WalletProbe). Consulted only when zots is configured and not simulated. */
  wallet: () => WalletState;
}

function sendError(res: Response, status: number, error: ApiErrorCode, message: string, extra: Partial<ApiError> = {}) {
  const body: ApiError = { error, message, ...extra };
  res.status(status).json(body);
}

/** Rate-limit key for the client IP as Express sees it (honours `trust proxy`). Never logged. */
function clientKey(req: Request): string {
  return rateLimitKey(req.ip ?? req.socket.remoteAddress ?? "unknown");
}

/** Applies a per-IP limit. Returns false after sending 429. */
function withinLimit(limiter: RateLimiter, req: Request, res: Response, route: string): boolean {
  const decision = limiter.hit(clientKey(req));
  if (decision.allowed) return true;
  res.setHeader("Retry-After", String(decision.retryAfterSeconds));
  logEvent("api", "rate_limited", { route });
  sendError(res, 429, "rate_limited", `Too many requests from your address. Try again in ${formatWait(decision.retryAfterSeconds)}.`, {
    retryAfterSeconds: decision.retryAfterSeconds,
  });
  return false;
}

function formatWait(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

function verifyReply(res: Response, body: VerifyResponse, httpStatus = 200) {
  res.status(httpStatus).json(body);
}

const NOT_CONFIGURED =
  "This server is missing zots configuration (ZOTS_BIN pointing to the zots binary, and ZOTS_SEED). See .env.example.";

function walletBlocker(state: WalletState, network: string): StampBlocker | null {
  switch (state) {
    case "ready":
    case "simulated":
      return null;
    case "checking":
      return {
        code: "wallet_checking",
        message: "Checking the issuer wallet: zots is syncing it with the network. Stamping opens when the check finishes, usually within a few minutes of the server starting.",
      };
    case "low_balance":
      return {
        code: "wallet_low_balance",
        message: `The issuer wallet has less than 0.0002 ZEC, the minimum zots needs for one stamp. The operator has to fund it with shielded ${network} ZEC.`,
      };
    case "unavailable":
      return {
        code: "wallet_unavailable",
        message: "The issuer wallet could not be synced (lightwalletd unreachable or zots failed). Stamping stays off until a check succeeds; it is retried every minute.",
      };
    case "not_configured":
      return { code: "not_configured", message: NOT_CONFIGURED };
  }
}

export function createApiRouter(deps: ApiDeps): Router {
  const { config, stampJobs, verifier } = deps;
  const router = Router();
  const stampLimiter = new RateLimiter(config.stampRateLimit);
  const verifyLimiter = new RateLimiter(config.verifyRateLimit);

  const configured = () => config.simulate || (deps.binaryExists(config.zotsBin) && config.seedConfigured);
  const walletState = (): WalletState => (config.simulate ? "simulated" : configured() ? deps.wallet() : "not_configured");
  const stampBlocker = () => walletBlocker(walletState(), config.network);
  // Simulated output is produced by our own fake zots, so the real-output gate does not apply.
  const onChainCheckEnabled = () => config.simulate || config.liveVerifyEnabled;
  const mark = config.simulate ? ({ simulated: true } as const) : {};
  const reply = (res: Response, body: VerifyResponse, httpStatus = 200) => verifyReply(res, { ...body, ...mark }, httpStatus);
  const where = `Zcash ${config.network}${config.simulate ? " (simulated)" : ""}`;

  router.get("/health", (_req, res) => {
    const zotsBinaryFound = deps.binaryExists(config.zotsBin);
    const wallet = walletState();
    const blocker = walletBlocker(wallet, config.network);
    const body: HealthResponse = {
      status: "ok",
      network: config.network,
      simulated: config.simulate,
      zotsVersion: deps.zotsVersion?.() ?? null,
      zotsBinaryFound,
      seedConfigured: config.seedConfigured,
      stampReady: blocker === null,
      wallet,
      stampBlocker: blocker,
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
    const blocker = stampBlocker();
    if (blocker) return sendError(res, 503, blocker.code === "not_configured" ? "not_configured" : "wallet_not_ready", blocker.message);
    // Duplicate and busy answers spend nothing, so they are checked before the per-IP limit.
    // The duplicate answer returns the existing job ID to anyone who knows the hash. Hashes are
    // not secret, so a job ID is no secret either: it only lets someone follow that stamp's status.
    const created = stampJobs.precheck(body.hash) ?? (withinLimit(stampLimiter, req, res, "stamp") ? stampJobs.create(body.hash) : null);
    if (!created) return;
    if (created.kind === "duplicate") {
      return sendError(res, 409, "already_stamping", "This file is already being stamped. Follow the existing job instead of starting another.", {
        jobId: created.jobId,
      });
    }
    if (created.kind === "busy") {
      return sendError(res, 503, "busy", "Several stamps are already in progress on this server. Wait a few minutes and try again.");
    }
    logEvent("stamp", "queued", { job: created.job.jobId });
    res.status(202).json({ jobId: created.job.jobId, status: created.job.status, ...mark });
  });

  router.get("/stamp/:id", (req, res) => {
    const id = req.params.id;
    const job = isUuid(id) ? stampJobs.get(id) : null;
    if (!job) {
      return sendError(res, 404, "job_not_found", "No stamp job with this ID. Jobs are kept in memory and are lost when the server restarts.");
    }
    res.json({ ...job, ...mark });
  });

  router.post("/verify", async (req, res) => {
    const body: unknown = req.body;
    if (!isObjectWithExactKeys(body, ["proof", "fileHash"])) {
      return sendError(res, 400, "invalid_request", 'Send a JSON body of the form { "proof": { ... }, "fileHash": "<64 lowercase hex>" }.');
    }
    if (!isSha256Hex(body.fileHash)) {
      return sendError(res, 400, "invalid_hash", "fileHash must be exactly 64 lowercase hex characters (a SHA-256 digest).");
    }

    const check = validateProof(body.proof, config.network);
    if (!check.ok) {
      return reply(res, { status: "invalid_proof", message: "This is not a valid ProofStamp .zots proof.", errors: check.errors }, 400);
    }
    if (check.proof.hash !== body.fileHash) {
      return reply(res, { status: "modified", message: "The file does not match the proof. It has changed since it was stamped, or it is a different file." });
    }
    if (check.state === "pending") {
      return reply(res, { status: "pending", message: "This proof has no attestation yet, so there is nothing to check on-chain." });
    }
    if (!config.simulate && isSimulatedTxid(check.attestation.txid)) {
      // A receipt from a ProofStamp server in simulation mode: its transaction never existed.
      return reply(res, {
        status: "not_found",
        message: "This receipt was made by a ProofStamp server in simulation mode. Its transaction never existed on any chain.",
      });
    }
    if (!onChainCheckEnabled()) {
      return reply(res, {
        status: "verification_not_ready",
        message:
          "The file matches the proof's hash. On-chain checking is switched off on this server until its zots output parser has been confirmed against real CLI output.",
      });
    }
    // Checking spends nothing, so it needs a configured zots but not a funded or freshly synced wallet.
    if (!configured()) return sendError(res, 503, "not_configured", NOT_CONFIGURED);
    if (!withinLimit(verifyLimiter, req, res, "verify")) return;

    let outcome;
    try {
      outcome = await verifier(check.proof);
    } catch {
      outcome = "error" as const;
    }
    logEvent("verify", "finished", { outcome });

    const { network, txid, block_height, block_time } = check.attestation;
    switch (outcome) {
      case "valid":
        return reply(res, {
          status: "valid",
          message: config.simulate
            ? "SIMULATED: the fake zots found this hash in its pretend transaction. Nothing was checked on a real chain."
            : `zots found this hash in the transaction's memo on ${where}.`,
          recorded: { network, txid, block_height, block_time },
        });
      case "not_found":
        return reply(res, { status: "not_found", message: `The transaction in this proof was not found on ${where}.` });
      case "cannot_verify":
        return reply(res, {
          status: "cannot_verify",
          message: "This server's wallet cannot read the transaction. The proof was probably issued by a different ProofStamp server; verify it there.",
        });
      default:
        return reply(res, { status: "error", message: "Verification did not give a clear result. The proof is not confirmed as valid." });
    }
  });

  return router;
}
