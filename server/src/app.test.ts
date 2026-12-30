import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WalletState } from "../../shared/src/api.js";
import { buildMerkleTree } from "../../shared/src/merkle.js";
import type { BatchReceipt } from "../../shared/src/receipt.js";
import { createApp } from "./app.js";
import { loadConfig, type AppConfig } from "./config.js";
import { SerialQueue } from "./jobs/serialQueue.js";
import { StampJobs } from "./jobs/stampJobs.js";
import type { BlockLookup } from "./services/blockLookup.js";
import type { ReceiptBlockSetter } from "./services/receiptBlock.js";
import type { StampResult, Stamper } from "./services/stamp.js";
import { createSimulatedZots, SIMULATED_BIN } from "./services/simulatedZots.js";
import { createStamper } from "./services/stamp.js";
import { createVerifier, type Verifier } from "./services/verify.js";
import { WalletProbe } from "./services/walletProbe.js";
import { simulatedViewingKey } from "../../shared/src/viewingKey.js";

const HASH = "a".repeat(64);
const OTHER = "b".repeat(64);
const BIN = process.platform === "win32" ? "C:\\tools\\zots.exe" : "/usr/local/bin/zots";
const SEED_PLACEHOLDER = "test placeholder seed words";

const attestation = { network: "testnet", txid: "c".repeat(64), block_height: 3_000_000, block_time: 1_766_000_000, memo_offset: 0 };
const confirmedProof = { version: 1, hash: HASH, hash_algorithm: "sha256", attestations: [attestation] };

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

interface Setup {
  env?: Record<string, string>;
  stamper?: Stamper;
  verifier?: Verifier;
  lookupBlock?: BlockLookup;
  setBlock?: ReceiptBlockSetter;
  binFound?: boolean;
  config?: AppConfig;
  zotsVersion?: () => string | null;
  wallet?: () => WalletState;
  onStampAccepted?: () => void;
  queue?: SerialQueue;
}

