import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../config.js";
import { createStamper, extractBroadcastTxid, walletFundsError } from "./stamp.js";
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
    expect(result).toEqual({ ok: false, code: "bad_proof", error: "zots wrote a proof for a different hash." });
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
    expect(result).toEqual({ ok: false, code: "bad_proof", error: "zots finished but did not write a proof file." });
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

// SYNTHETIC stamp stdout, shaped after zots-cli commands/stamp.rs (`print_info("TXID", ...)`
// right after broadcasting, before the wait). Not captured from a real run.
const TXID = "f".repeat(64);
const STDOUT_AFTER_BROADCAST = [
  "",
  "Timestamping Hash",
  "─────────────────",
  `  Hash (sha256): ${HASH}`,
  "  → Syncing wallet...",
  `  TXID: \u001b[1m${TXID}\u001b[0m`,
  "  → Waiting for confirmation...",
  "",
].join("\r\n");

describe("extractBroadcastTxid (synthetic output)", () => {
  it("finds the TXID line, through colour codes and CRLF", () => {
    expect(extractBroadcastTxid(STDOUT_AFTER_BROADCAST)).toBe(TXID);
  });

  it("lowercases an uppercase txid", () => {
    expect(extractBroadcastTxid(`  TXID: ${"AB".repeat(32)}\n`)).toBe("ab".repeat(32));
  });

  it("returns null with no TXID line, a malformed one, or conflicting ones", () => {
    expect(extractBroadcastTxid("  → Syncing wallet...\n")).toBeNull();
    expect(extractBroadcastTxid(`  TXID: ${"f".repeat(63)}\n`)).toBeNull();
    expect(extractBroadcastTxid(`  TXID: ${"g".repeat(64)}\n`)).toBeNull();
    expect(extractBroadcastTxid(`  TXID: ${TXID} extra\n`)).toBeNull();
    expect(extractBroadcastTxid(`  TXID: ${TXID}\n  TXID: ${"e".repeat(64)}\n`)).toBeNull();
  });

  it("accepts the same txid printed twice", () => {
    expect(extractBroadcastTxid(`  TXID: ${TXID}\n  TXID: ${TXID}\n`)).toBe(TXID);
  });

  it("returns null when stray control characters remain", () => {
    expect(extractBroadcastTxid(`  TXID: ${TXID}\n\u0007`)).toBeNull();
  });
});

// SYNTHETIC stderr, shaped after zots-zcash wallet.rs `create_timestamp_tx` (the anyhow
// message) and anyhow's `Error: <message>` from `main`, with a tracing WARN line before it.
// Not captured from a real run: the test wallet holds no transparent funds.
const TRANSPARENT_STDERR = [
  "\u001b[33m WARN\u001b[0m zots_zcash::wallet: Insufficient shielded funds for timestamp transaction",
  "Error: Your funds are in the transparent pool.",
  "Shield them first using Zingo or zcashd, then try again.",
  "",
].join("\r\n");
const INSUFFICIENT_STDERR = "Error: Insufficient funds. Run 'zots wallet address' and fund your wallet.\n";
const BEFORE_BROADCAST = "\nTimestamping Hash\n  → Syncing wallet...\n";

describe("walletFundsError (synthetic output)", () => {
  it("recognizes the transparent-pool and insufficient-funds errors", () => {
    expect(walletFundsError(TRANSPARENT_STDERR)?.code).toBe("funds_not_shielded");
    expect(walletFundsError(INSUFFICIENT_STDERR)?.code).toBe("insufficient_funds");
  });

  it("returns null for other, altered, duplicated or unclean errors", () => {
    expect(walletFundsError("Error: Failed to fetch transaction: Status { code: Unavailable }\n")).toBeNull();
    expect(walletFundsError("Error: Your funds are in the transparent pool. Or not.\n")).toBeNull();
    expect(walletFundsError("Your funds are in the transparent pool.\n")).toBeNull();
    expect(walletFundsError(TRANSPARENT_STDERR + INSUFFICIENT_STDERR)).toBeNull();
    expect(walletFundsError(TRANSPARENT_STDERR + "\u0007")).toBeNull();
    expect(walletFundsError("")).toBeNull();
  });
});

