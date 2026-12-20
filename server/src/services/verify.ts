/**
 * Runs `zots verify` on an already-validated proof (CLAUDE.md verify contract).
 *
 * Writes a freshly serialized copy of the validated fields (never the client's
 * raw bytes) to a server-generated temp path, runs zots without --file, and
 * classifies the output. Only the classification leaves this module.
 *
 * With a viewing key (already validated by viewingKeyProblem), zots runs as
 * `zots verify <path> --ufvk <key>` and decrypts with that key instead of the
 * server wallet's seed: an independent check that needs no seed.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { AppConfig } from "../config.js";
import { classifyVerifyOutput, type VerifyClassification } from "./verifyOutput.js";
import type { ZotsRunner } from "./zotsRunner.js";

export type Verifier = (proof: ZotsProof, viewingKey?: string) => Promise<VerifyClassification>;

export function createVerifier(config: AppConfig, run: ZotsRunner): Verifier {
  return async (proof, viewingKey) => {
    if (!config.zotsBin) return "error";
    const dir = await mkdtemp(join(tmpdir(), "proofstamp-verify-"));
    try {
      const path = join(dir, "proof.zots");
      await writeFile(path, JSON.stringify(proof, null, 2), { encoding: "utf8", mode: 0o600 });
      const args = viewingKey ? ["verify", path, "--ufvk", viewingKey] : ["verify", path];
      const result = await run(config.zotsBin, args, {
        timeoutMs: config.verifyTimeoutMs,
        maxOutputBytes: config.maxOutputBytes,
        network: config.network,
      });
      return classifyVerifyOutput(result);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
