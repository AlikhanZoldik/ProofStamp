import { describe, expect, it } from "vitest";
import { isSimulatedTxid } from "../../../shared/src/network.js";
import { loadConfig } from "../config.js";
import { createSimulatedZots, SIMULATED_BIN } from "./simulatedZots.js";
import { createStamper } from "./stamp.js";
import { createVerifier } from "./verify.js";
import { parseZotsVersion } from "./zotsVersion.js";

const HASH = "ab".repeat(32);
const OTHER = "cd".repeat(32);
const config = { ...loadConfig({ PROOFSTAMP_SIMULATE: "true" }), zotsBin: SIMULATED_BIN };

function setup(stampDelayMs = 5) {
  const run = createSimulatedZots({ network: "testnet", stampDelayMs, verifyDelayMs: 1 });
  return { run, stamp: createStamper(config, run), verify: createVerifier(config, run) };
}

describe("simulated zots through the real stamper, validator and classifier", () => {
  it("stamps a hash into a valid testnet proof with a recognizable simulated txid", async () => {
    const { stamp } = setup();
    const result = await stamp(HASH);
    if (!result.ok) throw new Error(result.error);
    const [att] = result.proof.attestations;
    expect(result.proof.hash).toBe(HASH);
    expect(att?.network).toBe("testnet");
    expect(isSimulatedTxid(att!.txid)).toBe(true);
  });

  it("verifies its own proof as valid", async () => {
    const { stamp, verify } = setup();
    const result = await stamp(HASH);
    if (!result.ok) throw new Error(result.error);
    expect(await verify(result.proof)).toBe("valid");
  });

  it("reports a txid it never issued as not_found (the NotFound error path)", async () => {
    const { verify } = setup();
    const proof = {
      version: 1 as const,
      hash: HASH,
      hash_algorithm: "sha256" as const,
      attestations: [{ network: "testnet" as const, txid: "e".repeat(64), block_height: 1, block_time: 0, memo_offset: 0 }],
    };
    expect(await verify(proof)).toBe("not_found");
  });

  it("reports a proof whose hash was swapped as error (memo mismatch)", async () => {
    const { stamp, verify } = setup();
    const result = await stamp(HASH);
    if (!result.ok) throw new Error(result.error);
    expect(await verify({ ...result.proof, hash: OTHER })).toBe("error");
  });

  it("forgets everything when a new simulator starts", async () => {
    const first = setup();
    const result = await first.stamp(HASH);
    if (!result.ok) throw new Error(result.error);
    expect(await setup().verify(result.proof)).toBe("not_found");
  });

  it("produces an incomplete stamp with a txid when the timeout is shorter than the simulated wait", async () => {
    const run = createSimulatedZots({ network: "testnet", stampDelayMs: 50 });
    const result = await createStamper({ ...config, stampTimeoutMs: 10 }, run)(HASH);
    expect(result).toMatchObject({ ok: false, code: "timeout" });
    if (!result.ok) expect(isSimulatedTxid(result.txid ?? "")).toBe(true);
  });

  it("answers --version with a version the probe accepts", async () => {
    const { run } = setup();
    const out = await run(SIMULATED_BIN, ["--version"], { timeoutMs: 1000, maxOutputBytes: 1024 });
    expect(parseZotsVersion(out.stdout)).toBe("simulated");
  });
});
