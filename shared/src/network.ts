/** Zcash networks ProofStamp can run on, and transaction links for each. */
export type ZcashNetwork = "testnet" | "mainnet";

export function isZcashNetwork(value: unknown): value is ZcashNetwork {
  return value === "testnet" || value === "mainnet";
}

/**
 * Block explorer link for a transaction. Uses the same explorer zots uses by
 * default (zots-core proof.rs `default_explorer_url`), so links agree with
 * `zots info` and `zots verify`.
 */
export function explorerTxUrl(network: ZcashNetwork, txid: string): string {
  if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error("Transaction ID must be 64 lowercase hex characters.");
  return `https://blockexplorer.one/zcash/${network}/tx/${txid}`;
}

/**
 * Transaction IDs made up by simulation mode start with this marker, so a
 * simulated receipt is recognizable anywhere, including on a real server
 * (where it is simply not found on-chain).
 */
export const SIMULATED_TXID_PREFIX = "5151515151515151";

export function isSimulatedTxid(txid: string): boolean {
  return txid.startsWith(SIMULATED_TXID_PREFIX);
}
