import { useEffect, useRef, useState } from "react";
import type { HealthResponse, VerifyResponse } from "../../../shared/src/api.js";
import { MAX_PROOF_BYTES } from "../../../shared/src/proof.js";
import { parseReceiptText, type ReceiptCheck } from "../../../shared/src/receipt.js";
import { UFVK_PREFIX, viewingKeyProblem } from "../../../shared/src/viewingKey.js";
import { api } from "../lib/api";
import { receiptFromHash } from "../lib/verifyLink";
import { CheckLink } from "./CheckLink";
import { MAX_FILE_BYTES, formatBytes } from "../lib/hashFile";
import { DropZone } from "./DropZone";
import { Fingerprint } from "./Fingerprint";
import { useHashedFile } from "./useHashedFile";
import { Verdict } from "./Verdict";

type LoadedProof = { file: File; check: ReceiptCheck } | { file: File; readError: string } | null;

type Outcome =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "result"; response: VerifyResponse }
  | { kind: "failed"; message: string };

const MODIFIED: VerifyResponse = {
  status: "modified",
  message: "The document's fingerprint differs from the one in the receipt. The file has changed since it was stamped, or it is a different file.",
};

/**
 * The check page. With `independent`, the person checking also gives the issuer's viewing key, and the server
 * checks with that key instead of its own wallet: no seed involved, and it works on any ProofStamp server.
 */
