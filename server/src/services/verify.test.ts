import { describe, expect, it } from "vitest";
import { loadConfig } from "../config.js";
import { createVerifier } from "./verify.js";
import type { ZotsRunner } from "./zotsRunner.js";

const proof = {
  version: 1,
  hash: "a".repeat(64),
  hash_algorithm: "sha256",
  attestations: [{ network: "testnet", txid: "c".repeat(64), block_height: 3_000_000, block_time: 1_766_000_000, memo_offset: 0 }],
} as const;
// Synthetic, format-only key: not a real viewing key.
const KEY = "uviewtest1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(10);

function recordingRunner(calls: string[][]): ZotsRunner {
  return async (_bin, args) => {
    calls.push(args);
    return { exitCode: 0, stdout: "✓ VALID TIMESTAMP (verified on-chain)\n", stderr: "", timedOut: false, truncated: false, spawnFailed: false };
  };
}

describe("createVerifier", () => {
  const config = loadConfig({ ZOTS_BIN: process.platform === "win32" ? "C:\\tools\\zots.exe" : "/usr/local/bin/zots" });

  it("runs `zots verify <path>` with the wallet when no key is given", async () => {
    const calls: string[][] = [];
    expect(await createVerifier(config, recordingRunner(calls))(proof as never)).toBe("valid");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toHaveLength(2);
    expect(calls[0]![0]).toBe("verify");
  });

  it("appends `--ufvk <key>` as separate arguments when a key is given", async () => {
    const calls: string[][] = [];
    expect(await createVerifier(config, recordingRunner(calls))(proof as never, KEY)).toBe("valid");
    expect(calls[0]!.slice(2)).toEqual(["--ufvk", KEY]);
  });
});
