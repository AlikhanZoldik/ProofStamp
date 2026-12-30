import { Router, type Request, type Response } from "express";
import type { ApiError, ApiErrorCode, HealthResponse, StampBlocker, VerifyResponse, WalletState } from "../../../shared/src/api.js";
import { recordAgreesWithChain } from "../../../shared/src/blockCheck.js";
import { isSha256Hex } from "../../../shared/src/hash.js";
import { isSimulatedTxid } from "../../../shared/src/network.js";
import { batchProblem, buildMerkleTree } from "../../../shared/src/merkle.js";
import { batchPathLeadsToRoot, validateReceipt } from "../../../shared/src/receipt.js";
import { simulatedViewingKey, viewingKeyProblem } from "../../../shared/src/viewingKey.js";
import type { AppConfig } from "../config.js";
import type { StampBatch, StampJobs } from "../jobs/stampJobs.js";
import { logEvent } from "../log.js";
import type { BlockLookup } from "../services/blockLookup.js";
import { RateLimiter, rateLimitKey } from "../services/rateLimiter.js";
import type { Verifier } from "../services/verify.js";
import { isObjectWithExactKeys, isUuid } from "../validation/body.js";

export interface ApiDeps {
  config: AppConfig;
  stampJobs: StampJobs;
  verifier: Verifier;
  /** The block a transaction is in, from lightwalletd (or the simulator). Consulted only after zots says valid. */
  lookupBlock: BlockLookup;
  binaryExists: (path: string | null) => boolean;
  /** Last known `zots --version` (or "simulated"); null when unknown. */
  zotsVersion?: () => string | null;
  /** Last wallet check (see WalletProbe). Consulted only when zots is configured and not simulated. */
  wallet: () => WalletState;
  /** A stamp was queued and will spend funds (the wallet probe re-checks behind it). */
  onStampAccepted?: () => void;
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

/** The cap on stamps from all clients together. Returns false after sending 503. */
function withinDailyLimit(limiter: RateLimiter, res: Response): boolean {
  const decision = limiter.hit("all");
  if (decision.allowed) return true;
  res.setHeader("Retry-After", String(decision.retryAfterSeconds));
  logEvent("api", "daily_limit", { route: "stamp" });
  sendError(res, 503, "daily_limit", `This server has made its maximum number of stamps for today. Try again in ${formatWait(decision.retryAfterSeconds)}.`, {
    retryAfterSeconds: decision.retryAfterSeconds,
  });
  return false;
}

function formatWait(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 90 * 60) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.ceil(seconds / 3600)} hours`;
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
        message: "Checking the issuer wallet: zots is syncing it with the network. This runs when the server starts and after every stamp. Stamping opens again when the check finishes: a few minutes after start, or a few minutes after a stamp completes.",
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
  const dailyStampLimiter = new RateLimiter(config.stampDailyLimit);
  const verifyLimiter = new RateLimiter(config.verifyRateLimit);

  const configured = () => config.simulate || (deps.binaryExists(config.zotsBin) && config.seedConfigured);
  // A check with the issuer's viewing key decrypts with that key, so it needs zots but no seed.
  const configuredForViewingKey = () => config.simulate || deps.binaryExists(config.zotsBin);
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
      independentCheckReady: onChainCheckEnabled() && configuredForViewingKey(),
      ...(config.simulate ? { simulatedViewingKey: simulatedViewingKey(config.network) } : {}),
    };
    res.json(body);
  });

  /** Common tail of single and batch stamping: `hash` is what zots stamps. */
  function startStamp(req: Request, res: Response, hash: string, batch?: StampBatch) {
    // Duplicate and busy answers spend nothing, so they are checked before the per-IP limit.
    // The duplicate answer returns the existing job ID to anyone who knows the hash. Hashes are
    // not secret, so a job ID is no secret either: it only lets someone follow that stamp's status.
    const created =
      stampJobs.precheck(hash) ??
      (withinLimit(stampLimiter, req, res, "stamp") && withinDailyLimit(dailyStampLimiter, res) ? stampJobs.create(hash, batch) : null);
    if (!created) return;
    if (created.kind === "duplicate") {
      const what = batch ? "This batch is" : "This file is";
      return sendError(res, 409, "already_stamping", `${what} already being stamped. Follow the existing job instead of starting another.`, {
        jobId: created.jobId,
      });
    }
    if (created.kind === "busy") {
      return sendError(res, 503, "busy", "Several stamps are already in progress on this server. Wait a few minutes and try again.");
    }
    deps.onStampAccepted?.();
    logEvent("stamp", "queued", { job: created.job.jobId, files: batch ? batch.leaves.length : 1 });
    res.status(202).json({ jobId: created.job.jobId, status: created.job.status, ...(batch ? { batchSize: batch.leaves.length } : {}), ...mark });
  }

  function refuseIfBlocked(res: Response): boolean {
    const blocker = stampBlocker();
    if (!blocker) return false;
    sendError(res, 503, blocker.code === "not_configured" ? "not_configured" : "wallet_not_ready", blocker.message);
    return true;
  }

  router.post("/stamp", (req, res) => {
    const body: unknown = req.body;
    if (!isObjectWithExactKeys(body, ["hash"])) {
      return sendError(res, 400, "invalid_request", 'Send a JSON body of the form { "hash": "<64 lowercase hex>" }.');
    }
    if (!isSha256Hex(body.hash)) {
      return sendError(res, 400, "invalid_hash", "The hash must be exactly 64 lowercase hex characters (a SHA-256 digest).");
    }
    if (refuseIfBlocked(res)) return;
    startStamp(req, res, body.hash);
  });

  router.post("/stamp/batch", async (req, res) => {
    const body: unknown = req.body;
    if (!isObjectWithExactKeys(body, ["hashes"]) || !Array.isArray(body.hashes)) {
      return sendError(res, 400, "invalid_request", 'Send a JSON body of the form { "hashes": ["<64 lowercase hex>", ...] }.');
    }
    const problem = batchProblem(body.hashes);
    if (problem) return sendError(res, 400, "invalid_hash", problem);
    if (refuseIfBlocked(res)) return;
    const leaves = [...(body.hashes as string[])];
    const tree = await buildMerkleTree(leaves);
    startStamp(req, res, tree.root, { leaves, paths: tree.paths });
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
    const withKey = isObjectWithExactKeys(body, ["proof", "fileHash", "viewingKey"]);
    if (!withKey && !isObjectWithExactKeys(body, ["proof", "fileHash"])) {
      return sendError(
        res,
        400,
        "invalid_request",
        'Send a JSON body of the form { "proof": { ... }, "fileHash": "<64 lowercase hex>" }, optionally with "viewingKey": "<the issuer\'s unified full viewing key>".',
      );
    }
    if (!isSha256Hex(body.fileHash)) {
      return sendError(res, 400, "invalid_hash", "fileHash must be exactly 64 lowercase hex characters (a SHA-256 digest).");
    }
    // The key is validated before anything else uses it, and never logged or echoed back.
    let viewingKey: string | undefined;
    if (withKey) {
      const problem = viewingKeyProblem(body.viewingKey, config.network);
      if (problem) return sendError(res, 400, "invalid_viewing_key", problem);
      viewingKey = body.viewingKey as string;
    }

    const receipt = validateReceipt(body.proof, config.network);
    if (!receipt.ok) {
      return reply(res, { status: "invalid_proof", message: "This is not a valid ProofStamp receipt.", errors: receipt.errors }, 400);
    }
    const isBatch = receipt.kind === "batch";
    const batchMark = isBatch ? ({ batch: true } as const) : {};
    const keyMark = viewingKey ? ({ independent: true } as const) : {};
    const answer = (body: VerifyResponse, httpStatus = 200) => reply(res, { ...body, ...batchMark, ...keyMark }, httpStatus);
    if (isBatch && !(await batchPathLeadsToRoot(receipt.receipt))) {
      return answer(
        { status: "invalid_proof", message: "This batch receipt is damaged: its Merkle path does not lead to the stamped root.", errors: ["Merkle path does not match."] },
        400,
      );
    }
    if (receipt.fileHash !== body.fileHash) {
      return answer({
        status: "modified",
        message: "The file does not match the receipt. It has changed since it was stamped, or it is a different file.",
      });
    }
    // From here on, only the zots proof matters; for a batch it is the proof of the root.
    const check = receipt.proofCheck;
    if (check.state === "pending") {
      return answer({ status: "pending", message: "This proof has no attestation yet, so there is nothing to check on-chain." });
    }
    if (!config.simulate && isSimulatedTxid(check.attestation.txid)) {
      // A receipt from a ProofStamp server in simulation mode: its transaction never existed.
      return answer({
        status: "not_found",
        message: "This receipt was made by a ProofStamp server in simulation mode. Its transaction never existed on any chain.",
      });
    }
    if (!onChainCheckEnabled()) {
      return answer({
        status: "verification_not_ready",
        message:
          "The file matches the proof's hash. On-chain checking is switched off on this server until its zots output parser has been confirmed against real CLI output.",
      });
    }
    // Checking spends nothing, so it needs a configured zots but not a funded or freshly synced wallet.
    if (viewingKey ? !configuredForViewingKey() : !configured()) {
      return sendError(
        res,
        503,
        "not_configured",
        viewingKey ? "This server has no zots binary (ZOTS_BIN), which a check with a viewing key needs. No seed is needed." : NOT_CONFIGURED,
      );
    }
    if (!withinLimit(verifyLimiter, req, res, "verify")) return;

    let outcome;
    try {
      outcome = await verifier(check.proof, viewingKey);
    } catch {
      outcome = "error" as const;
    }

    const { network, txid, block_height, block_time } = check.attestation;
    // zots never checks the recorded height and time, so ask for the transaction's real block.
    const block = outcome === "valid" ? await deps.lookupBlock(txid).catch(() => ({ state: "unknown" }) as const) : null;
    logEvent("verify", "finished", { outcome, block: block?.state ?? null, mode: viewingKey ? "viewing_key" : "wallet" });

    if (block?.state === "not_mined") {
      return answer({
        status: "pending",
        message: `The transaction holds this hash, but it is not in a block of the main chain on ${where}, so the stamp has no date yet. If the document was stamped just now, check again in a few minutes.`,
      });
    }
    const onChain = block?.state === "mined" ? { block_height: block.height, block_time: block.time } : null;
    switch (outcome) {
      case "valid":
        return answer({
          status: "valid",
          message: config.simulate
            ? "SIMULATED: the fake zots found this hash in its pretend transaction. Nothing was checked on a real chain."
            : viewingKey
              ? `zots decrypted the transaction's memo on ${where} with the viewing key you gave and found this hash in it. This server's wallet was not used. It shows that the wallet this key belongs to stamped the file; check that the key really is the issuer's.`
              : `zots found this hash in the transaction's memo on ${where}.`,
          recorded: { network, txid, block_height, block_time },
          ...(onChain ? { chain: { ...onChain, receiptAgrees: recordAgreesWithChain({ block_height, block_time }, onChain) } } : {}),
        });
      case "not_found":
        return answer({ status: "not_found", message: `The transaction in this proof was not found on ${where}.` });
      case "cannot_verify":
        return answer({
          status: "cannot_verify",
          message: viewingKey
            ? "This viewing key cannot read the transaction. The receipt was stamped by a different wallet than the one this key belongs to, or the key is not the issuer's."
            : "This server's wallet cannot read the transaction. The proof was probably issued by a different ProofStamp server; verify it there, or check it with that issuer's viewing key.",
        });
      default:
        return answer({ status: "error", message: "Verification did not give a clear result. The proof is not confirmed as valid." });
    }
  });

  return router;
}
