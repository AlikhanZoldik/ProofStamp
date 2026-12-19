/**
 * Fixed-window, in-memory rate limiter keyed by client IP. Good enough for a
 * single-process hackathon server; it resets on restart and is not shared
 * between processes.
 *
 * Keys (IP addresses) are kept only in memory, for at most one window, and are
 * never logged.
 */
export interface RateLimitRule {
  /** Requests allowed per window. 0 disables the limit. */
  max: number;
  windowMs: number;
}

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

interface Window {
  start: number;
  count: number;
}

/** Above this many tracked keys, expired windows are swept on the next hit. */
const SWEEP_THRESHOLD = 10_000;
/**
 * Hard cap on tracked keys. If it is still exceeded after a sweep, new keys are
 * refused until windows expire: under such a flood, failing closed is better
 * than spending wallet funds or growing memory without bound.
 */
const MAX_KEYS = 50_000;

/**
 * IPv4 (including IPv4-mapped IPv6) is keyed by the full address. Other IPv6
 * addresses are keyed by their /64 prefix, because one client usually controls
 * a whole /64 and could otherwise rotate addresses to dodge the limit.
 */
export function rateLimitKey(ip: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("%")[0]!.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = ip.includes("::") ? (tail ? tail.split(":") : []) : [];
  const missing = 8 - headParts.length - tailParts.length;
  const groups = ip.includes("::") ? [...headParts, ...Array(Math.max(missing, 0)).fill("0"), ...tailParts] : headParts;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export class RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly rule: RateLimitRule,
    private readonly now: () => number = Date.now,
  ) {}

  hit(key: string): RateLimitDecision {
    if (this.rule.max <= 0) return { allowed: true };
    const now = this.now();
    if (this.windows.size > SWEEP_THRESHOLD) this.sweep(now);

    let window = this.windows.get(key);
    if (!window && this.windows.size >= MAX_KEYS) {
      return { allowed: false, retryAfterSeconds: Math.ceil(this.rule.windowMs / 1000) };
    }
    if (!window || now - window.start >= this.rule.windowMs) {
      window = { start: now, count: 0 };
      this.windows.set(key, window);
    }
    if (window.count >= this.rule.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((window.start + this.rule.windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    window.count++;
    return { allowed: true };
  }

  private sweep(now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.rule.windowMs) this.windows.delete(key);
    }
  }
}
