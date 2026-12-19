/**
 * SHA-256 of a file, computed in the browser with Web Crypto.
 * The file's bytes never leave the browser; only the hex digest is sent.
 */

/** Files are read into memory to hash them, so keep a sensible ceiling. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export class HashError extends Error {}

export async function sha256File(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) {
    throw new HashError(`This file is ${formatBytes(file.size)}. Choose a file up to ${formatBytes(MAX_FILE_BYTES)}.`);
  }
  if (!globalThis.crypto?.subtle) {
    throw new HashError("This browser cannot hash files here. Open ProofStamp over https or on localhost.");
  }
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new HashError("The file could not be read. Check that it still exists and try again.");
  }
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}