describe("createStamper when the wallet cannot pay", () => {
  it("explains transparent funds, without CLI output and without a txid", async () => {
    const fake = fakeStamp(null, { exitCode: 1, stdout: BEFORE_BROADCAST, stderr: TRANSPARENT_STDERR });
    const result = await createStamper(config, fake.run)(HASH);
    expect(result).toMatchObject({ ok: false, code: "funds_not_shielded" });
    expect(result).not.toHaveProperty("txid");
    if (result.ok) return;
    expect(result.error).toContain("No transaction was sent");
    expect(result.error).toContain("shielded");
    expect(result.error).not.toContain("Zingo");
    expect(result.error).not.toContain("WARN");
  });

  it("explains insufficient funds", async () => {
    const fake = fakeStamp(null, { exitCode: 1, stdout: BEFORE_BROADCAST, stderr: INSUFFICIENT_STDERR });
    expect(await createStamper(config, fake.run)(HASH)).toMatchObject({ ok: false, code: "insufficient_funds" });
  });

  it("stays a generic failure for another exit code, a timeout or truncation", async () => {
    for (const over of [{ exitCode: 2 }, { exitCode: null, timedOut: true }, { exitCode: 1, truncated: true }]) {
      const fake = fakeStamp(null, { stdout: BEFORE_BROADCAST, stderr: TRANSPARENT_STDERR, ...over });
      const result = await createStamper(config, fake.run)(HASH);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(["zots_failed", "timeout"]).toContain(result.code);
    }
  });
});

describe("createStamper when zots stops after broadcasting", () => {
  it("keeps the txid when the server's timeout kills zots", async () => {
    const fake = fakeStamp(null, { exitCode: null, timedOut: true, stdout: STDOUT_AFTER_BROADCAST });
    const result = await createStamper(config, fake.run)(HASH);
    expect(result).toMatchObject({ ok: false, code: "timeout", txid: TXID });
    if (result.ok) return;
    expect(result.error).toContain("probably broadcast");
    expect(result.error).not.toContain("Waiting for confirmation");
    expect(existsSync(dirname(fake.outputPath()))).toBe(false);
  });

  it("keeps the txid when zots gives up waiting (exit 1)", async () => {
    const fake = fakeStamp(null, { exitCode: 1, stdout: STDOUT_AFTER_BROADCAST });
    expect(await createStamper(config, fake.run)(HASH)).toMatchObject({ ok: false, code: "zots_failed", txid: TXID });
  });

  it("keeps the txid when zots exits 0 but the proof is unusable", async () => {
    const fake = fakeStamp("not json", { stdout: STDOUT_AFTER_BROADCAST });
    expect(await createStamper(config, fake.run)(HASH)).toMatchObject({ ok: false, code: "bad_proof", txid: TXID });
  });

  it("has no txid when zots failed before broadcasting", async () => {
    const fake = fakeStamp(null, { exitCode: 1, stdout: "  → Syncing wallet...\n" });
    const result = await createStamper(config, fake.run)(HASH);
    expect(result).toMatchObject({ ok: false, code: "zots_failed" });
    expect(result).not.toHaveProperty("txid");
  });

  it("still keeps the txid when stderr also names a funds error", async () => {
    const fake = fakeStamp(null, { exitCode: 1, stdout: STDOUT_AFTER_BROADCAST, stderr: TRANSPARENT_STDERR });
    expect(await createStamper(config, fake.run)(HASH)).toMatchObject({ ok: false, code: "zots_failed", txid: TXID });
  });

  it("warns that a timeout before any TXID line may still have sent something", async () => {
    const fake = fakeStamp(null, { exitCode: null, timedOut: true, stdout: "  → Syncing wallet...\n" });
    const result = await createStamper(config, fake.run)(HASH);
    expect(result).toMatchObject({ ok: false, code: "timeout" });
    if (!result.ok) expect(result.error).toContain("Check the wallet");
  });
});
