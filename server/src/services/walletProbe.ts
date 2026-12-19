/**
 * Is the issuer wallet ready to pay for one stamp?
 *
 * zots 0.1.1 has exactly one command that syncs the wallet and reports funds:
 * `zots wallet balance` (crates/zots-cli/src/commands/wallet.rs). It runs a full
 * sync against lightwalletd, then prints
 *
 *     "  Balance: <x.xxxxxxxx> ZEC (<n> zatoshis)"
 *
 * so exit code 0 plus that line means "synced just now, and this is the
 * balance". The command prints no seed, key or address.
 *
 * Limitation, disclosed in the README: the printed number is `balance.total()`
 * summed over all pools, so it includes transparent and not-yet-spendable
 * funds. zots checks spendable *shielded* funds (Orchard + Sapling >= 20000
 * zatoshis) only inside `zots stamp`. A wallet this probe calls ready can still
 * fail a stamp with "Your funds are in the transparent pool". A low total is
 * conclusive, though: then there cannot be enough shielded funds either.
 *
 * The probe keeps only a state code. The balance itself is never logged or
 * returned by the API, and nor is any zots output.
 */
import type { WalletState } from "../../../shared/src/api.js";
import type { ZcashNetwork } from "../../../shared/src/network.js";
import { logEvent } from "../log.js";
import { cleanOutput } from "./verifyOutput.js";
import type { ZotsRunner } from "./zotsRunner.js";

/** zots's own threshold in create_timestamp_tx: the ZIP-317 minimum fee it requires in shielded funds. */
export const MIN_STAMP_ZATOSHIS = 20_000n;

const BALANCE_LINE = /^Balance:\s+\d{1,12}\.\d{8} ZEC \((\d{1,20}) zatoshis\)$/;

/** The zatoshi balance from `zots wallet balance` output, or null unless exactly one well-formed Balance line is present. */
export function parseWalletBalance(stdout: string): bigint | null {
  const text = cleanOutput(stdout);
  if (text === null) return null;
  const rows = text.split("\n").map((l) => l.trim());
  if (rows.some((l) => l.startsWith("✗"))) return null;
  const balanceRows = rows.filter((l) => l.startsWith("Balance:"));
  if (balanceRows.length !== 1) return null;
  const match = BALANCE_LINE.exec(balanceRows[0]!);
  return match ? BigInt(match[1]!) : null;
}

export interface WalletProbeOptions {
  bin: string;
  run: ZotsRunner;
  network: ZcashNetwork;
  /** Serializes the probe with stamp and verify runs: zots opens one wallet database. */
  enqueue: <T>(task: () => Promise<T>) => Promise<T>;
  /** How long a "ready" or "low_balance" answer is reused. */
  okTtlMs?: number;
  /** Retry delay after a failed check. */
  failTtlMs?: number;
  /** A first sync from the birthday height can take a while. */
  timeoutMs?: number;
  now?: () => number;
}

export class WalletProbe {
  private state: WalletState = "checking";
  private checkedAt = -Infinity;
  private inFlight: Promise<void> | null = null;
  /** Bumped by invalidate(); a check started under an older generation is stale. */
  private generation = 0;
  private inFlightGeneration = -1;
  private readonly okTtlMs: number;
  private readonly failTtlMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(private readonly options: WalletProbeOptions) {
    this.okTtlMs = options.okTtlMs ?? 5 * 60_000;
    this.failTtlMs = options.failTtlMs ?? 60_000;
    this.timeoutMs = options.timeoutMs ?? 15 * 60_000;
    this.now = options.now ?? Date.now;
  }

  /** The last known state. Starts a background check when stale; never waits for it. */
  current(): WalletState {
    const ttl = this.state === "unavailable" ? this.failTtlMs : this.okTtlMs;
    if (this.now() - this.checkedAt >= ttl) void this.refresh();
    return this.state;
  }

  /**
   * A stamp was accepted and will spend funds. Report "checking" from now on, so no further
   * stamp is accepted on the old answer, and queue a new check. The check goes through the
   * shared queue behind the stamp (call this after the stamp is enqueued), so it sees the
   * balance after the spend. Any check already in flight saw the old balance and is discarded.
   */
  invalidate(): void {
    this.generation += 1;
    this.state = "checking";
    this.checkedAt = -Infinity;
    void this.refresh();
  }

  refresh(): Promise<void> {
    if (this.inFlight && this.inFlightGeneration === this.generation) return this.inFlight;
    const { bin, run, network, enqueue } = this.options;
    const generation = this.generation;
    this.inFlightGeneration = generation;
    const check = (async () => {
      let next: WalletState;
      try {
        const result = await enqueue(() =>
          run(bin, ["wallet", "balance"], { timeoutMs: this.timeoutMs, maxOutputBytes: 64 * 1024, network }),
        );
        const ok = result.exitCode === 0 && !result.timedOut && !result.truncated && !result.spawnFailed;
        const balance = ok ? parseWalletBalance(result.stdout) : null;
        next = balance === null ? "unavailable" : balance >= MIN_STAMP_ZATOSHIS ? "ready" : "low_balance";
      } catch {
        next = "unavailable";
      }
      if (generation !== this.generation) return; // Funds changed meanwhile: a newer check decides.
      if (next !== this.state) logEvent("wallet", "checked", { state: next });
      this.state = next;
      this.checkedAt = this.now();
      this.inFlight = null;
    })();
    this.inFlight = check;
    return check;
  }
}