export function VerifyPanel({
  health,
  linkHash = "",
  independent = false,
}: {
  health: HealthResponse | null;
  linkHash?: string;
  independent?: boolean;
}) {
  const [viewingKey, setViewingKey] = useState("");
  const [doc, chooseDoc] = useHashedFile();
  const [proof, setProof] = useState<LoadedProof>(null);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  // Choosing a new file makes any check in flight stale.
  const ticket = useRef(0);

  // A check link: fill in its receipt once the server's network is known (receipts are validated against it).
  const network = health?.network;
  const linkUsed = useRef(false);
  useEffect(() => {
    if (!network || linkUsed.current) return;
    const linked = receiptFromHash(linkHash, network);
    if (!linked.found) return;
    linkUsed.current = true;
    const file = new File([linked.text ?? ""], "Receipt from the check link", { type: "application/json" });
    setProof({ file, check: linked.check });
  }, [linkHash, network]);

  function reset() {
    ticket.current++;
    setOutcome({ kind: "idle" });
  }

  async function onChooseDoc(files: File[]) {
    reset();
    await chooseDoc(files[0] ?? null);
  }

  async function onChooseProof(files: File[]) {
    reset();
    const file = files[0];
    if (!file) return setProof(null);
    if (file.size > MAX_PROOF_BYTES) {
      return setProof({ file, readError: `This file is ${formatBytes(file.size)}; a receipt is well under ${formatBytes(MAX_PROOF_BYTES)}.` });
    }
    try {
      setProof({ file, check: parseReceiptText(await file.text(), health?.network ?? "testnet") });
    } catch {
      setProof({ file, readError: "The receipt could not be read. Try choosing it again." });
    }
  }

  const proofCheck = proof && "check" in proof ? proof.check : null;
  const validProof = proofCheck?.ok ? proofCheck : null;
  const key = viewingKey.trim();
  const keyProblem = independent && key !== "" ? viewingKeyProblem(key, health?.network ?? "testnet") : null;
  const keyReady = !independent || (key !== "" && keyProblem === null);
  const canCheck = doc.state === "ready" && validProof !== null && keyReady && outcome.kind !== "checking";
  const onChain = independent ? health?.independentCheckReady === true : health?.liveVerifyEnabled === true || health?.simulated === true;

  async function check() {
    if (doc.state !== "ready" || !validProof) return;
    const mine = ++ticket.current;
    // The comparison happens here first: a mismatch never needs the server.
    if (doc.digest !== validProof.fileHash) {
      const response: VerifyResponse = { ...MODIFIED, ...(validProof.kind === "batch" ? { batch: true } : {}) };
      return setOutcome({ kind: "result", response: health?.simulated ? { ...response, simulated: true } : response });
    }
    setOutcome({ kind: "checking" });
    try {
      const response = await api.verify(
        validProof.kind === "batch" ? validProof.receipt : validProof.proofCheck.proof,
        doc.digest,
        independent ? key : undefined,
      );
      if (mine === ticket.current) setOutcome({ kind: "result", response });
    } catch (error) {
      if (mine === ticket.current) setOutcome({ kind: "failed", message: error instanceof Error ? error.message : "The check could not be completed." });
    }
  }

  return (
    <div className="verify">
      <div className="pair">
        <DropZone
          label="Document"
          hint={<>The original file, up to {formatBytes(MAX_FILE_BYTES)}. It is fingerprinted in your browser and never uploaded.</>}
          files={doc.state === "empty" ? [] : [doc.file]}
          onChoose={onChooseDoc}
          status={
            doc.state === "hashing" ? (
              <p className="note" role="status">Computing the SHA-256 fingerprint…</p>
            ) : doc.state === "error" ? (
              <p className="note note-error" role="alert">{doc.message}</p>
            ) : null
          }
        />
        <DropZone
          label="Receipt"
          hint="The receipt saved when the document was stamped: a .zots file, or a .proofstamp.json file for a document stamped in a batch."
          accept=".zots,.json,application/json"
          files={proof ? [proof.file] : []}
          onChoose={onChooseProof}
          status={
            proof && "readError" in proof ? (
              <p className="note note-error" role="alert">{proof.readError}</p>
            ) : proofCheck && !proofCheck.ok ? (
              <div className="note note-error" role="alert">
                <p>This is not a receipt ProofStamp can check:</p>
                <ul className="error-list">
                  {proofCheck.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            ) : validProof?.kind === "batch" ? (
              <p className="note">Batch receipt: this document was stamped together with others in one transaction. It is checked on its own.</p>
            ) : validProof?.proofCheck.state === "pending" ? (
              <p className="note note-warn">This receipt has no attestation, so it was never confirmed on-chain.</p>
            ) : null
          }
        />
      </div>

      {(doc.state === "ready" || validProof) && (
        <div className="compare">
          {doc.state === "ready" && (
            <Fingerprint label="Document" value={doc.digest} compareTo={validProof ? validProof.fileHash : undefined} />
          )}
          {validProof && <Fingerprint label="Receipt" value={validProof.fileHash} compareTo={doc.state === "ready" ? doc.digest : undefined} />}
        </div>
      )}

      {independent && (
        <div className="keyfield">
          <div className="note note-warn" role="note" aria-labelledby="viewing-key-warning">
            <p id="viewing-key-warning">
              <strong>Before you paste a key</strong>
            </p>
            <ul className="error-list">
              <li>The key is sent to this server, which passes it to zots for this one check. It does not stay in your browser.</li>
              <li>
                A full viewing key lets anyone who holds it read that wallet's whole history: every memo, every amount and its balance. It
                cannot spend.
              </li>
              <li>Paste only a key whose owner deliberately published it, or allowed its use for checking.</li>
              <li>
                Never paste a seed phrase or a spending key. This field refuses anything that is not a viewing key before it sends anything, but
                do not rely on that.
              </li>
            </ul>
          </div>
          <label className="drop-label" htmlFor="issuer-viewing-key">
            Issuer's viewing key
          </label>
          <textarea
            id="issuer-viewing-key"
            className="keyfield-input"
            rows={3}
            spellCheck={false}
            autoComplete="off"
            placeholder={`${UFVK_PREFIX[health?.network ?? "testnet"]}…`}
            value={viewingKey}
            onChange={(e) => {
              reset();
              setViewingKey(e.currentTarget.value);
            }}
            aria-describedby="issuer-viewing-key-hint"
          />
          <p className="drop-hint" id="issuer-viewing-key-hint">
            The unified full viewing key the issuer published (it starts with <code>{UFVK_PREFIX[health?.network ?? "testnet"]}</code>). zots
            decrypts the memo with it instead of this server's wallet, so the check does not depend on the issuer's server. Take the key from a
            place you trust to belong to the issuer: a Valid result shows that the wallet of this key stamped the file. This server uses the key
            for this check only and does not store or log it.
          </p>
          {health?.simulatedViewingKey && (
            <button type="button" className="button button-small" onClick={() => { reset(); setViewingKey(health.simulatedViewingKey ?? ""); }}>
              Use the demo issuer's key (simulated)
            </button>
          )}
          {keyProblem && (
            <p className="note note-error" role="alert">
              {keyProblem}
            </p>
          )}
        </div>
      )}

      {health && !onChain && independent && (
        <p className="note note-warn">
          This server cannot check with a viewing key: it needs the zots binary and on-chain checking switched on. A check here compares
          fingerprints only.
        </p>
      )}

      {health && !onChain && !independent && (
        <p className="note note-warn">
          On-chain checking is switched off on this server for now, so a check compares fingerprints only. It is switched on once the server's
          reading of zots output has been tested against a real run.
        </p>
      )}

      <button type="button" className="button button-primary button-wide" disabled={!canCheck} onClick={check}>
        {outcome.kind === "checking" ? "Checking on-chain…" : "Check the receipt"}
      </button>

      <div aria-live="polite">
        {outcome.kind === "checking" && (
          <div className="progress">
            <progress className="progress-bar" aria-label="Checking the receipt" />
            <p className="note">The server is looking up the transaction and reading its memo. This can take a minute.</p>
          </div>
        )}
        {outcome.kind === "failed" && (
          <Verdict response={{ status: "error", message: outcome.message }} network={health?.network ?? "testnet"} />
        )}
        {outcome.kind === "result" && <Verdict response={outcome.response} network={health?.network ?? "testnet"} />}
        {!independent && outcome.kind === "result" && validProof && outcome.response.status === "valid" && (
          <CheckLink
            receipt={validProof.kind === "batch" ? validProof.receipt : validProof.proofCheck.proof}
            fileName={doc.state === "ready" ? doc.file.name : "this document"}
            title="Share this check"
          />
        )}
      </div>
    </div>
  );
}
