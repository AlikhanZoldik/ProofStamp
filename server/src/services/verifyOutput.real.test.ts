/**
 * Parser test against REAL `zots verify` output (CLAUDE.md verify contract, step 7).
 *
 * The fixture was captured from Zcash testnet on 2026-12-19 with zots 0.2.0
 * (zopentimestamps nu8-upgrade branch) and sanitized; see its `_about` field.
 * The proof is the real receipt of that stamp.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateProof } from "../../../shared/src/proof.js";
import { classifyVerifyOutput, cleanOutput, SUCCESS_LINE } from "./verifyOutput.js";
import type { ZotsRunResult } from "./zotsRunner.js";

interface CapturedRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

const load = (name: string): unknown => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8"));

const fixture = load("realVerifyOutput.testnet.json") as { zotsVersion: string; cases: Record<string, CapturedRun> };
const realProof = load("realProof.testnet.json");

const REAL_TXID = "26b5dc2ec788d1c1173ea15107bb0ac9cf9f647814a8a8854dd6e76cabc23516";
const REAL_HASH = "b1d2d76476188726e4b7a0796a0902140e767b803123b0ad648b53a6ff990587";

function asRun(name: string): ZotsRunResult {
  const run = fixture.cases[name];
  if (!run) throw new Error(`missing real fixture case ${name}`);
  return { ...run, timedOut: false, truncated: false, spawnFailed: false };
}

describe("real testnet proof", () => {
  it("passes strict proof validation as a confirmed testnet receipt", () => {
    const check = validateProof(realProof);
    expect(check.ok).toBe(true);
    if (!check.ok || check.state !== "confirmed") throw new Error("expected a confirmed proof");
    expect(check.proof.hash).toBe(REAL_HASH);
    expect(check.attestation).toMatchObject({ network: "testnet", txid: REAL_TXID, block_height: 4762440, memo_offset: 0 });
  });
});

describe("classifyVerifyOutput (REAL zots output)", () => {
  it("was captured from zots 0.2.0, the NU8-compatible build", () => {
    expect(fixture.zotsVersion).toBe("0.2.0");
  });

  it("classifies the issuer's own verification of the real stamp as valid", () => {
    const run = asRun("valid");
    expect(run.exitCode).toBe(0);
    const text = cleanOutput(run.stdout);
    expect(text).not.toBeNull();
    // The OSC 8 explorer link is stripped and the success line is present exactly once.
    expect(text!.split("\n").filter((l) => l.trim() === SUCCESS_LINE)).toHaveLength(1);
    expect(text).toContain(`TXID: ${REAL_TXID}`);
    expect(classifyVerifyOutput(run)).toBe("valid");
  });

  it("classifies a hash that is not in the memo as error, never valid", () => {
    const run = asRun("memo_mismatch");
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain("Reason: Transaction found but memo hash does not match");
    expect(classifyVerifyOutput(run)).toBe("error");
  });

  it("classifies an unknown txid (exit 1, gRPC NotFound on stderr) as not_found", () => {
    const run = asRun("fetch_not_found");
    expect(run.exitCode).toBe(1);
    expect(classifyVerifyOutput(run)).toBe("not_found");
  });

  it("classifies the real proof checked by a different wallet as cannot_verify", () => {
    const run = asRun("other_wallet");
    expect(run.exitCode).toBe(0);
    expect(classifyVerifyOutput(run)).toBe("cannot_verify");
  });

  it("stays fail-closed if the real success output is altered", () => {
    const run = asRun("valid");
    expect(classifyVerifyOutput({ ...run, exitCode: 1 })).toBe("error");
    expect(classifyVerifyOutput({ ...run, stdout: run.stdout + "\n✗ VERIFICATION FAILED\n" })).toBe("error");
    expect(classifyVerifyOutput({ ...run, truncated: true })).toBe("error");
  });

  it("contains no wallet, home-directory or temp-path material", () => {
    const all = JSON.stringify(fixture);
    expect(all).not.toMatch(/utest1|ztestsapling1|\\Users\\|AppData/);
    expect(all).toContain("<proof-dir>");
  });
});
