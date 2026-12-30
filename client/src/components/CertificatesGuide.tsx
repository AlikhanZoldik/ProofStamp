/** The certificates and diplomas scenario: who issues, how a holder or employer checks. */
export function CertificatesGuide({ onGo }: { onGo: (tab: "stamp" | "verify") => void }) {
  return (
    <div className="guide">
      <p className="guide-lede">
        A university, training centre or employer issues certificates as PDF files. With ProofStamp it can show later that a certificate is
        the one it issued, and when, without putting the certificate or the graduate's name on a public chain.
      </p>

      <div className="guide-columns">
        <section className="guide-col" aria-labelledby="guide-issuer">
          <h3 id="guide-issuer">If you issue certificates</h3>
          <ol className="guide-steps">
            <li>Produce the final PDF of each certificate. Any later edit, even re-saving, changes its fingerprint.</li>
            <li>
              Stamp the PDFs on your own ProofStamp server: one at a time, or a whole class of up to 64 in one transaction. Only the SHA-256
              fingerprints leave your computer, and on-chain they sit in an encrypted memo.
            </li>
            <li>Send each graduate their PDF together with its receipt. A batch receipt shows only hashes, never the other graduates' files or names.</li>
            <li>Publish the address of your ProofStamp server, for example on your verification page, so that others know where to check.</li>
          </ol>
          <button type="button" className="button" onClick={() => onGo("stamp")}>
            Stamp a certificate
          </button>
        </section>

        <section className="guide-col" aria-labelledby="guide-checker">
          <h3 id="guide-checker">If you hold or check a certificate</h3>
          <ol className="guide-steps">
            <li>Get the PDF and its .zots receipt from the graduate.</li>
            <li>Open the issuer's ProofStamp server and choose Check a receipt.</li>
            <li>Drop both files. The PDF is fingerprinted in your browser; only the fingerprint and the receipt are sent.</li>
            <li>
              Valid means the issuer's wallet stamped exactly this file. Modified means the file is not the one stamped. Not found means the
              receipt points to no known transaction. If the server has on-chain checking switched off, it can only say whether the
              fingerprints match.
            </li>
          </ol>
          <button type="button" className="button" onClick={() => onGo("verify")}>
            Check a certificate
          </button>
        </section>
      </div>

      <section className="guide-limits" aria-labelledby="guide-limits">
        <h3 id="guide-limits">What this does and does not tell you</h3>
        <ul>
          <li>
            It shows that the issuer's wallet sent a stamp for exactly this file, so the file existed no later than that transaction. The
            date shown is the time of the block that holds the transaction, read from the chain at every check. If the chain cannot be reached, the receipt's own date is shown and marked as not verified.
          </li>
          <li>
            It does not show that the content is true, that the issuer is who it claims to be, or who the graduate is. Trust in the issuer
            comes from where you found its ProofStamp address.
          </li>
          <li>
            Checking goes through the issuer's server, because only the issuer's wallet can read the encrypted memo. A third party cannot
            check a receipt on its own yet; that needs a published viewing key, which zots 0.1.1 cannot export.
          </li>
          <li>A certificate that the issuer later revokes still checks as Valid. Revocation needs a separate list kept by the issuer.</li>
        </ul>
      </section>
    </div>
  );
}
