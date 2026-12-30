import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HealthResponse, StampErrorCode, StampJobResponse } from "../../../shared/src/api.js";
import { MAX_BATCH_FILES } from "../../../shared/src/merkle.js";
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { BatchReceipt } from "../../../shared/src/receipt.js";
import { api, ApiRequestError } from "../lib/api";
import { downloadJson, formatElapsed, formatUnixUtc, receiptFileName } from "../lib/format";
import { MAX_FILE_BYTES, formatBytes } from "../lib/hashFile";
import { CheckLink } from "./CheckLink";
import { DropZone } from "./DropZone";
import { Fingerprint } from "./Fingerprint";
import { TxLink } from "./TxLink";
import { useHashedFiles } from "./useHashedFiles";

const POLL_MS = 3_000;
/** Above the server's stamp timeout (15 minutes) plus its wait for the block (under 7 minutes at worst). */
const GIVE_UP_MS = 23 * 60_000;

/** One downloadable receipt: a plain zots proof, or a batch receipt. */
export interface IssuedReceipt {
  fileName: string;
  receipt: ZotsProof | BatchReceipt;
  batch: boolean;
}

type Run =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "waiting"; jobId: string; startedAt: number; status: StampJobResponse["status"]; resumed: boolean }
  | { phase: "done"; proof: ZotsProof; blockVerified: boolean; receipts: IssuedReceipt[] }
  | { phase: "incomplete"; txid: string; message: string }
  | { phase: "failed"; message: string; code?: StampErrorCode };

/** Failures where nothing was sent because the issuer wallet cannot pay; they get their own explanation. */
const WALLET_FUNDS_TITLES: Partial<Record<StampErrorCode, string>> = {
  funds_not_shielded: "The issuer wallet's funds are not shielded",
  insufficient_funds: "The issuer wallet does not have enough ZEC",
};

type StepState = "done" | "current" | "upcoming";

interface StampPanelProps {
  health: HealthResponse | null;
  /** Asks the server for its status again: a stamp changes the wallet's state. */
  onWalletChanged?: () => void;
}

