/** Compares the block a receipt records with the block its transaction is really in. */
export interface BlockFacts {
  block_height: number;
  /** Unix seconds. */
  block_time: number;
}

/**
 * How far a receipt's time may be from the block's. Receipts written by zots alone carry the
 * stamping server's clock, read minutes after the block, and a block's own timestamp may itself
 * be off by up to two hours, so a small difference is normal and not a sign of a false date.
 */
export const BLOCK_TIME_TOLERANCE_SECONDS = 2 * 60 * 60;

/** The height must be the same; the time must be close. The chain's values are the ones to show either way. */
export function recordAgreesWithChain(recorded: BlockFacts, chain: BlockFacts): boolean {
  return recorded.block_height === chain.block_height && Math.abs(recorded.block_time - chain.block_time) <= BLOCK_TIME_TOLERANCE_SECONDS;
}
