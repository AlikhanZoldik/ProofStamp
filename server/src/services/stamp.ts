/**
 * Runs `zots stamp` for one hash and returns the validated proof.
 *
 * Always passes --output with a server-generated path in a fresh temp dir (the
 * CLI writes the proof there, not to stdout), then reads and strictly validates
 * that file and deletes the temp dir. Never use --no-wait: its pending proof
 * cannot be completed later.
 */
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_PROOF_BYTES, parseProofText, type ZotsProof } from "../../../shared/src/proof.js";
import type { AppConfig } from "../config.js";
import { describeFailure, type ZotsRunner } from "./zotsRunner.js";

export type StampResult = { ok: true; proof: ZotsProof } | { ok: false; error: string };

export type Stamper = (hash: string) => Promise<StampResult>;

/** Read the proof zots wrote and check it is a confirmed testnet proof for `expectedHash`. */
export async function readStampProof(path: string, expectedHash: string): Promise<StampResult> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return { ok: false, error: "zots finished but did not write a proof file." };
  }
  if (size > MAX_PROOF_BYTES) return { ok: false, error: "zots wrote a proof file that is too large to be valid." };

  const check = parseProofText(await readFile(path, "utf8"));
  if (!check.ok) return { ok: false, error: "zots wrote a proof that failed validation." };
  if (check.state !== "confirmed") return { ok: false, error: "zots wrote a proof without an attestation." };
  if (check.proof.hash !== expectedHash) return { ok: false, error: "zots wrote a proof for a different hash." };
  return { ok: true, proof: check.proof };
}

export function createStamper(config: AppConfig, run: ZotsRunner): Stamper {
  return async (hash) => {
    if (!config.zotsBin) return { ok: false, error: "Stamping is not configured on this server." };
    const dir = await mkdtemp(join(tmpdir(), "proofstamp-stamp-"));
    try {
      const output = join(dir, "proof.zots");
      const result = await run(
        config.zotsBin,
        ["stamp", "--hash", hash, "--hash-algorithm", "sha256", "--output", output],
        { timeoutMs: config.stampTimeoutMs, maxOutputBytes: config.maxOutputBytes },
      );
      if (result.exitCode !== 0 || result.timedOut || result.truncated || result.spawnFailed) {
        const why = describeFailure(result);
        const hint = result.timedOut
          ? " The transaction may already have been broadcast; check the wallet before stamping again."
          : " Check the server's wallet balance, sync state and lightwalletd settings.";
        return { ok: false, error: `Stamping failed: ${why}.${hint}` };
      }
      return await readStampProof(output, hash);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
