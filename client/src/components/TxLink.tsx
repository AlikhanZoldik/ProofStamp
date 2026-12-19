import { explorerTxUrl, isSimulatedTxid, type ZcashNetwork } from "../../../shared/src/network.js";

/** The transaction ID, with a block explorer link unless the transaction is simulated. */
export function TxLink({ network, txid }: { network: ZcashNetwork; txid: string }) {
  if (isSimulatedTxid(txid)) {
    return (
      <>
        <span className="mono-break">{txid}</span>
        <span className="tx-note">Simulated transaction: it does not exist on any chain, so there is no explorer page.</span>
      </>
    );
  }
  return (
    <>
      <span className="mono-break">{txid}</span>
      <a className="tx-link" href={explorerTxUrl(network, txid)} target="_blank" rel="noopener noreferrer">
        View on the {network} block explorer
      </a>
    </>
  );
}
