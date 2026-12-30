/**
 * Runs `zots stamp` for one hash and returns the validated proof.
 *
 * Always passes --output with a server-generated path in a fresh temp dir (the
 * CLI writes the proof there, not to stdout), then reads and strictly validates
 * that file and deletes the temp dir. Never use --no-wait: its pending proof
 * cannot be completed later.
 *
 * zots prints `  TXID: <txid>` right after broadcasting and before it starts
 * waiting for a block (zots-cli commands/stamp.rs). If zots is then killed by
 * our timeout, gives up waiting, or writes no usable proof, that txid is the
 * one thing known for sure: the result is `incomplete` with the txid, so the
 * user can be told honestly that a transaction was probably sent but no
 * receipt exists. Only the validated 64-hex txid is taken from stdout; the rest
 * of the output is never returned or logged.
 *
 * zots writes the chain tip and this server's clock into the proof, not the
 * transaction's own block; receiptBlock.ts corrects both afterwards.
 */
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StampErrorCode } from "../../../shared/src/api.js";
import type { ZcashNetwork } from "../../../shared/src/network.js";
import { MAX_PROOF_BYTES, parseProofText, type ZotsProof } from "../../../shared/src/proof.js";
import type { AppConfig } from "../config.js";
import { cleanOutput } from "./verifyOutput.js";
import { describeFailure, type ZotsRunResult, type ZotsRunner } from "./zotsRunner.js";

export type StampResult =
  | { ok: true; proof: ZotsProof }
  | { ok: false; code: StampErrorCode; error: string; txid?: string };

export type Stamper = (hash: string) => Promise<StampResult>;

type ProofRead = { ok: true; proof: ZotsProof } | { ok: false; error: string };

/** Read the proof zots wrote and check it is a confirmed proof on `network` for `expectedHash`. */
export async function readStampProof(path: string, expectedHash: string, network: ZcashNetwork = "testnet"): Promise<ProofRead> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return { ok: false, error: "zots finished but did not write a proof file." };
  }
  if (size > MAX_PROOF_BYTES) return { ok: false, error: "zots wrote a proof file that is too large to be valid." };

  const check = parseProofText(await readFile(path, "utf8"), network);
  if (!check.ok) return { ok: false, error: "zots wrote a proof that failed validation." };
  if (check.state !== "confirmed") return { ok: false, error: "zots wrote a proof without an attestation." };
  if (check.proof.hash !== expectedHash) return { ok: false, error: "zots wrote a proof for a different hash." };
  return { ok: true, proof: check.proof };
}

const TXID_LINE = /^TXID:\s*([0-9a-fA-F]{64})$/;

/**
 * The transaction ID zots printed after broadcasting, or null. Requires exactly
 * one distinct TXID line in clean stdout; anything ambiguous gives null.
 */
export function extractBroadcastTxid(stdout: string): string | null {
  const text = cleanOutput(stdout);
  if (text === null) return null;
  const found = new Set<string>();
  for (const line of text.split("\n")) {
    const match = TXID_LINE.exec(line.trim());
    if (match) found.add(match[1]!.toLowerCase());
  }
  return found.size === 1 ? [...found][0]! : null;
}

/**
 * The two errors zots returns, before building any transaction, when the
 * wallet cannot pay for a stamp (zots-zcash wallet.rs `create_timestamp_tx`).
 * They propagate to `main`, so stderr carries `Error: <first line of the
 * message>` and the exit code is 1. Matched as exact lines; anything else stays
 * a generic failure.
 */
const WALLET_FUNDS_ERRORS: { line: string; code: StampErrorCode; error: string }[] = [
  {
    line: "Error: Your funds are in the transparent pool.",
    code: "funds_not_shielded",
    error:
      "No transaction was sent. The issuer wallet holds its ZEC in the transparent pool, and zots can stamp only from shielded funds " +
      "(Orchard, Sapling or Ironwood). The server operator needs to move the funds to a shielded pool: shield them with a wallet that " +
      "can (this zots version cannot), or send shielded ZEC to the wallet's unified address.",
  },
  {
    line: "Error: Insufficient funds. Run 'zots wallet address' and fund your wallet.",
    code: "insufficient_funds",
    error:
      "No transaction was sent. The issuer wallet has less than the 20000 zatoshis of shielded funds a stamp needs. " +
      "The server operator needs to send shielded ZEC to the wallet's unified address.",
  },
];

/** A wallet-funds error from zots stderr, or null. Requires exactly one `Error:` line, equal to a known one. */
export function walletFundsError(stderr: string): (typeof WALLET_FUNDS_ERRORS)[number] | null {
  const text = cleanOutput(stderr);
  if (text === null) return null;
  const errors = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("Error:"));
  if (errors.length !== 1) return null;
  return WALLET_FUNDS_ERRORS.find((known) => known.line === errors[0]) ?? null;
}

const INCOMPLETE_ADVICE =
  " A transaction was probably broadcast, but there is no receipt for it. Do not stamp the same file again straight away: look the transaction up first.";

function failedRun(result: ZotsRunResult): StampResult {
  const txid = extractBroadcastTxid(result.stdout);
  const code: StampErrorCode = result.timedOut ? "timeout" : "zots_failed";
  if (txid) {
    const what = result.timedOut
      ? "zots was stopped by the server's time limit while it waited for the transaction to be mined."
      : result.truncated
        ? "zots was stopped because it printed more output than the server allows, after it had sent the transaction."
        : "zots stopped with an error after it sent the transaction, before it wrote a confirmed receipt.";
    return { ok: false, code, txid, error: what + INCOMPLETE_ADVICE };
  }
  if (result.exitCode === 1 && !result.timedOut && !result.truncated && !result.spawnFailed) {
    const funds = walletFundsError(result.stderr);
    if (funds) return { ok: false, code: funds.code, error: funds.error };
  }
  const why = describeFailure(result);
  const hint = result.spawnFailed
    ? " Check the server's ZOTS_BIN setting."
    : result.timedOut
      ? " It had not reported a transaction yet, but if it was stopped just after sending one, the wallet may still show it. Check the wallet before stamping again."
      : " No transaction ID was reported. Check the wallet's recent transactions, balance, sync state and lightwalletd settings before stamping again.";
  return { ok: false, code, error: `Stamping failed: ${why}.${hint}` };
}

export function createStamper(config: AppConfig, run: ZotsRunner): Stamper {
  return async (hash) => {
    if (!config.zotsBin) return { ok: false, code: "server_error", error: "Stamping is not configured on this server." };
    const dir = await mkdtemp(join(tmpdir(), "proofstamp-stamp-"));
    try {
      const output = join(dir, "proof.zots");
      const result = await run(
        config.zotsBin,
        ["stamp", "--hash", hash, "--hash-algorithm", "sha256", "--output", output],
        { timeoutMs: config.stampTimeoutMs, maxOutputBytes: config.maxOutputBytes, network: config.network },
      );
      if (result.exitCode !== 0 || result.timedOut || result.truncated || result.spawnFailed) return failedRun(result);

      const read = await readStampProof(output, hash, config.network);
      if (read.ok) return read;
      const txid = extractBroadcastTxid(result.stdout);
      return txid
        ? { ok: false, code: "bad_proof", txid, error: `zots reported a transaction, but ${lowerFirst(read.error)}${INCOMPLETE_ADVICE}` }
        : { ok: false, code: "bad_proof", error: read.error };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
