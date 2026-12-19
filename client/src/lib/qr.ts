import qrcode from "qrcode-generator";

/** SVG path for the dark modules, drawn by React: no innerHTML, no data: URL, so the strict CSP stays as it is. */
export function qrPath(text: string): { size: number; d: string } | null {
  try {
    const qr = qrcode(0, "M"); // automatic version; packed links are short enough for medium error correction
    qr.addData(text, "Byte");
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
    return { size: n, d };
  } catch {
    return null; // too long for a QR code: the link still works
  }
}
