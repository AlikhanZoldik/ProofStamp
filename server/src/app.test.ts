import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { loadConfig, type AppConfig } from "./config.js";
import { SerialQueue } from "./jobs/serialQueue.js";
import { StampJobs } from "./jobs/stampJobs.js";
import type { StampResult, Stamper } from "./services/stamp.js";
import type { Verifier } from "./services/verify.js";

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
  binFound?: boolean;
}

async function start({ env = {}, stamper, verifier, binFound = true }: Setup = {}) {
  const config: AppConfig = loadConfig({ ZOTS_BIN: BIN, ZOTS_SEED: SEED_PLACEHOLDER, ...env });
  const stamp = stamper ?? (async (): Promise<StampResult> => ({ ok: true, proof: confirmedProof as never }));
  const verify = verifier ?? vi.fn<Verifier>(async () => "valid");
  const app = createApp({
    config,
    stampJobs: new StampJobs(stamp, new SerialQueue()),
    verifier: verify,
    binaryExists: () => binFound,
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
    const { base } = await start();
    const res = await fetch(`${base}/api/health`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({
      status: "ok",
      network: "testnet",
      zotsBinaryFound: true,
      seedConfigured: true,
      stampReady: true,
      liveVerifyEnabled: false,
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
    });
    expect(verify).toHaveBeenCalledOnce();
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
