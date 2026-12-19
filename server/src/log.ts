/**
 * The only server logger. It writes one line per event with a fixed scope and
 * event name and a few small fields.
 *
 * It must never receive CLI output, hashes, txids, IP addresses, file paths or
 * environment values. As a guard, string fields that are not short identifiers
 * (letters, digits, `_ . -`, at most 40 characters, not a dotted IPv4 address)
 * are replaced by `[redacted]`. That catches hashes and txids (64 characters),
 * paths, CLI lines and IP addresses (IPv6 contains `:`).
 */
export type LogValue = string | number | boolean | null;

const SAFE_STRING = /^[A-Za-z0-9_.-]{1,40}$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function formatLogLine(scope: string, event: string, fields: Record<string, LogValue> = {}): string {
  const parts = [`[${safe(scope)}]`, safe(event)];
  for (const [key, value] of Object.entries(fields)) {
    if (!SAFE_STRING.test(key)) continue;
    parts.push(`${key}=${typeof value === "string" ? safe(value) : String(value)}`);
  }
  return parts.join(" ");
}

function safe(value: string): string {
  return SAFE_STRING.test(value) && !IPV4.test(value) ? value : "[redacted]";
}

export function logEvent(scope: string, event: string, fields?: Record<string, LogValue>): void {
  console.info(formatLogLine(scope, event, fields));
}

export function logError(scope: string, event: string, fields?: Record<string, LogValue>): void {
  console.error(formatLogLine(scope, event, fields));
}
