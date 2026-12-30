import type { VerifyResponse } from "../../../shared/src/api.js";
import type { ZcashNetwork } from "../../../shared/src/network.js";
import { formatUnixUtc } from "../lib/format";
import { verdictFor, type Tone } from "../lib/verdicts";
import { TxLink } from "./TxLink";

function VerdictIcon({ tone }: { tone: Tone }) {
  const path =
    tone === "valid" ? (
      <path d="M7 12.5l3.5 3.5L17 9" />
    ) : tone === "modified" ? (
      <path d="M8 8l8 8M16 8l-8 8" />
    ) : tone === "missing" ? (
      <>
        <circle cx="11" cy="11" r="4" />
        <path d="M14 14l3 3" />
      </>
    ) : (
      <path d="M12 7.5v5.5M12 16.5v.01" />
    );
  return (
    <svg className="verdict-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="11" fill="currentColor" stroke="none" />
      <g fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        {path}
      </g>
    </svg>
  );
}

/** The large result of a check. Only `valid` ever shows the word Valid. */
export function Verdict({ response, network }: { response: VerifyResponse; network: ZcashNetwork }) {
  const simulated = response.simulated === true;
  const v = verdictFor(response.status, simulated, response.independent === true);
  return (
    <section className={`verdict verdict-${v.tone}${simulated ? " verdict-simulated" : ""}`} aria-labelledby="verdict-word">
      <h3 className="verdict-word" id="verdict-word">
        <VerdictIcon tone={v.tone} />
        {v.word}
      </h3>
      <p className="verdict-message">{response.message}</p>
      {simulated && (
        <p className="note note-quiet">
          Demo mode (simulated): this server runs a fake zots. No Zcash transaction was sent or checked.
        </p>
      )}
      {simulated && response.status === "not_found" && (
        <p className="note">
          This demo knows only the receipts it stamped itself, so a real testnet receipt (such as the one in the repository's{" "}
          <code>samples/</code>) reads <em>Not found</em> here. To check a real receipt on Zcash testnet, use zots with the issuer's
          viewing key:{" "}
          <a href="https://github.com/AlikhanZoldik/ProofStamp#check-it-yourself" target="_blank" rel="noreferrer">
            Check it yourself
          </a>
          .
        </p>
      )}
      <p className="verdict-next">{v.next}</p>
      {response.errors && (
        <ul className="error-list">
          {response.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {response.status === "valid" && response.recorded && (
        <>
          <dl className="facts">
            <dt>Network</dt>
            <dd>Zcash {response.recorded.network}</dd>
            <dt>Block height</dt>
            <dd className="tabular">{(response.chain ?? response.recorded).block_height}</dd>
            <dt>{response.chain ? "Block time" : "Time (not verified)"}</dt>
            <dd>{formatUnixUtc((response.chain ?? response.recorded).block_time)}</dd>
            <dt>Transaction</dt>
            <dd>
              <TxLink network={response.recorded.network ?? network} txid={response.recorded.txid} />
            </dd>
          </dl>
          {response.chain && !response.chain.receiptAgrees && (
            <p className="note note-warn">
              The receipt gives a different block or date: block {response.recorded.block_height},{" "}
              {formatUnixUtc(response.recorded.block_time)}. Do not rely on the receipt's date; the block shown above is the one that holds the
              transaction.
            </p>
          )}
          {response.chain ? (
            <p className="note note-quiet">
              {simulated
                ? "Block height and time come from the simulated chain, not from Zcash."
                : "Block height and time were read from the Zcash chain (through a lightwalletd server), not from the receipt. The file existed no later than this block."}
            </p>
          ) : (
            <p className="note note-warn">
              The block could not be looked up just now, so the height and time are only what the receipt says (recorded in proof, not verified).
              Check again later for the date.
            </p>
          )}
          {response.independent && (
            <p className="note note-quiet">Checked with the viewing key you gave, not with this server's wallet.</p>
          )}
          {response.batch && (
            <p className="note note-quiet">
              Stamped in a batch: the document's fingerprint leads through the receipt's Merkle path to the root that was stamped.
            </p>
          )}
        </>
      )}
    </section>
  );
}
