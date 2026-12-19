import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../config.js";
import { createStamper } from "./stamp.js";
import type { ZotsRunResult, ZotsRunner } from "./zotsRunner.js";

const HASH = "c".repeat(64);
const BIN = process.platform === "win32" ? "C:\\tools\\zots.exe" : "/usr/local/bin/zots";
const config = loadConfig({ ZOTS_BIN: BIN, ZOTS_SEED: "x" });

const okRun: ZotsRunResult = { exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false, spawnFailed: false };

const proofFor = (hash: string, attestations = 1) =>
  JSON.stringify({
    version: 1,
    hash,
    hash_algorithm: "sha256",
    attestations: Array.from({ length: attestations }, () => ({
      network: "testnet",
      txid: "d".repeat(64),
      block_height: 3_100_000,
      block_time: 1_766_100_000,
      memo_offset: 0,
    })),
  });

/** A fake runner that writes `content` to the --output path, like zots stamp would. */
function fakeStamp(content: string | null, result: Partial<ZotsRunResult> = {}) {
  const calls: { bin: string; args: string[] }[] = [];
  let outputPath = "";
  const run: ZotsRunner = async (bin, args) => {
    calls.push({ bin, args });
    outputPath = args[args.indexOf("--output") + 1] ?? "";
    if (content !== null) await writeFile(outputPath, content);
    return { ...okRun, ...result };
  };
  return { run, calls, outputPath: () => outputPath };
}

describe("createStamper", () => {
  it("passes a fixed argument array with a server-generated --output path", async () => {
    const fake = fakeStamp(proofFor(HASH));
    const result = await createStamper(config, fake.run)(HASH);
    expect(result.ok).toBe(true);
    expect(fake.calls).toHaveLength(1);
    const [call] = fake.calls;
    expect(call?.bin).toBe(BIN);
    expect(call?.args.slice(0, 5)).toEqual(["stamp", "--hash", HASH, "--hash-algorithm", "sha256"]);
    expect(call?.args[5]).toBe("--output");
    expect(call?.args).not.toContain("--no-wait");
  });

  it("deletes the temp directory afterwards", async () => {
    const fake = fakeStamp(proofFor(HASH));
    await createStamper(config, fake.run)(HASH);
    expect(existsSync(dirname(fake.outputPath()))).toBe(false);
  });

  it("deletes the temp directory when stamping fails", async () => {
    const fake = fakeStamp(null, { exitCode: 1 });
    const result = await createStamper(config, fake.run)(HASH);
    expect(result.ok).toBe(false);
    expect(existsSync(dirname(fake.outputPath()))).toBe(false);
  });

  it("rejects a proof for a different hash", async () => {
    const result = await createStamper(config, fakeStamp(proofFor("e".repeat(64))).run)(HASH);
    expect(result).toEqual({ ok: false, error: "zots wrote a proof for a different hash." });
  });

  it("rejects a pending proof (no attestation)", async () => {
    const result = await createStamper(config, fakeStamp(proofFor(HASH, 0)).run)(HASH);
    expect(result.ok).toBe(false);
  });

  it("rejects an invalid proof file", async () => {
    const result = await createStamper(config, fakeStamp("not json").run)(HASH);
    expect(result.ok).toBe(false);
  });

  it("fails when zots exits 0 but writes no proof", async () => {
    const result = await createStamper(config, fakeStamp(null).run)(HASH);
    expect(result).toEqual({ ok: false, error: "zots finished but did not write a proof file." });
  });

  it("reports a timeout without CLI output", async () => {
    const fake = fakeStamp(null, { exitCode: null, timedOut: true, stdout: "SECRET-ISH OUTPUT" });
    const result = await createStamper(config, fake.run)(HASH);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("timeout");
    expect(result.error).not.toContain("SECRET-ISH");
  });
});
