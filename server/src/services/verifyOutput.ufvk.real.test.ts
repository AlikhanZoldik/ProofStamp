/**
 * Parser test against REAL `zots verify --ufvk` output: the independent check,
 * with the issuer's viewing key and no seed (CLAUDE.md verify contract, step 7).
 * See the fixture's `_about` field for how it was captured and sanitized.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyVerifyOutput, cleanOutput, SUCCESS_LINE } from "./verifyOutput.js";
import type { ZotsRunResult } from "./zotsRunner.js";

interface CapturedRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

const fixture = JSON.parse(
  readFileSync(new URL("./__fixtures__/realVerifyOutputUfvk.testnet.json", import.meta.url), "utf8"),
) as { zotsVersion: string; cases: Record<string, CapturedRun> };

const REAL_TXID = "26b5dc2ec788d1c1173ea15107bb0ac9cf9f647814a8a8854dd6e76cabc23516";

function asRun(name: string): ZotsRunResult {
  const run = fixture.cases[name];
  if (!run) throw new Error(`missing real fixture case ${name}`);
  return { ...run, timedOut: false, truncated: false, spawnFailed: false };
}

describe("classifyVerifyOutput (REAL zots verify --ufvk output, no seed)", () => {
  it("says the check used the viewing key, not a seed", () => {
    expect(fixture.cases.valid!.stdout).toContain("Key: issuer viewing key (no seed)");
  });

  it("classifies the issuer's viewing key on the real stamp as valid", () => {
    const run = asRun("valid");
    expect(run.exitCode).toBe(0);
    const text = cleanOutput(run.stdout);
    expect(text!.split("\n").filter((l) => l.trim() === SUCCESS_LINE)).toHaveLength(1);
    expect(text).toContain(`TXID: ${REAL_TXID}`);
    expect(classifyVerifyOutput(run)).toBe("valid");
  });

  it("classifies a hash that is not in the memo as error", () => {
    expect(classifyVerifyOutput(asRun("memo_mismatch"))).toBe("error");
  });

  it("classifies an unknown txid as not_found", () => {
    const run = asRun("fetch_not_found");
    expect(run.exitCode).toBe(1);
    expect(classifyVerifyOutput(run)).toBe("not_found");
  });

  it("classifies another wallet's viewing key as cannot_verify", () => {
    expect(classifyVerifyOutput(asRun("other_wallet"))).toBe("cannot_verify");
  });

  it("contains no key, address, home-directory or temp-path material", () => {
    const all = JSON.stringify(fixture);
    expect(all).not.toMatch(/uviewtest1|utest1|ztestsapling1|\\Users\\|AppData/);
    expect(all).toContain("<proof-dir>");
  });
});
