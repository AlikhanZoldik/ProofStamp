import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { HealthResponse } from "../../shared/src/api.js";
import { StampPanel } from "./components/StampPanel";
import { VerifyPanel } from "./components/VerifyPanel";
import { api } from "./lib/api";

const TABS = [
  { id: "stamp", label: "Stamp a document" },
  { id: "verify", label: "Check a receipt" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export function App() {
  const [tab, setTab] = useState<TabId>("stamp");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({ stamp: null, verify: null });

  useEffect(() => {
    api.health().then(setHealth, () => setHealthError(true));
  }, []);

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const index = TABS.findIndex((t) => t.id === tab);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (index + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    const id = TABS[next]!.id;
    setTab(id);
    tabRefs.current[id]?.focus();
  }

  return (
    <div className="page">
      <header className="masthead">
        <p className="wordmark">
          <span className="wordmark-seal" aria-hidden="true" />
          ProofStamp
        </p>
        <h1 className="headline">Prove a document existed, without showing it to anyone.</h1>
        <p className="lede">
          ProofStamp records a document's SHA&#8209;256 fingerprint in a shielded Zcash transaction and gives you a receipt. Later, anyone with
          the document and the receipt can check that it hasn't changed. The file itself stays on your device.
        </p>
        <p className="network-flag">Zcash testnet only. Testnet coins have no value, and this is a hackathon prototype.</p>
        {healthError && (
          <p className="note note-error" role="alert">
            The ProofStamp server is not responding. Start it with <code>npm run dev:server</code> and reload.
          </p>
        )}
      </header>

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
          <StampPanel health={health} />
        </section>
        <section className="panel" role="tabpanel" id="panel-verify" aria-labelledby="tab-verify" hidden={tab !== "verify"}>
          <VerifyPanel health={health} />
        </section>

        <section className="notes" aria-labelledby="notes-heading">
          <h2 className="notes-heading" id="notes-heading">
            What a receipt proves, and what it doesn't
          </h2>
          <dl className="notes-list">
            <dt>Your file stays with you</dt>
            <dd>
              The browser computes the fingerprint with Web Crypto. Only the 64-character fingerprint and, when checking, the receipt are
              sent to the server.
            </dd>
            <dt>Checking goes through the issuer</dt>
            <dd>
              The fingerprint sits in an encrypted memo that only the stamping wallet can read. So a receipt is checked by the ProofStamp
              server that issued it. This is not trustless verification: an unrelated wallet cannot confirm it on its own.
            </dd>
            <dt>Height and time are as recorded</dt>
            <dd>
              The block height and time in a receipt are written by zots when it sees a new block. zots does not check them later, so
              ProofStamp shows them as recorded in the proof.
            </dd>
            <dt>Built on zOpenTimestamps</dt>
            <dd>
              Stamping and checking use the open-source <code>zots</code> command-line tool on Zcash testnet. It is experimental and unaudited.
            </dd>
          </dl>
        </section>
      </main>

      <footer className="footer">
        <p>ProofStamp, a Zcash Build Weekend prototype. Records &amp; Verification track.</p>
      </footer>
    </div>
  );
}