export function StampPanel({ health, onWalletChanged }: StampPanelProps) {
  const [hashed, choose] = useHashedFiles();
  const [run, setRun] = useState<Run>({ phase: "idle" });
  const [now, setNow] = useState(Date.now());
  // Which batch file's check link is shown (single stamps show theirs directly).
  const [linkFor, setLinkFor] = useState(0);
  // File names in the order their digests were sent; they never leave the browser.
  const fileNames = useRef<string[]>([]);

  const busy = run.phase === "starting" || run.phase === "waiting";
  const stampReady = health?.stampReady === true;
  const simulated = health?.simulated === true;
  const network = health?.network ?? "testnet";
  const count = hashed.state === "ready" ? hashed.entries.length : 0;
  const isBatch = count > 1;

  // Once a stamp is accepted the server re-checks its wallet (and refuses new stamps until then),
  // and again when the stamp ends. Refresh the status at both points so the button follows.
  const phase = run.phase;
  useEffect(() => {
    if (phase !== "idle" && phase !== "starting") onWalletChanged?.();
  }, [phase, onWalletChanged]);

  const jobId = run.phase === "waiting" ? run.jobId : null;
  const startedAt = run.phase === "waiting" ? run.startedAt : 0;
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = async () => {
      if (cancelled) return;
      if (Date.now() - startedAt > GIVE_UP_MS) {
        setRun({
          phase: "failed",
          message: "This page stopped waiting after 23 minutes. The stamp may still finish or may have sent a transaction: check with the server operator before stamping again.",
        });
        return;
      }
      try {
        const job = await api.stampJob(jobId);
        if (cancelled) return;
        if (job.status === "succeeded" && job.proof) {
          const names = fileNames.current;
          const receipts: IssuedReceipt[] = job.receipts
            ? job.receipts.map((receipt, i) => ({ fileName: names[i] ?? `file-${i + 1}`, receipt, batch: true }))
            : [{ fileName: names[0] ?? "document", receipt: job.proof, batch: false }];
          setLinkFor(0);
          return setRun({ phase: "done", proof: job.proof, blockVerified: job.blockVerified === true, receipts });
        }
        if (job.status === "incomplete" && job.txid) {
          return setRun({ phase: "incomplete", txid: job.txid, message: job.error ?? "zots stopped after sending the transaction." });
        }
        if (job.status === "failed" || job.status === "incomplete") {
          return setRun({ phase: "failed", message: job.error ?? "Stamping failed.", ...(job.errorCode ? { code: job.errorCode } : {}) });
        }
        setRun((r) => (r.phase === "waiting" ? { ...r, status: job.status } : r));
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 404) {
          return setRun({ phase: "failed", message: "The server no longer knows this stamp. It probably restarted: stamp jobs are kept in memory only." });
        }
        // A network blip: keep polling.
      }
      timer = setTimeout(poll, POLL_MS);
    };
    let timer = setTimeout(poll, 800);
    return () => {
      cancelled = true;
      clearInterval(tick);
      clearTimeout(timer);
    };
  }, [jobId, startedAt]);

  async function onChoose(files: File[]) {
    setRun({ phase: "idle" });
    await choose(files);
  }

  async function startStamp() {
    if (hashed.state !== "ready") return;
    const entries = hashed.entries;
    fileNames.current = entries.map((e) => e.file.name);
    setRun({ phase: "starting" });
    const begin = (id: string, status: StampJobResponse["status"], resumed: boolean) => {
      setNow(Date.now());
      setRun({ phase: "waiting", jobId: id, startedAt: Date.now(), status, resumed });
    };
    try {
      const job = entries.length > 1 ? await api.startBatchStamp(entries.map((e) => e.digest)) : await api.startStamp(entries[0]!.digest);
      begin(job.jobId, job.status, false);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "already_stamping" && error.jobId) return begin(error.jobId, "running", true);
      setRun({ phase: "failed", message: error instanceof Error ? error.message : "Stamping could not start." });
    }
  }

  const step1: StepState = hashed.state === "ready" ? "done" : "current";
  const step2: StepState = run.phase === "done" ? "done" : hashed.state === "ready" ? "current" : "upcoming";
  const step3: StepState = run.phase === "done" ? "current" : "upcoming";
  const attestation = run.phase === "done" ? run.proof.attestations[0] : undefined;
  const chosen = hashed.state === "empty" ? [] : hashed.state === "ready" ? hashed.entries.map((e) => e.file) : hashed.files;

  return (
    <ol className="steps">
      <Step n={1} state={step1} title="Choose the document">
        <DropZone
          label="Document"
          hint={
            <>
              Any file up to {formatBytes(MAX_FILE_BYTES)}. Its fingerprint is computed here in your browser; the file is never uploaded. To stamp up to{" "}
              {MAX_BATCH_FILES} files in one transaction, choose them together.
            </>
          }
          files={chosen}
          multiple
          disabled={busy}
          onChoose={onChoose}
          status={
            hashed.state === "hashing" ? (
              <p className="note" role="status">
                Computing SHA-256 fingerprints… {hashed.files.length > 1 ? `${hashed.done} of ${hashed.files.length}` : ""}
              </p>
            ) : hashed.state === "error" ? (
              <p className="note note-error" role="alert">{hashed.message}</p>
            ) : null
          }
        />
        {hashed.state === "ready" && !isBatch && (
          <Fingerprint label="SHA-256 fingerprint: the only thing sent to the server" value={hashed.entries[0]!.digest} />
        )}
        {hashed.state === "ready" && isBatch && (
          <div className="batch-list">
            <p className="note">
              {count} files, one transaction. Their fingerprints are combined into a Merkle tree and only its root goes on-chain; each file gets its own
              receipt. Only the fingerprints are sent, not the file names.
            </p>
            <ul className="batch-files">
              {hashed.entries.map((e) => (
                <li key={e.digest}>
                  <span className="batch-name">{e.file.name}</span>
                  <code className="batch-digest">{e.digest.slice(0, 16)}…</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {hashed.state === "ready" && hashed.entries.some((e) => e.file.size === 0) && (
          <p className="note note-warn" role="status">
            {isBatch
              ? `Empty file: ${hashed.entries.filter((e) => e.file.size === 0).map((e) => e.file.name).join(", ")}. `
              : "This file is empty. "}
            Every empty file has the same fingerprint, so its receipt would not show anything about a particular document. Check that you chose
            the right file.
          </p>
        )}
      </Step>

      <Step n={2} state={step2} title={`Stamp it on Zcash ${network}`}>
        {health && !stampReady && (
          <p className="note note-warn" id="stamp-blocker" role="status">
            {health.stampBlocker?.message ?? "Stamping is not available on this server right now."} You can still fingerprint files and check receipts.
          </p>
        )}
        <p className="step-text">
          {simulated
            ? "Simulation mode: the server pretends to send a transaction and returns a receipt in a few seconds. Nothing is written to any chain."
            : `The server sends a shielded transaction with your fingerprint in its encrypted memo, then waits for the next block. This usually takes about five minutes.`}
        </p>
        <button
          type="button"
          className="button button-stamp"
          disabled={hashed.state !== "ready" || busy || !stampReady || run.phase === "done"}
          aria-describedby={health && !stampReady ? "stamp-blocker" : undefined}
          title={health && !stampReady ? health.stampBlocker?.message : undefined}
          onClick={startStamp}
        >
          {busy
            ? "Stamping…"
            : run.phase === "done"
              ? "Stamped"
              : `${isBatch ? `Stamp ${count} files` : "Stamp"}${simulated ? " (simulated)" : ` on ${network}`}`}
        </button>
        <div aria-live="polite">
          {run.phase === "starting" && <p className="note">Sending the {isBatch ? "fingerprints" : "fingerprint"}…</p>}
          {run.phase === "waiting" && (
            <div className="progress">
              <progress className="progress-bar" aria-label="Stamping in progress" />
              <p className="note">
                {run.resumed ? `${isBatch ? "These files are" : "This file is"} already being stamped; following that stamp. ` : ""}
                {run.status === "pending" ? "Waiting for the server to start this stamp." : simulated ? "Pretending to wait for a block." : "Sending the transaction and waiting for a block."} Elapsed{" "}
                <span className="tabular">{formatElapsed(now - run.startedAt)}</span>.
              </p>
              <p className="note note-quiet">Keep this tab open. The {isBatch ? "receipts appear" : "receipt appears"} below when the stamp is confirmed.</p>
            </div>
          )}
          {run.phase === "incomplete" && (
            <div className="callout callout-warn" role="alert">
              <p className="callout-title">The transaction was sent, but there is no receipt</p>
              <p>{run.message}</p>
              <dl className="facts">
                <dt>Transaction</dt>
                <dd>
                  <TxLink network={network} txid={run.txid} />
                </dd>
              </dl>
            </div>
          )}
          {run.phase === "failed" && run.code && WALLET_FUNDS_TITLES[run.code] ? (
            <div className="callout callout-warn" role="alert">
              <p className="callout-title">{WALLET_FUNDS_TITLES[run.code]}</p>
              <p>{run.message}</p>
              <p>
                This is a problem with the server's wallet, not with your file. Nothing was written on-chain, so you can stamp the same file again
                once the operator has fixed it.
              </p>
            </div>
          ) : (
            run.phase === "failed" && (
              <p className="note note-error" role="alert">
                {run.message}
              </p>
            )
          )}
        </div>
      </Step>

      <Step n={3} state={step3} title={run.phase === "done" && run.receipts.length > 1 ? "Download the receipts" : "Download the receipt"}>
        {run.phase === "done" && attestation ? (
          <div className={`receipt${simulated ? " receipt-simulated" : ""}`}>
            <div className="seal" aria-hidden="true">
              <span className="seal-text">{simulated ? "Demo" : "Stamped"}</span>
              <span className="seal-sub">{simulated ? "simulated" : network}</span>
            </div>
            <p className="receipt-title">
              {run.receipts.length > 1 ? `Receipts for ${run.receipts.length} files` : `Receipt for ${run.receipts[0]!.fileName}`}
            </p>
            <dl className="facts">
              <dt>Block height</dt>
              <dd className="tabular">{attestation.block_height}</dd>
              <dt>{run.blockVerified ? "Block time" : "Time (not verified)"}</dt>
              <dd>{formatUnixUtc(attestation.block_time)}</dd>
              <dt>Transaction</dt>
              <dd>
                <TxLink network={attestation.network} txid={attestation.txid} />
              </dd>
            </dl>
            <p className="note note-quiet">
              {simulated
                ? "Height and time come from the simulated chain, not from Zcash."
                : run.blockVerified
                  ? "Height and time are those of the block that holds the transaction, read from the Zcash chain. Every check reads them again."
                  : "The transaction's block could not be looked up yet, so the height and time are the chain tip and the server's clock that zots wrote. A later check reads the real block from the chain."}
            </p>
            {run.receipts.length === 1 ? (
              <>
                <ReceiptDownload item={run.receipts[0]!} simulated={simulated} primary />
                <CheckLink receipt={run.receipts[0]!.receipt} fileName={run.receipts[0]!.fileName} />
              </>
            ) : (
              <>
                <ul className="receipt-list">
                  {run.receipts.map((item, i) => (
                    <li key={i}>
                      <span className="batch-name">{item.fileName}</span>
                      <span className="receipt-actions">
                        <button type="button" className="button button-small" aria-pressed={linkFor === i} onClick={() => setLinkFor(i)}>
                          Check link<span className="sr-only"> for {item.fileName}</span>
                        </button>
                        <ReceiptDownload item={item} simulated={simulated} />
                      </span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => run.receipts.forEach((item) => downloadJson(item.receipt, receiptFileName(item.fileName, simulated, item.batch)))}
                >
                  Download all {run.receipts.length} receipts
                </button>
                {run.receipts[linkFor] && <CheckLink receipt={run.receipts[linkFor]!.receipt} fileName={run.receipts[linkFor]!.fileName} />}
              </>
            )}
            <p className="note note-quiet">
              Keep each receipt with its document. To check it later you need both, unchanged.
              {run.receipts.length > 1 ? " Each file is checked on its own; the other files are not needed." : ""}
            </p>
          </div>
        ) : (
          <p className="step-text step-text-quiet">After the stamp is confirmed you can download the receipt here.</p>
        )}
      </Step>
    </ol>
  );
}

function ReceiptDownload({ item, simulated, primary = false }: { item: IssuedReceipt; simulated: boolean; primary?: boolean }) {
  const name = receiptFileName(item.fileName, simulated, item.batch);
  return (
    <button type="button" className={`button ${primary ? "button-primary" : "button-small"}`} onClick={() => downloadJson(item.receipt, name)}>
      {primary ? `Download ${name}` : "Download"}
      {!primary && <span className="sr-only"> {name}</span>}
    </button>
  );
}

function Step({ n, state, title, children }: { n: number; state: StepState; title: string; children: ReactNode }) {
  return (
    <li className={`step step-${state}`} aria-current={state === "current" ? "step" : undefined}>
      <div className="step-marker" aria-hidden="true">
        {state === "done" ? "✓" : n}
      </div>
      <div className="step-body">
        <h3 className="step-title">
          <span className="sr-only">
            Step {n}
            {state === "done" ? ", done" : ""}:{" "}
          </span>
          {title}
        </h3>
        {children}
      </div>
    </li>
  );
}
