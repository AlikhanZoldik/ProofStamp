import { useEffect, useRef, useState } from "react";
import type { HealthResponse, StampJobResponse } from "../../../shared/src/api.js";
import type { ZotsProof } from "../../../shared/src/proof.js";
import { api, ApiRequestError } from "../lib/api";
import { downloadJson, formatElapsed, formatUnixUtc } from "../lib/format";
import { MAX_FILE_BYTES, formatBytes } from "../lib/hashFile";
import { Digest } from "./Digest";
import { FileField } from "./FileField";
import { useHashedFile } from "./useHashedFile";

const POLL_MS = 5_000;
/** Matches the server's stamp timeout, plus a margin. */
const GIVE_UP_MS = 17 * 60_000;

type Run =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "waiting"; jobId: string; startedAt: number; status: StampJobResponse["status"] }
  | { phase: "done"; proof: ZotsProof; fileName: string }
  | { phase: "failed"; message: string };

export function StampPanel({ health }: { health: HealthResponse | null }) {
  const [hashed, choose] = useHashedFile();
  const [run, setRun] = useState<Run>({ phase: "idle" });
  const [now, setNow] = useState(Date.now());
  const fileName = useRef("");

  const busy = run.phase === "starting" || run.phase === "waiting";
  const stampReady = health?.stampReady === true;

  // Poll the job while it runs; the clock ticks every second for the elapsed time.
  const jobId = run.phase === "waiting" ? run.jobId : null;
  const startedAt = run.phase === "waiting" ? run.startedAt : 0;
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = async () => {
      if (cancelled) return;
      if (Date.now() - startedAt > GIVE_UP_MS) {
        setRun({ phase: "failed", message: "Stamping is taking longer than expected. Check the server log for the job status before trying again." });
        return;
      }
      try {
        const job = await api.stampJob(jobId);
        if (cancelled) return;
        if (job.status === "succeeded" && job.proof) {
          setRun({ phase: "done", proof: job.proof, fileName: fileName.current });
          return;
        }
        if (job.status === "failed" || job.status === "incomplete") {
          const txid = job.status === "incomplete" && job.txid ? ` Transaction ID: ${job.txid}.` : "";
          setRun({ phase: "failed", message: (job.error ?? "Stamping failed.") + txid });
          return;
        }
        setRun((r) => (r.phase === "waiting" ? { ...r, status: job.status } : r));
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 404) {
          setRun({ phase: "failed", message: "The server no longer knows this job. It may have restarted; jobs are kept in memory only." });
          return;
        }
        // Network blips: keep polling.
      }
      timer = setTimeout(poll, POLL_MS);
    };
    let timer = setTimeout(poll, 1000);
    return () => {
      cancelled = true;
      clearInterval(tick);
      clearTimeout(timer);
    };
  }, [jobId, startedAt]);

  async function onChoose(file: File | null) {
    setRun({ phase: "idle" });
    await choose(file);
  }

  async function startStamp() {
    if (hashed.state !== "ready") return;
    fileName.current = hashed.file.name;
    setRun({ phase: "starting" });
    try {
      const job = await api.startStamp(hashed.digest);
      setNow(Date.now());
      setRun({ phase: "waiting", jobId: job.jobId, startedAt: Date.now(), status: job.status });
    } catch (error) {
      setRun({ phase: "failed", message: error instanceof Error ? error.message : "Stamping could not start." });
    }
  }

  const attestation = run.phase === "done" ? run.proof.attestations[0] : undefined;

  return (
    <div className="panel-body">
      <ol className="steps">
        <li className="step">
          <h3 className="step-title">Choose the document</h3>
          <FileField
            label="Document"
            hint={<>Any file up to {formatBytes(MAX_FILE_BYTES)}. It is fingerprinted here in your browser and never uploaded.</>}
            file={hashed.state === "empty" ? null : hashed.file}
            disabled={busy}
            onChoose={onChoose}
            status={
              hashed.state === "hashing" ? (
                <p className="note" role="status">Computing the SHA-256 fingerprint…</p>
              ) : hashed.state === "error" ? (
                <p className="note note-error" role="alert">{hashed.message}</p>
              ) : null
            }
          />
        </li>

        <li className="step">
          <h3 className="step-title">Stamp the fingerprint on Zcash testnet</h3>
          {hashed.state === "ready" && <Digest label="SHA-256 fingerprint (the only thing sent to the server)" value={hashed.digest} />}
          {health && !stampReady && (
            <p className="note note-warn">
              Stamping is not set up on this server yet: it needs the zots binary and a testnet wallet. You can still fingerprint files and check proofs.
            </p>
          )}
          <button
            type="button"
            className="button button-primary"
            disabled={hashed.state !== "ready" || busy || !stampReady}
            onClick={startStamp}
          >
            {busy ? "Stamping…" : "Stamp on testnet"}
          </button>
          <div aria-live="polite">
            {run.phase === "starting" && <p className="note">Sending the fingerprint…</p>}
            {run.phase === "waiting" && (
              <div className="progress">
                <progress className="progress-bar" aria-label="Stamping in progress" />
                <p className="note">
                  {run.status === "pending" ? "Queued behind another stamp." : "Sending a shielded transaction and waiting for the next block."}{" "}
                  This usually takes about five minutes. Elapsed <span className="tabular">{formatElapsed(now - run.startedAt)}</span>.
                </p>
                <p className="note note-quiet">You can keep this tab open; the receipt appears here when the stamp is confirmed.</p>
              </div>
            )}
            {run.phase === "failed" && <p className="note note-error" role="alert">{run.message}</p>}
          </div>
        </li>

        <li className="step">
          <h3 className="step-title">Keep the receipt</h3>
          {run.phase === "done" && attestation ? (
            <div className="slip slip-stamped">
              <div className="seal" aria-hidden="true">
                <span className="seal-text">Stamped</span>
                <span className="seal-sub">testnet</span>
              </div>
              <p className="slip-title">Receipt for {run.fileName}</p>
              <dl className="facts">
                <dt>Block height</dt>
                <dd className="tabular">{attestation.block_height}</dd>
                <dt>Time</dt>
                <dd>{formatUnixUtc(attestation.block_time)}</dd>
                <dt>Transaction</dt>
                <dd className="mono-break">{attestation.txid}</dd>
              </dl>
              <p className="note note-quiet">
                Height and time are recorded in the proof by zots; the time is the server's clock when it saw a new block, not the block's own timestamp.
              </p>
              <button type="button" className="button" onClick={() => downloadJson(run.proof, `${run.fileName}.zots`)}>
                Download .zots receipt
              </button>
            </div>
          ) : (
            <p className="note note-quiet">After the stamp is confirmed you can download a .zots receipt. Keep it with the document: you need both to check it later.</p>
          )}
        </li>
      </ol>
    </div>
  );
}
