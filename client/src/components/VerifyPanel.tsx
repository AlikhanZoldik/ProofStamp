import { useState } from "react";
import type { HealthResponse, VerifyResponse } from "../../../shared/src/api.js";
import { MAX_PROOF_BYTES, parseProofText, type ProofCheck } from "../../../shared/src/proof.js";
import { api } from "../lib/api";
import { formatUnixUtc } from "../lib/format";
import { MAX_FILE_BYTES, formatBytes } from "../lib/hashFile";
import { Digest } from "./Digest";
import { FileField } from "./FileField";
import { useHashedFile } from "./useHashedFile";

type LoadedProof = { file: File; check: ProofCheck } | { file: File; readError: string } | null;

type Outcome =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "result"; response: VerifyResponse }
  | { kind: "failed"; message: string };

export function VerifyPanel({ health }: { health: HealthResponse | null }) {
  const [doc, chooseDoc] = useHashedFile();
  const [proof, setProof] = useState<LoadedProof>(null);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });

  async function onChooseDoc(file: File | null) {
    setOutcome({ kind: "idle" });
    await chooseDoc(file);
  }

  async function onChooseProof(file: File | null) {
    setOutcome({ kind: "idle" });
    if (!file) return setProof(null);
    if (file.size > MAX_PROOF_BYTES) {
      return setProof({ file, readError: `This file is ${formatBytes(file.size)}; a .zots proof is well under ${formatBytes(MAX_PROOF_BYTES)}.` });
    }
    try {
      setProof({ file, check: parseProofText(await file.text(), health?.network ?? "testnet") });
    } catch {
      setProof({ file, readError: "The proof file could not be read. Try choosing it again." });
    }
  }

  const proofCheck = proof && "check" in proof ? proof.check : null;
  const validProof = proofCheck?.ok ? proofCheck : null;
  const hashesMatch = doc.state === "ready" && validProof ? doc.digest === validProof.proof.hash : null;
  const canCheck = doc.state === "ready" && validProof !== null && outcome.kind !== "checking";

  async function check() {
    if (doc.state !== "ready" || !validProof) return;
    // The comparison happens here first: a mismatch never needs the server.
    if (doc.digest !== validProof.proof.hash) {
      setOutcome({
        kind: "result",
        response: { status: "modified", message: "The file does not match the proof. It has changed since it was stamped, or it is a different file." },
      });
      return;
    }
    setOutcome({ kind: "checking" });
    try {
      setOutcome({ kind: "result", response: await api.verify(validProof.proof, doc.digest) });
    } catch (error) {
      setOutcome({ kind: "failed", message: error instanceof Error ? error.message : "The check could not be completed." });
    }
  }

  return (
    <div className="panel-body">
      <div className="pair">
        <FileField
          label="Document"
          hint={<>The original file, up to {formatBytes(MAX_FILE_BYTES)}. It is fingerprinted in your browser and never uploaded.</>}
          file={doc.state === "empty" ? null : doc.file}
          onChoose={onChooseDoc}
          status={
            doc.state === "hashing" ? (
              <p className="note" role="status">Computing the SHA-256 fingerprint…</p>
            ) : doc.state === "error" ? (
              <p className="note note-error" role="alert">{doc.message}</p>
            ) : null
          }
        />
        <FileField
          label="Receipt (.zots)"
          hint="The .zots proof that was saved when the document was stamped."
          accept=".zots,application/json"
          file={proof?.file ?? null}
          onChoose={onChooseProof}
          status={
            proof && "readError" in proof ? (
              <p className="note note-error" role="alert">{proof.readError}</p>
            ) : proofCheck && !proofCheck.ok ? (
              <div className="note note-error" role="alert">
                <p>This is not a proof ProofStamp can check:</p>
                <ul className="error-list">
                  {proofCheck.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            ) : validProof?.state === "pending" ? (
              <p className="note note-warn">This receipt has no attestation, so it was never confirmed on-chain.</p>
            ) : null
          }
        />
      </div>

      {(doc.state === "ready" || validProof) && (
        <div className="compare">
          {doc.state === "ready" && <Digest label="Fingerprint of the document" value={doc.digest} />}
          {validProof && <Digest label="Fingerprint in the receipt" value={validProof.proof.hash} />}
          {hashesMatch !== null && (
            <p className={hashesMatch ? "note" : "note note-error"}>
              {hashesMatch ? "The fingerprints match." : "The fingerprints differ: this is not the stamped file."}
            </p>
          )}
        </div>
      )}

      {health && !health.liveVerifyEnabled && (
        <p className="note note-warn">
          On-chain checking is switched off on this server for now, so a check compares fingerprints only. It is turned on after the
          server's reading of zots output has been tested against a real run.
        </p>
      )}

      <button type="button" className="button button-primary" disabled={!canCheck} onClick={check}>
        {outcome.kind === "checking" ? "Checking…" : "Check proof"}
      </button>

      <div aria-live="polite">
        {outcome.kind === "failed" && <p className="note note-error" role="alert">{outcome.message}</p>}
        {outcome.kind === "result" && <VerifyResult response={outcome.response} />}
      </div>
    </div>
  );
}

const HEADINGS: Record<VerifyResponse["status"], string> = {
  valid: "Valid",
  modified: "Modified",
  pending: "Pending",
  verification_not_ready: "Fingerprint matches, on-chain check not available",
  not_found: "Not found",
  cannot_verify: "Cannot check on this server",
  invalid_proof: "Not a valid receipt",
  error: "No clear result",
};

function VerifyResult({ response }: { response: VerifyResponse }) {
  const tone =
    response.status === "valid" ? "slip-stamped" : response.status === "modified" || response.status === "invalid_proof" ? "slip-alert" : "";
  return (
    <section className={`slip ${tone}`} aria-labelledby="verify-result-heading">
      {response.status === "valid" && (
        <div className="seal" aria-hidden="true">
          <span className="seal-text">Valid</span>
          <span className="seal-sub">testnet</span>
        </div>
      )}
      <h3 className="slip-title" id="verify-result-heading">
        {HEADINGS[response.status]}
      </h3>
      <p>{response.message}</p>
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
            <dt>Block height</dt>
            <dd className="tabular">{response.recorded.block_height}</dd>
            <dt>Time</dt>
            <dd>{formatUnixUtc(response.recorded.block_time)}</dd>
            <dt>Transaction</dt>
            <dd className="mono-break">{response.recorded.txid}</dd>
          </dl>
          <p className="note note-quiet">Block height and time: recorded in proof (not verified by zots).</p>
        </>
      )}
    </section>
  );
}
