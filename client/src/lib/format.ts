/** Unix seconds to a readable UTC date-time, e.g. "19 Dec 2026, 10:00 UTC". */
export function formatUnixUtc(seconds: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(seconds * 1000)) + " UTC";
}

export function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Save a validated proof as a pretty-printed .zots file. */
export function downloadJson(value: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(value, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Name for a downloaded receipt. Simulated receipts say so in the file name.
 * A batch receipt is ProofStamp's own format (zots cannot read it), so it is not called .zots.
 */
export function receiptFileName(documentName: string, simulated: boolean, batch = false): string {
  return `${documentName}${simulated ? ".SIMULATED" : ""}${batch ? ".proofstamp.json" : ".zots"}`;
}
