/**
 * Reads `zots --version` so /api/health can show which zots the server runs.
 * Useful while zots is being updated (for example for NU8): ProofStamp calls
 * zots with the same arguments for every version, and the version shown helps
 * explain a difference in behaviour.
 *
 * `--version` touches no wallet and no network. Only a version string matching
 * a strict pattern is kept; anything else is reported as unknown.
 */
import { cleanOutput } from "./verifyOutput.js";
import type { ZotsRunner } from "./zotsRunner.js";

const VERSION_LINE = /^zots(?:-cli)?\s+(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]{1,32})?|simulated)$/;

export function parseZotsVersion(stdout: string): string | null {
  const text = cleanOutput(stdout);
  if (text === null) return null;
  const first = text.split("\n").map((l) => l.trim()).find((l) => l.length > 0);
  const match = first ? VERSION_LINE.exec(first) : null;
  return match ? match[1]! : null;
}

export class ZotsVersionProbe {
  private version: string | null = null;
  private checkedAt = -Infinity;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly bin: string | null,
    private readonly run: ZotsRunner,
    private readonly ttlMs = 5 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** The last known version. Starts a background refresh when stale; never waits for it. */
  current(): string | null {
    if (this.now() - this.checkedAt >= this.ttlMs) void this.refresh();
    return this.version;
  }

  refresh(): Promise<void> {
    if (!this.bin) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    const bin = this.bin;
    this.inFlight = (async () => {
      try {
        const result = await this.run(bin, ["--version"], { timeoutMs: 10_000, maxOutputBytes: 4 * 1024 });
        this.version = result.exitCode === 0 && !result.timedOut && !result.truncated ? parseZotsVersion(result.stdout) : null;
      } catch {
        this.version = null;
      } finally {
        this.checkedAt = this.now();
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }
}