async function start({
  env = {},
  stamper,
  verifier,
  lookupBlock = async () => ({ state: "mined", height: attestation.block_height, time: attestation.block_time }),
  setBlock,
  binFound = true,
  config: given,
  zotsVersion,
  wallet = () => "ready",
  onStampAccepted,
  queue = new SerialQueue(),
}: Setup = {}) {
  const config: AppConfig = given ?? loadConfig({ ZOTS_BIN: BIN, ZOTS_SEED: SEED_PLACEHOLDER, ...env });
  const stamp = stamper ?? (async (): Promise<StampResult> => ({ ok: true, proof: confirmedProof as never }));
  const verify = verifier ?? vi.fn<Verifier>(async () => "valid");
  const app = createApp({
    config,
    stampJobs: new StampJobs(stamp, queue, undefined, setBlock),
    verifier: verify,
    lookupBlock,
    binaryExists: () => binFound,
    zotsVersion,
    wallet,
    onStampAccepted,
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { base, post, verify };
}

describe("GET /api/health", () => {
  it("returns readiness booleans and never the seed or binary path", async () => {
    const { base } = await start({ zotsVersion: () => "0.1.1" });
    const res = await fetch(`${base}/api/health`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({
      status: "ok",
      network: "testnet",
      simulated: false,
      zotsVersion: "0.1.1",
      zotsBinaryFound: true,
      seedConfigured: true,
      stampReady: true,
      wallet: "ready",
      stampBlocker: null,
      liveVerifyEnabled: false,
      independentCheckReady: false,
    });
    expect(text).not.toContain(SEED_PLACEHOLDER);
    expect(text).not.toContain("zots.exe");
    expect(text).not.toContain("/usr/local/bin");
  });

  it("sets security headers", async () => {
    const { base } = await start();
    const res = await fetch(`${base}/api/health`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("x-powered-by")).toBeNull();
  });
});

describe("POST /api/stamp", () => {
  it("returns 202 with a job ID, then the validated proof", async () => {
    const { base, post } = await start();
    const res = await post("/api/stamp", { hash: HASH });
    expect(res.status).toBe(202);
    const { jobId, status } = (await res.json()) as { jobId: string; status: string };
    expect(status).toBe("pending");
    expect(jobId).toMatch(/^[0-9a-f-]{36}$/);

    let job: { status: string; proof?: unknown } = { status: "pending" };
    for (let i = 0; i < 20 && job.status !== "succeeded"; i++) {
      job = (await (await fetch(`${base}/api/stamp/${jobId}`)).json()) as typeof job;
      if (job.status !== "succeeded") await new Promise((r) => setTimeout(r, 10));
    }
    expect(job).toEqual({ jobId, status: "succeeded", proof: confirmedProof });
  });

  it("checks receipts while a new stamp still waits for its block, then returns the corrected receipt", async () => {
    let mined!: () => void;
    const corrected = { ...confirmedProof, attestations: [{ ...attestation, block_height: 3_000_001 }] };
    const setBlock: ReceiptBlockSetter = () => new Promise((resolve) => (mined = () => resolve({ proof: corrected as never, blockVerified: true })));
    const queue = new SerialQueue();
    const { base, post } = await start({ queue, setBlock });
    const { jobId } = (await (await post("/api/stamp", { hash: HASH })).json()) as { jobId: string };
    await vi.waitFor(() => expect(mined).toBeDefined());
    expect(await queue.run(async () => "free")).toBe("free");
    expect(await (await fetch(`${base}/api/stamp/${jobId}`)).json()).toEqual({ jobId, status: "running" });
    mined();
    await vi.waitFor(async () =>
      expect(await (await fetch(`${base}/api/stamp/${jobId}`)).json()).toEqual({ jobId, status: "succeeded", proof: corrected, blockVerified: true }),
    );
  });

  it("does not expose a proof while the job is running", async () => {
    let release: (r: StampResult) => void = () => {};
    const stamper: Stamper = () => new Promise((resolve) => (release = resolve));
    const { base, post } = await start({ stamper });
    const { jobId } = (await (await post("/api/stamp", { hash: HASH })).json()) as { jobId: string };
    const job = await (await fetch(`${base}/api/stamp/${jobId}`)).json();
    expect(job).toEqual({ jobId, status: "running" });
    release({ ok: false, error: "x" });
  });

  it("reports a failed job with its safe error message", async () => {
    const stamper: Stamper = async () => ({ ok: false, code: "zots_failed", error: "Stamping failed: zots exited with code 1." });
    const { base, post } = await start({ stamper });
    const { jobId } = (await (await post("/api/stamp", { hash: HASH })).json()) as { jobId: string };
    await new Promise((r) => setTimeout(r, 20));
    expect(await (await fetch(`${base}/api/stamp/${jobId}`)).json()).toEqual({
      jobId,
      status: "failed",
      error: "Stamping failed: zots exited with code 1.",
      errorCode: "zots_failed",
    });
  });

  it("reports an incomplete job with the broadcast txid and no proof", async () => {
    const txid = "e".repeat(64);
    const stamper: Stamper = async () => ({ ok: false, code: "timeout", txid, error: "A transaction was probably broadcast." });
    const { base, post } = await start({ stamper });
    const { jobId } = (await (await post("/api/stamp", { hash: HASH })).json()) as { jobId: string };
    await new Promise((r) => setTimeout(r, 20));
    expect(await (await fetch(`${base}/api/stamp/${jobId}`)).json()).toEqual({
      jobId,
      status: "incomplete",
      error: "A transaction was probably broadcast.",
      errorCode: "timeout",
      txid,
    });
  });

  it("answers 409 with the existing job for a hash that is already being stamped", async () => {
    const stamper: Stamper = () => new Promise(() => {});
    const { post } = await start({ stamper });
    const first = (await (await post("/api/stamp", { hash: HASH })).json()) as { jobId: string };
    const res = await post("/api/stamp", { hash: HASH });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "already_stamping", jobId: first.jobId });
  });

  it("rate-limits stamp requests per client with 429 and Retry-After", async () => {
    const stamper: Stamper = async () => ({ ok: false, code: "zots_failed", error: "x" });
    const { post } = await start({ stamper, env: { PROOFSTAMP_STAMP_LIMIT_PER_HOUR: "2" } });
    expect((await post("/api/stamp", { hash: HASH })).status).toBe(202);
    expect((await post("/api/stamp", { hash: OTHER })).status).toBe(202);
    const res = await post("/api/stamp", { hash: "d".repeat(64) });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await res.json()).toMatchObject({ error: "rate_limited", retryAfterSeconds: expect.any(Number) });
  });

  it("caps stamps from all addresses together per day, so rotating IPs does not help", async () => {
    const stamper: Stamper = async () => ({ ok: false, code: "zots_failed", error: "x" });
    const { base } = await start({
      stamper,
      env: { PROOFSTAMP_STAMP_LIMIT_PER_HOUR: "1", PROOFSTAMP_STAMP_LIMIT_PER_DAY: "2", PROOFSTAMP_TRUST_PROXY: "true" },
    });
    const from = (ip: string, hash: string) =>
      fetch(`${base}/api/stamp`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ hash }) });
    expect((await from("198.51.100.1", HASH)).status).toBe(202);
    expect((await from("198.51.100.2", OTHER)).status).toBe(202);
    const res = await from("198.51.100.3", "d".repeat(64));
    expect(res.status).toBe(503);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(3600);
    const body = await res.json();
    expect(body).toMatchObject({ error: "daily_limit", retryAfterSeconds: expect.any(Number) });
    expect(body.message).toMatch(/hours/);
  });

  it("does not count duplicate requests against the limit", async () => {
    const stamper: Stamper = () => new Promise(() => {});
    const { post } = await start({ stamper, env: { PROOFSTAMP_STAMP_LIMIT_PER_HOUR: "2" } });
    expect((await post("/api/stamp", { hash: HASH })).status).toBe(202);
    for (let i = 0; i < 3; i++) expect((await post("/api/stamp", { hash: HASH })).status).toBe(409);
    expect((await post("/api/stamp", { hash: OTHER })).status).toBe(202);
  });

  it("does not count invalid stamp requests against the limit", async () => {
    const { post } = await start({ env: { PROOFSTAMP_STAMP_LIMIT_PER_HOUR: "1" } });
    for (let i = 0; i < 3; i++) expect((await post("/api/stamp", { hash: "nope" })).status).toBe(400);
    expect((await post("/api/stamp", { hash: HASH })).status).toBe(202);
  });

  it.each([
    ["uppercase hash", { hash: HASH.toUpperCase() }],
    ["40-character hash", { hash: "a".repeat(40) }],
    ["extra keys", { hash: HASH, output: "C:\\evil.zots" }],
    ["missing hash", {}],
    ["array body", [HASH]],
  ])("rejects %s with 400", async (_label, body) => {
    const { post } = await start();
    expect((await post("/api/stamp", body)).status).toBe(400);
  });

  it("rejects malformed JSON with 400", async () => {
    const { base } = await start();
    const res = await fetch(`${base}/api/stamp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    expect(res.status).toBe(400);
  });

  it("returns 503 without spawning when zots is not configured", async () => {
    const stamper = vi.fn<Stamper>();
    const { post } = await start({ stamper, binFound: false });
    const res = await post("/api/stamp", { hash: HASH });
    expect(res.status).toBe(503);
    expect(stamper).not.toHaveBeenCalled();
  });

  it.each([
    ["checking", "wallet_checking"],
    ["low_balance", "wallet_low_balance"],
    ["unavailable", "wallet_unavailable"],
  ] as const)("refuses to stamp while the wallet is %s, and health says why", async (state, code) => {
    const stamper = vi.fn<Stamper>();
    const { base, post } = await start({ stamper, wallet: () => state });
    const health = await (await fetch(`${base}/api/health`)).json();
    expect(health).toMatchObject({ stampReady: false, wallet: state, stampBlocker: { code } });
    expect(typeof health.stampBlocker.message).toBe("string");
    const res = await post("/api/stamp", { hash: HASH });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("wallet_not_ready");
    expect(stamper).not.toHaveBeenCalled();
  });

  it("re-checks the wallet behind each accepted stamp and refuses the next stamp until it finishes", async () => {
    // SYNTHETIC balance output, as in walletProbe.test.ts.
    const balanceLine = (zat: number) => `  Balance: ${(zat / 1e8).toFixed(8)} ZEC (${zat} zatoshis)\n`;
    let zatoshis = 30_000;
    const order: string[] = [];
    const queue = new SerialQueue();
    const probe = new WalletProbe({
      bin: BIN,
      network: "testnet",
      enqueue: (t) => queue.run(t),
      run: async () => (order.push("balance"), { exitCode: 0, stdout: balanceLine(zatoshis), stderr: "", timedOut: false, truncated: false, spawnFailed: false }),
    });
    await probe.refresh();
    let finishStamp!: () => void;
    const stamper = vi.fn<Stamper>(
      () =>
        new Promise<StampResult>((resolve) => {
          order.push("stamp");
          finishStamp = () => {
            zatoshis = 10_000; // the stamp spent the fee
            resolve({ ok: true, proof: confirmedProof as never });
          };
        }),
    );
    const { base, post } = await start({ stamper, queue, wallet: () => probe.current(), onStampAccepted: () => probe.invalidate() });
    const health = async () => (await fetch(`${base}/api/health`)).json();

    expect(await health()).toMatchObject({ stampReady: true, wallet: "ready" });
    expect((await post("/api/stamp", { hash: HASH })).status).toBe(202);
    // From acceptance on, the old "ready" no longer counts.
    expect(await health()).toMatchObject({ stampReady: false, wallet: "checking", stampBlocker: { code: "wallet_checking" } });
    const second = await post("/api/stamp", { hash: "b".repeat(64) });
    expect(second.status).toBe(503);
    expect((await second.json()).error).toBe("wallet_not_ready");

    await vi.waitFor(() => expect(stamper).toHaveBeenCalledTimes(1));
    finishStamp();
    await vi.waitFor(async () => expect(await health()).toMatchObject({ wallet: "low_balance", stampBlocker: { code: "wallet_low_balance" } }));
    // The re-check ran behind the stamp, so it saw the balance after the spend.
    expect(order).toEqual(["balance", "stamp", "balance"]);
  });

  it.each(["checking", "low_balance", "unavailable"] as const)("still checks receipts while the wallet is %s", async (state) => {
    const { post, verify } = await start({ env: { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" }, wallet: () => state });
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH });
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("valid");
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("does not consult the wallet when zots is not configured", async () => {
    const wallet = vi.fn<() => WalletState>(() => "ready");
    const { base, post } = await start({ binFound: false, wallet });
    const health = await (await fetch(`${base}/api/health`)).json();
    expect(health).toMatchObject({ stampReady: false, wallet: "not_configured", stampBlocker: { code: "not_configured" } });
    expect((await (await post("/api/stamp", { hash: HASH })).json()).error).toBe("not_configured");
    expect(wallet).not.toHaveBeenCalled();
  });

  it("limits the number of active stamp jobs across all clients", async () => {
    const stamper: Stamper = () => new Promise(() => {});
    const { post } = await start({ stamper });
    const statuses = [];
    for (const c of ["1", "2", "3", "4"]) statuses.push((await post("/api/stamp", { hash: c.repeat(64) })).status);
    expect(statuses).toEqual([202, 202, 202, 503]);
  });

  it("returns 404 for unknown or malformed job IDs", async () => {
    const { base } = await start();
    expect((await fetch(`${base}/api/stamp/00000000-0000-4000-8000-000000000000`)).status).toBe(404);
    expect((await fetch(`${base}/api/stamp/..%2F..%2Fetc`)).status).toBe(404);
  });
});

describe("POST /api/verify", () => {
  it("returns invalid_proof (400) for a malformed proof", async () => {
    const { post, verify } = await start();
    const res = await post("/api/verify", { proof: { ...confirmedProof, extra: true }, fileHash: HASH });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ status: "invalid_proof" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("rejects an invalid fileHash", async () => {
    const { post } = await start();
    expect((await post("/api/verify", { proof: confirmedProof, fileHash: "abc" })).status).toBe(400);
  });

  it("returns modified before invoking zots when hashes differ", async () => {
    const { post, verify } = await start({ env: { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" } });
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: OTHER });
    expect(await res.json()).toMatchObject({ status: "modified" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("returns pending for a proof with no attestations", async () => {
    const { post, verify } = await start({ env: { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" } });
    const res = await post("/api/verify", { proof: { ...confirmedProof, attestations: [] }, fileHash: HASH });
    expect(await res.json()).toMatchObject({ status: "pending" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("fails closed with verification_not_ready while the gate is off (default)", async () => {
    const { post, verify } = await start();
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "verification_not_ready" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("with the gate on, returns valid with values recorded in the proof", async () => {
    const { post, verify } = await start({ env: { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" } });
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH });
    expect(await res.json()).toEqual({
      status: "valid",
      message: expect.any(String),
      recorded: { network: "testnet", txid: attestation.txid, block_height: 3_000_000, block_time: 1_766_000_000 },
      chain: { block_height: 3_000_000, block_time: 1_766_000_000, receiptAgrees: true },
    });
    expect(verify).toHaveBeenCalledOnce();
  });

  describe("block height and time", () => {
    const LIVE = { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" };
    const check = async (lookupBlock: BlockLookup, proof: unknown = confirmedProof) => {
      const { post } = await start({ env: LIVE, lookupBlock });
      return (await post("/api/verify", { proof, fileHash: HASH })).json();
    };

    it("gives the chain's block and flags a receipt that was backdated", async () => {
      const lookup = vi.fn<BlockLookup>(async () => ({ state: "mined", height: 3_000_000, time: 1_766_000_000 }));
      const backdated = { ...confirmedProof, attestations: [{ ...attestation, block_height: 2_000_000, block_time: 1_600_000_000 }] };
      expect(await check(lookup, backdated)).toMatchObject({
        status: "valid",
        recorded: { block_height: 2_000_000, block_time: 1_600_000_000 },
        chain: { block_height: 3_000_000, block_time: 1_766_000_000, receiptAgrees: false },
      });
      expect(lookup).toHaveBeenCalledWith(attestation.txid);
    });

    it("does not call a stamp valid while its transaction is not in a block", async () => {
      const body = await check(async () => ({ state: "not_mined" }));
      expect(body.status).toBe("pending");
      expect(body.recorded).toBeUndefined();
      expect(body.chain).toBeUndefined();
    });

    it.each<[string, BlockLookup]>([
      ["gives no answer", async () => ({ state: "unknown" })],
      ["throws", async () => Promise.reject(new Error("host name"))],
    ])("sends no chain block when the lookup %s", async (_label, lookup) => {
      const body = await check(lookup);
      expect(body.status).toBe("valid");
      expect(body.chain).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain("host name");
    });

    it("does not look up a block unless zots says valid", async () => {
      const lookupBlock = vi.fn<BlockLookup>();
      const { post } = await start({ env: LIVE, lookupBlock, verifier: async () => "cannot_verify" });
      await post("/api/verify", { proof: confirmedProof, fileHash: HASH });
      expect(lookupBlock).not.toHaveBeenCalled();
    });
  });

  it.each(["not_found", "cannot_verify", "error"] as const)("with the gate on, passes through %s", async (outcome) => {
    const { post } = await start({ env: { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" }, verifier: async () => outcome });
    const body = await (await post("/api/verify", { proof: confirmedProof, fileHash: HASH })).json();
    expect(body.status).toBe(outcome);
    expect(body.recorded).toBeUndefined();
  });

  it("rate-limits verify requests that would reach zots", async () => {
    const { post, verify } = await start({ env: { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true", PROOFSTAMP_VERIFY_LIMIT_PER_HOUR: "1" } });
    expect((await post("/api/verify", { proof: confirmedProof, fileHash: HASH })).status).toBe(200);
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH });
    expect(res.status).toBe(429);
    expect(verify).toHaveBeenCalledOnce();
    // Comparing hashes alone never reaches zots and is not limited.
    expect(await (await post("/api/verify", { proof: confirmedProof, fileHash: OTHER })).json()).toMatchObject({ status: "modified" });
  });

  it("maps a throwing verifier to error", async () => {
    const verifier: Verifier = async () => {
      throw new Error("boom with raw output");
    };
    const { post } = await start({ env: { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" }, verifier });
    const text = await (await post("/api/verify", { proof: confirmedProof, fileHash: HASH })).text();
    expect(JSON.parse(text).status).toBe("error");
    expect(text).not.toContain("boom");
  });
});

describe("simulated receipts on a real server", () => {
  it.each([["gate on", { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" }], ["gate off", {}]])("answers not_found without running zots (%s)", async (_l, env) => {
    const { post, verify } = await start({ env });
    const proof = { ...confirmedProof, attestations: [{ ...attestation, txid: "5151515151515151" + "0".repeat(48) }] };
    const body = await (await post("/api/verify", { proof, fileHash: HASH })).json();
    expect(body).toMatchObject({ status: "not_found" });
    expect(body.message).toContain("simulation mode");
    expect(body.simulated).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
  });
});

// The real zots supports only testnet (see config.ts), so a mainnet server exists only in simulation mode.
describe("mainnet configuration (simulation mode only)", () => {
  const mainnetEnv = { ZOTS_NETWORK: "mainnet", PROOFSTAMP_ALLOW_MAINNET: "true", PROOFSTAMP_SIMULATE: "true" };

  it("reports mainnet in health", async () => {
    const { base } = await start({ env: mainnetEnv });
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({ network: "mainnet", simulated: true });
  });

  it("rejects a testnet receipt with invalid_proof before running zots", async () => {
    const { post, verify } = await start({ env: mainnetEnv });
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH });
    expect(res.status).toBe(400);
    expect(verify).not.toHaveBeenCalled();
  });

  it("checks a mainnet receipt", async () => {
    const { post, verify } = await start({ env: mainnetEnv });
    const proof = { ...confirmedProof, attestations: [{ ...attestation, network: "mainnet" }] };
    expect(await (await post("/api/verify", { proof, fileHash: HASH })).json()).toMatchObject({
      status: "valid",
      recorded: { network: "mainnet" },
    });
    expect(verify).toHaveBeenCalledOnce();
  });
});

describe("simulation mode, end to end through the fake zots", () => {
  async function startSimulated() {
    // No ZOTS_BIN, no seed: simulation needs neither and must not look for them.
    const base = loadConfig({ PROOFSTAMP_SIMULATE: "true" });
    const config = { ...base, zotsBin: SIMULATED_BIN };
    const run = createSimulatedZots({ network: "testnet", stampDelayMs: 5, verifyDelayMs: 1 });
    return start({ config: base, binFound: false, stamper: createStamper(config, run), verifier: createVerifier(config, run), lookupBlock: run.lookupBlock });
  }

  async function stampAndWait(base: string, post: (p: string, b: unknown) => Promise<Response>, hash: string) {
    const created = (await (await post("/api/stamp", { hash })).json()) as { jobId: string; simulated?: boolean };
    expect(created.simulated).toBe(true);
    let job: { status: string; proof?: { attestations: { txid: string }[] }; simulated?: boolean } = { status: "pending" };
    for (let i = 0; i < 50 && job.status !== "succeeded"; i++) {
      await new Promise((r) => setTimeout(r, 10));
      job = await (await fetch(`${base}/api/stamp/${created.jobId}`)).json();
    }
    return job;
  }

  it("marks health as simulated and ready without zots or a seed", async () => {
    const { base } = await startSimulated();
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({
      simulated: true,
      stampReady: true,
      wallet: "simulated",
      stampBlocker: null,
      zotsBinaryFound: false,
      seedConfigured: false,
    });
  });

  it("stamps, then verifies the receipt as valid, with every response marked simulated", async () => {
    const { base, post } = await startSimulated();
    const job = await stampAndWait(base, post, HASH);
    expect(job).toMatchObject({ status: "succeeded", simulated: true });
    expect(job.proof?.attestations[0]?.txid.startsWith("5151515151515151")).toBe(true);

    const res = await post("/api/verify", { proof: job.proof, fileHash: HASH });
    const body = await res.json();
    expect(body).toMatchObject({ status: "valid", simulated: true, chain: { receiptAgrees: true } });
    expect(body.message).toContain("SIMULATED");
  });

  it("says modified for a different file and not_found for a receipt it never issued", async () => {
    const { post } = await startSimulated();
    expect(await (await post("/api/verify", { proof: confirmedProof, fileHash: OTHER })).json()).toMatchObject({
      status: "modified",
      simulated: true,
    });
    expect(await (await post("/api/verify", { proof: confirmedProof, fileHash: HASH })).json()).toMatchObject({
      status: "not_found",
      simulated: true,
    });
  });
});

describe("batch stamping (Merkle tree, one transaction)", () => {
  const digest = (s: string) => createHash("sha256").update(s).digest("hex");
  const FILES = ["diploma-anna.pdf", "diploma-bek.pdf", "diploma-chen.pdf"].map(digest);

  function startSimulated() {
    const base = loadConfig({ PROOFSTAMP_SIMULATE: "true" });
    const config = { ...base, zotsBin: SIMULATED_BIN };
    const run = createSimulatedZots({ network: "testnet", stampDelayMs: 5, verifyDelayMs: 1 });
    const stamped: string[] = [];
    const stamper = createStamper(config, run);
    return start({
      config: base,
      binFound: false,
      stamper: (hash) => (stamped.push(hash), stamper(hash)),
      verifier: createVerifier(config, run),
      lookupBlock: run.lookupBlock,
    }).then((s) => ({ ...s, stamped }));
  }

  async function stampBatch(base: string, post: (p: string, b: unknown) => Promise<Response>, hashes: string[]) {
    const res = await post("/api/stamp/batch", { hashes });
    expect(res.status).toBe(202);
    const created = (await res.json()) as { jobId: string; batchSize: number };
    expect(created.batchSize).toBe(hashes.length);
    let job: { status: string; receipts?: BatchReceipt[]; proof?: { hash: string } } = { status: "pending" };
    for (let i = 0; i < 50 && job.status !== "succeeded"; i++) {
      await new Promise((r) => setTimeout(r, 10));
      job = await (await fetch(`${base}/api/stamp/${created.jobId}`)).json();
    }
    expect(job.status).toBe("succeeded");
    return job as { status: string; receipts: BatchReceipt[]; proof: { hash: string } };
  }

  it("stamps only the Merkle root and returns one receipt per file, in order", async () => {
    const { base, post, stamped } = await startSimulated();
    const job = await stampBatch(base, post, FILES);
    const tree = await buildMerkleTree(FILES);
    expect(stamped).toEqual([tree.root]);
    expect(job.proof.hash).toBe(tree.root);
    expect(job.receipts.map((r) => r.leaf_hash)).toEqual(FILES);
    for (const r of job.receipts) expect(r.zots.hash).toBe(tree.root);
  });

  it("checks every file separately against its own receipt", async () => {
    const { base, post } = await startSimulated();
    const job = await stampBatch(base, post, FILES);
    for (let i = 0; i < FILES.length; i++) {
      const body = await (await post("/api/verify", { proof: job.receipts[i], fileHash: FILES[i] })).json();
      expect(body).toMatchObject({ status: "valid", batch: true, simulated: true });
    }
  });

  it("says modified for an edited file in the batch, and for another batch file with this receipt", async () => {
    const { base, post } = await startSimulated();
    const job = await stampBatch(base, post, FILES);
    const edited = await (await post("/api/verify", { proof: job.receipts[1], fileHash: digest("diploma-bek.pdf, grade changed") })).json();
    expect(edited).toMatchObject({ status: "modified", batch: true });
    const swapped = await (await post("/api/verify", { proof: job.receipts[1], fileHash: FILES[2] })).json();
    expect(swapped.status).toBe("modified");
  });

  it("rejects a receipt whose leaf was swapped for the edited file's hash (path no longer leads to the root)", async () => {
    const { base, post } = await startSimulated();
    const job = await stampBatch(base, post, FILES);
    const forged = { ...job.receipts[1], leaf_hash: digest("diploma-bek.pdf, grade changed") };
    const res = await post("/api/verify", { proof: forged, fileHash: forged.leaf_hash });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ status: "invalid_proof", batch: true });
  });

  it("does not let the root proof stand in for a file", async () => {
    const { base, post } = await startSimulated();
    const job = await stampBatch(base, post, FILES);
    const body = await (await post("/api/verify", { proof: job.proof, fileHash: FILES[0] })).json();
    expect(body.status).toBe("modified");
  });

  it.each([
    ["one file", { hashes: [FILES[0]] }],
    ["a duplicate", { hashes: [FILES[0], FILES[0]] }],
    ["an uppercase hash", { hashes: [FILES[0]!.toUpperCase(), FILES[1]] }],
    ["65 files", { hashes: Array.from({ length: 65 }, (_, i) => digest(String(i))) }],
  ])("refuses a batch with %s, without stamping", async (_name, body) => {
    const { post, stamped } = await startSimulated();
    const res = await post("/api/stamp/batch", body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_hash");
    expect(stamped).toEqual([]);
  });

  it.each([{ hashes: "x" }, { hashes: FILES, names: ["a"] }, { hash: FILES[0] }])("refuses a malformed body %j", async (body) => {
    const { post } = await startSimulated();
    expect((await post("/api/stamp/batch", body)).status).toBe(400);
  });

  it("refuses a batch while the wallet is not ready", async () => {
    const stamper = vi.fn<Stamper>();
    const { post } = await start({ stamper, wallet: () => "low_balance" });
    const res = await post("/api/stamp/batch", { hashes: FILES });
    expect(res.status).toBe(503);
    expect(stamper).not.toHaveBeenCalled();
  });
});

describe("independent check with the issuer's viewing key", () => {
  // Synthetic, format-only key: not a real viewing key.
  const KEY = "uviewtest1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(10);
  const LIVE = { PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" };

  it("passes the key to the verifier and marks the answer independent, without echoing the key", async () => {
    const { post, verify } = await start({ env: LIVE });
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH, viewingKey: KEY });
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ status: "valid", independent: true });
    expect(verify).toHaveBeenCalledWith(confirmedProof, KEY);
    expect(text).not.toContain(KEY);
  });

  it("works on a server with zots but no seed", async () => {
    const config = loadConfig({ ZOTS_BIN: BIN, ...LIVE });
    expect(config.seedConfigured).toBe(false);
    const { base, post, verify } = await start({ config });
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({ seedConfigured: false, independentCheckReady: true });
    expect(await (await post("/api/verify", { proof: confirmedProof, fileHash: HASH, viewingKey: KEY })).json()).toMatchObject({
      status: "valid",
      independent: true,
    });
    // Without a key, the same server cannot check: it has no wallet.
    expect((await post("/api/verify", { proof: confirmedProof, fileHash: HASH })).status).toBe(503);
    expect(verify).toHaveBeenCalledOnce();
  });

  it("refuses without zots, even with a key", async () => {
    const { post, verify } = await start({ env: LIVE, binFound: false });
    expect((await post("/api/verify", { proof: confirmedProof, fileHash: HASH, viewingKey: KEY })).status).toBe(503);
    expect(verify).not.toHaveBeenCalled();
  });

  it.each([
    ["a mainnet key on a testnet server", "uview1" + "q".repeat(300)],
    ["an option-like value", "--help"],
    ["a non-string", 12],
    ["a key with a newline", KEY.slice(0, 40) + "\n" + KEY.slice(40)],
  ])("rejects %s with 400 invalid_viewing_key before running zots", async (_label, viewingKey) => {
    const { post, verify } = await start({ env: LIVE });
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH, viewingKey });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_viewing_key" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("rejects unknown body keys", async () => {
    const { post } = await start({ env: LIVE });
    const res = await post("/api/verify", { proof: confirmedProof, fileHash: HASH, viewingKey: KEY, extra: 1 });
    expect(res.status).toBe(400);
  });

  it("says the key does not match when zots cannot decrypt with it", async () => {
    const { post } = await start({ env: LIVE, verifier: async () => "cannot_verify" });
    const body = await (await post("/api/verify", { proof: confirmedProof, fileHash: HASH, viewingKey: KEY })).json();
    expect(body).toMatchObject({ status: "cannot_verify", independent: true });
    expect(body.message).toMatch(/viewing key/);
  });

  it("still compares fingerprints first: a changed file is modified without running zots", async () => {
    const { post, verify } = await start({ env: LIVE });
    expect(await (await post("/api/verify", { proof: confirmedProof, fileHash: OTHER, viewingKey: KEY })).json()).toMatchObject({
      status: "modified",
      independent: true,
    });
    expect(verify).not.toHaveBeenCalled();
  });

  it("in simulation mode, accepts only the demo issuer's key", async () => {
    const base = loadConfig({ PROOFSTAMP_SIMULATE: "true" });
    const config = { ...base, zotsBin: SIMULATED_BIN };
    const run = createSimulatedZots({ network: "testnet", stampDelayMs: 5, verifyDelayMs: 1 });
    const app = await start({ config: base, binFound: false, stamper: createStamper(config, run), verifier: createVerifier(config, run), lookupBlock: run.lookupBlock });
    const health = await (await fetch(`${app.base}/api/health`)).json();
    expect(health).toMatchObject({ independentCheckReady: true, simulatedViewingKey: simulatedViewingKey("testnet") });

    const created = (await (await app.post("/api/stamp", { hash: HASH })).json()) as { jobId: string };
    let job: { status: string; proof?: unknown } = { status: "pending" };
    for (let i = 0; i < 50 && job.status !== "succeeded"; i++) {
      await new Promise((r) => setTimeout(r, 10));
      job = await (await fetch(`${app.base}/api/stamp/${created.jobId}`)).json();
    }
    const demoKey = simulatedViewingKey("testnet");
    expect(await (await app.post("/api/verify", { proof: job.proof, fileHash: HASH, viewingKey: demoKey })).json()).toMatchObject({
      status: "valid",
      independent: true,
      simulated: true,
    });
    expect(await (await app.post("/api/verify", { proof: job.proof, fileHash: HASH, viewingKey: KEY })).json()).toMatchObject({
      status: "cannot_verify",
      independent: true,
      simulated: true,
    });
  });
});
