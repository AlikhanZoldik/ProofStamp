/**
 * Simulation mode (PROOFSTAMP_SIMULATE=true): an in-process stand-in for the
 * zots binary, for demos without a funded wallet.
 *
 * It never spawns anything and never touches a wallet or the network. It
 * implements the same ZotsRunner interface and prints the same line formats
 * zots 0.1.1 prints (as read from zots-cli output.rs, commands/stamp.rs and
 * commands/verify.rs), so stamping and checking go through the real stamper,
 * the real proof validation and the real output classifier.
 *
 * Simulated transaction IDs start with SIMULATED_TXID_PREFIX. The "chain" is a
 * Map in memory: it forgets everything on restart, after which earlier
 * simulated receipts come back as not found.
 */
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { SIMULATED_TXID_PREFIX, type ZcashNetwork } from "../../../shared/src/network.js";
import { simulatedViewingKey } from "../../../shared/src/viewingKey.js";
import type { BlockLookup } from "./blockLookup.js";
import type { ZotsRunResult, ZotsRunner } from "./zotsRunner.js";

/** Placeholder passed as the binary path in simulation mode. Never executed. */
export const SIMULATED_BIN = "simulated-zots";
export const SIMULATED_VERSION = "simulated";

export interface SimulatorOptions {
  network: ZcashNetwork;
  /** How long a simulated stamp "waits for a block". */
  stampDelayMs: number;
  verifyDelayMs?: number;
  now?: () => number;
}

interface ChainEntry {
  hash: string;
  height: number;
  time: number;
}

const done = (over: Partial<ZotsRunResult>): ZotsRunResult => ({
  exitCode: 0,
  stdout: "",
  stderr: "",
  timedOut: false,
  truncated: false,
  spawnFailed: false,
  ...over,
});

const lines = (...rows: string[]) => rows.join("\n") + "\n";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function argAfter(args: string[], flag: string): string | null {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1]! : null;
}

/** The fake binary, plus the fake chain's answer to "which block is this transaction in?". */
export type SimulatedZots = ZotsRunner & { lookupBlock: BlockLookup };

export function createSimulatedZots(options: SimulatorOptions): SimulatedZots {
  const now = options.now ?? Date.now;
  const chain = new Map<string, ChainEntry>();
  // A plausible-looking height; it is recorded in the proof only, like zots does.
  let height = options.network === "testnet" ? 3_700_000 : 3_200_000;

  async function stamp(args: string[], timeoutMs: number): Promise<ZotsRunResult> {
    const hash = argAfter(args, "--hash");
    const output = argAfter(args, "--output");
    if (!hash || !/^[0-9a-f]{64}$/.test(hash) || !output) return done({ exitCode: 2, stderr: "error: simulated zots got bad arguments\n" });

    const txid = SIMULATED_TXID_PREFIX + randomBytes(24).toString("hex");
    const broadcast = lines("", "Timestamping Hash", "─────────────────", `  Hash (sha256): ${hash}`, `  TXID: ${txid}`);
    if (options.stampDelayMs >= timeoutMs) {
      await sleep(timeoutMs);
      return done({ exitCode: null, stdout: broadcast, timedOut: true });
    }
    await sleep(options.stampDelayMs);

    height += 1;
    const time = Math.floor(now() / 1000);
    chain.set(txid, { hash, height, time });
    const proof = {
      version: 1,
      hash,
      hash_algorithm: "sha256",
      attestations: [{ network: options.network, txid, block_height: height, block_time: time, memo_offset: 0 }],
    };
    await writeFile(output, JSON.stringify(proof, null, 2), { encoding: "utf8", mode: 0o600 });
    return done({ stdout: broadcast + lines(`✓ Confirmed in block ${height}`, `✓ Proof saved: ${output}`) });
  }

  async function verify(args: string[]): Promise<ZotsRunResult> {
    const path = args[1];
    if (!path) return done({ exitCode: 2, stderr: "error: simulated zots got bad arguments\n" });
    await sleep(options.verifyDelayMs ?? 800);

    let proof: { hash?: unknown; attestations?: { txid?: unknown }[] };
    try {
      proof = JSON.parse(await readFile(path, "utf8"));
    } catch {
      return done({ exitCode: 1, stderr: "Error: simulated zots could not read the proof\n" });
    }
    const txid = typeof proof.attestations?.[0]?.txid === "string" ? proof.attestations[0].txid : "";
    const header = lines("", "Verifying Timestamp", "───────────────────", "  → Verifying against blockchain...");
    const entry = chain.get(txid);
    if (!entry) {
      // The shape zots prints when lightwalletd answers NotFound (see verifyOutput.ts).
      return done({
        exitCode: 1,
        stdout: header,
        stderr: lines(`Error: Failed to fetch transaction: Status { code: NotFound, message: "simulated chain has no such transaction" }`),
      });
    }
    const viewingKey = argAfter(args, "--ufvk");
    if (viewingKey !== null && viewingKey !== simulatedViewingKey(options.network)) {
      // Any key but the demo issuer's belongs to a different wallet, which cannot decrypt the memo.
      return done({
        stdout:
          header +
          lines(
            "  Key: issuer viewing key (no seed)",
            "",
            "✗ VERIFICATION FAILED",
            "  Reason: Could not decrypt transaction outputs. This may be a transaction from a different wallet.",
            `  TXID: ${txid}`,
          ),
      });
    }
    if (entry.hash !== proof.hash) {
      return done({ stdout: header + lines("", "✗ VERIFICATION FAILED", "  Reason: Transaction found but memo hash does not match", `  TXID: ${txid}`) });
    }
    return done({ stdout: header + lines("", "✓ VALID TIMESTAMP (verified on-chain)", `  Network: ${options.network}`, `  TXID: ${txid}`) });
  }

  const lookupBlock: BlockLookup = async (txid) => {
    const entry = chain.get(txid);
    return entry ? { state: "mined", height: entry.height, time: entry.time } : { state: "unknown" };
  };

  const run: ZotsRunner = async (_bin, args, runOptions) => {
    if (args[0] === "stamp") return stamp(args, runOptions.timeoutMs);
    if (args[0] === "verify") return verify(args);
    if (args[0] === "--version") return done({ stdout: `zots ${SIMULATED_VERSION}\n` });
    return done({ exitCode: 2, stderr: "error: simulated zots does not support this command\n" });
  };
  return Object.assign(run, { lookupBlock });
}
