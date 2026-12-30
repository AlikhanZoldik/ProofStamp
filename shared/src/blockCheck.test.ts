import { describe, expect, it } from "vitest";
import { BLOCK_TIME_TOLERANCE_SECONDS, recordAgreesWithChain } from "./blockCheck.js";

const chain = { block_height: 100, block_time: 1_797_684_000 };

describe("recordAgreesWithChain", () => {
  it("accepts the same block with a time inside the tolerance, before or after", () => {
    for (const d of [0, 600, -600, BLOCK_TIME_TOLERANCE_SECONDS, -BLOCK_TIME_TOLERANCE_SECONDS]) {
      expect(recordAgreesWithChain({ block_height: 100, block_time: chain.block_time + d }, chain), String(d)).toBe(true);
    }
  });
  it("refuses another height or a time further away", () => {
    expect(recordAgreesWithChain({ ...chain, block_height: 99 }, chain)).toBe(false);
    expect(recordAgreesWithChain({ ...chain, block_time: chain.block_time - BLOCK_TIME_TOLERANCE_SECONDS - 1 }, chain)).toBe(false);
    expect(recordAgreesWithChain({ ...chain, block_time: chain.block_time + BLOCK_TIME_TOLERANCE_SECONDS + 1 }, chain)).toBe(false);
  });
});
