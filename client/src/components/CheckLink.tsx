import { useMemo, useState } from "react";
import type { ZotsProof } from "../../../shared/src/proof.js";
import type { BatchReceipt } from "../../../shared/src/receipt.js";
import { qrPath } from "../lib/qr";
import { currentBase, verifyLinkFor } from "../lib/verifyLink";

/**
 * A link and a QR code that open this server's check page with the receipt filled in.
 * The receipt sits in the URL fragment, which browsers never send to the server.
 */
export function CheckLink(props: { receipt: ZotsProof | BatchReceipt; fileName: string; title?: string }) {
  // Keyed by the receipt's link, so switching files in a batch resets the "Link copied" state.
  const url = useMemo(() => verifyLinkFor(props.receipt, currentBase()), [props.receipt]);
  return url ? <CheckLinkView key={url} url={url} {...props} /> : null; // an unconfirmed receipt has nothing to check
}

function CheckLinkView({ url, fileName, title }: { url: string; fileName: string; title?: string }) {
  const qr = useMemo(() => qrPath(url), [url]);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <div className="check-link">
      {qr && (
        <svg
          className="check-qr"
          viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
          role="img"
          aria-label={`QR code that opens the check page for ${fileName}`}
          shapeRendering="crispEdges"
        >
          <rect x={-2} y={-2} width={qr.size + 4} height={qr.size + 4} fill="#fff" />
          <path d={qr.d} fill="currentColor" />
        </svg>
      )}
      <div className="check-link-body">
        <p className="check-link-title">{title ?? `Check link for ${fileName}`}</p>
        <p className="note note-quiet">
          Anyone with the document can open this link or scan the code, choose the file, and see the result, with no account and nothing to install. The
          receipt is inside the link; the document is not.
        </p>
        <div className="check-link-actions">
          <button type="button" className="button button-small" onClick={copy}>
            {copied === "done" ? "Link copied" : "Copy link"}
          </button>
          <a className="button button-small" href={url} target="_blank" rel="noopener noreferrer">
            Open check page
          </a>
        </div>
        {copied === "failed" && <p className="note note-error">This browser did not allow copying. Use Open check page and copy the address.</p>}
      </div>
    </div>
  );
}
