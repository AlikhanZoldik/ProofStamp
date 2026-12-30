import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CHECK_PARAM } from "./lib/verifyLink";
import type { HealthResponse } from "../../shared/src/api.js";
import { CertificatesGuide } from "./components/CertificatesGuide";
import { StampPanel } from "./components/StampPanel";
import { VerifyPanel } from "./components/VerifyPanel";
import { api } from "./lib/api";

const TABS = [
  { id: "stamp", label: "Stamp a document" },
  { id: "verify", label: "Check a receipt" },
  { id: "independent", label: "Check with a viewing key" },
  { id: "certificates", label: "Certificates" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const HEALTH_RECHECK_MS = 15_000;
/** A check link (#check=…) opens the check page with the receipt filled in. Read once, at load. */
const INITIAL_HASH = window.location.hash;

export function App() {
  const [tab, setTab] = useState<TabId>(INITIAL_HASH.startsWith(`#${CHECK_PARAM}=`) ? "verify" : "stamp");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({ stamp: null, verify: null, independent: null, certificates: null });

  useEffect(() => {
    api.health().then(setHealth, () => setHealthError(true));
  }, []);
  const refreshHealth = useCallback(() => {
    api.health().then(setHealth, () => undefined);
  }, []);

  // While the server is checking its wallet (at start and after each stamp) or the check failed, ask again so the
  // stamp button unlocks without a reload. Not needed once ready or when zots is not configured.
  const recheck = health?.stampBlocker?.code === "wallet_checking" || health?.stampBlocker?.code === "wallet_unavailable";
  useEffect(() => {
    if (!recheck) return;
    // An interval, so one failed request does not stop the re-checks.
    const id = window.setInterval(refreshHealth, HEALTH_RECHECK_MS);
    return () => window.clearInterval(id);
  }, [recheck, refreshHealth]);

  function go(id: TabId) {
    setTab(id);
    tabRefs.current[id]?.focus();
  }

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const index = TABS.findIndex((t) => t.id === tab);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (index + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    go(TABS[next]!.id);
  }

  const network = health?.network ?? "testnet";
  const simulated = health?.simulated === true;

  return (
    <div className="page">
      <header className="topbar">
        <p className="wordmark">
          <span className="wordmark-seal" aria-hidden="true" />
          ProofStamp
        </p>
        <div className="status-badges">
          {simulated && (
            <p className="demo-badge" title="No Zcash transaction is sent or checked, and receipts from this server prove nothing.">
              Demo mode
              <span className="sr-only">: no Zcash transaction is sent or checked, and receipts from this server prove nothing.</span>
            </p>
          )}
          <p className={`network network-${network}`}>
            <span className="network-dot" aria-hidden="true" />
            {health ? `Zcash ${network}` : "Connecting…"}
            {health?.zotsVersion && !simulated && <span className="network-version">zots {health.zotsVersion}</span>}
          </p>
        </div>
      </header>

      <section className="hero">
        <h1 className="headline">Timestamp a document on Zcash without revealing it.</h1>
        <p className="lede">
          Your browser computes the file's SHA&#8209;256 fingerprint. ProofStamp writes that fingerprint into an encrypted memo of a shielded
          Zcash transaction and gives you a receipt. Later, the file and its receipt check as Valid on the issuer's ProofStamp server or
          with the issuer's viewing key, and anyone can see that an edited copy no longer matches. The file never leaves your device: stamping sends only the fingerprint, and checking sends the fingerprint with the receipt.
        </p>
        {network === "mainnet" && !simulated && (
          <p className="note note-warn">This server stamps on Zcash mainnet. Every stamp spends real ZEC from the server's wallet.</p>
        )}
        {healthError && (
          <p className="note note-error" role="alert">
            The ProofStamp server is not responding. Start it with <code>npm run dev:server</code> and reload this page.
          </p>
        )}
      </section>

      <main>
        <div className="tabs" role="tablist" aria-label="ProofStamp tasks">
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className="tab"
              onClick={() => setTab(t.id)}
              onKeyDown={onTabKey}
            >
              {t.label}
            </button>
          ))}
        </div>

        <section className="panel" role="tabpanel" id="panel-stamp" aria-labelledby="tab-stamp" hidden={tab !== "stamp"}>
          <StampPanel health={health} onWalletChanged={refreshHealth} />
        </section>
        <section className="panel" role="tabpanel" id="panel-verify" aria-labelledby="tab-verify" hidden={tab !== "verify"}>
          <VerifyPanel health={health} linkHash={INITIAL_HASH} />
        </section>
        <section className="panel" role="tabpanel" id="panel-independent" aria-labelledby="tab-independent" hidden={tab !== "independent"}>
          <p className="note panel-intro">
            Check a receipt without the issuer's server or its wallet: give the issuer's published viewing key, and zots on this server decrypts
            the memo with it. Any ProofStamp server can run this check, including one you run yourself with no wallet at all.
          </p>
          <VerifyPanel health={health} independent />
        </section>
        <section className="panel" role="tabpanel" id="panel-certificates" aria-labelledby="tab-certificates" hidden={tab !== "certificates"}>
          <CertificatesGuide onGo={go} />
        </section>

        <section className="notes" aria-labelledby="notes-heading">
          <h2 className="notes-heading" id="notes-heading">
            What a receipt proves, and what it doesn't
          </h2>
          <dl className="notes-list">
            <div>
              <dt>Your file stays with you</dt>
              <dd>The fingerprint is computed with Web Crypto in this page. Only the 64-character fingerprint and, when checking, the receipt reach the server.</dd>
            </div>
            <div>
              <dt>Existence, not truth</dt>
              <dd>A Valid receipt shows this exact file existed when it was stamped. It says nothing about whether its content is true.</dd>
            </div>
            <div>
              <dt>Checked by the issuer, or with its viewing key</dt>
              <dd>
                Only the stamping wallet can read the encrypted memo. A receipt is checked on the ProofStamp server that issued it, or on any
                server with the viewing key the issuer published. Either way you trust that the key or server is really the issuer's.
              </dd>
            </div>
            <div>
              <dt>The date is the block's</dt>
              <dd>
                Every check reads the transaction's block and its time from the Zcash chain, and warns if the receipt says otherwise. A block's
                own time can be off by up to about two hours.
              </dd>
            </div>
          </dl>
        </section>
      </main>

      <footer className="footer">
        <p>
          ProofStamp, built for Zcash Build Weekend (Records &amp; Verification) on the open-source zOpenTimestamps <code>zots</code> tool,
          which is experimental and unaudited.
        </p>
      </footer>
    </div>
  );
}
