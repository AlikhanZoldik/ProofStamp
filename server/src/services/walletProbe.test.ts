import { describe, expect, it, vi } from "vitest";
import { SerialQueue } from "../jobs/serialQueue.js";
import { MIN_STAMP_ZATOSHIS, parseWalletBalance, WalletProbe } from "./walletProbe.js";
import type { ZotsRunResult, ZotsRunner } from "./zotsRunner.js";

// SYNTHETIC: shaped after zots-cli commands/wallet.rs `balance()` and output.rs, not captured from a real run.
const syntheticBalance = (zat: number) =>
  `\nWallet Balance\n──────────────\n  \u2192 Syncing wallet...\n  Balance: ${(zat / 1e8).toFixed(8)} ZEC (${zat} zatoshis)\n`;

const result = (over: Partial<ZotsRunResult>): ZotsRunResult => ({
  exitCode: 0,
  stdout: "",
  stderr: "",
  timedOut: false,
  truncated: false,
  spawnFailed: false,
  ...over,
});

describe("parseWalletBalance", () => {
  it("reads the zatoshi amount from the Balance line", () => {
    expect(parseWalletBalance(syntheticBalance(150_000))).toBe(150_000n);
    expect(parseWalletBalance(syntheticBalance(0))).toBe(0n);
    expect(parseWalletBalance(syntheticBalance(150_000).replace(/\n/g, "\r\n"))).toBe(150_000n);
  });

  it.each([
    ["no balance line", "\nWallet Balance\n"],
    ["two balance lines", syntheticBalance(1) + "  Balance: 0.00000002 ZEC (2 zatoshis)\n"],
    ["a malformed amount", "  Balance: lots of ZEC (many zatoshis)\n"],
    ["a negative amount", "  Balance: -0.00010000 ZEC (-10000 zatoshis)\n"],
    ["a failure line", syntheticBalance(50_000) + "\u2717 something failed\n"],
    ["a leftover escape", syntheticBalance(50_000) + "\u001b[0m\u0007"],
  ])("rejects %s", (_name, stdout) => {
    expect(parseWalletBalance(stdout)).toBeNull();
  });
});

describe("WalletProbe", () => {
  const make = (run: ZotsRunner, now = () => 0) =>
    new WalletProbe({ bin: "/bin/zots", run, network: "testnet", enqueue: (t) => new SerialQueue().run(t), now, okTtlMs: 1000, failTtlMs: 100 });

  it("starts as checking, then runs only `wallet balance` with the configured network", async () => {
    const run = vi.fn<ZotsRunner>(async () => result({ stdout: syntheticBalance(100_000) }));
    const probe = make(run);
    expect(probe.current()).toBe("checking");
    await probe.refresh();
    expect(probe.current()).toBe("ready");
    expect(run.mock.calls[0]?.[1]).toEqual(["wallet", "balance"]);
    expect(run.mock.calls[0]?.[2]).toMatchObject({ network: "testnet" });
  });

  it("is ready at exactly the zots minimum and low_balance just below it", async () => {
    const at = make(async () => result({ stdout: syntheticBalance(Number(MIN_STAMP_ZATOSHIS)) }));
    await at.refresh();
    expect(at.current()).toBe("ready");
    const below = make(async () => result({ stdout: syntheticBalance(Number(MIN_STAMP_ZATOSHIS) - 1) }));
    await below.refresh();
    expect(below.current()).toBe("low_balance");
  });

  it.each([
    ["a non-zero exit (lightwalletd unreachable)", result({ exitCode: 1, stderr: "Error: Sync failed: ...\n" })],
    ["a timeout", result({ exitCode: null, timedOut: true, stdout: syntheticBalance(100_000) })],
    ["truncated output", result({ truncated: true, stdout: syntheticBalance(100_000) })],
    ["a spawn failure", result({ exitCode: null, spawnFailed: true })],
    ["unexpected output", result({ stdout: "Balance: plenty\n" })],
  ])("is unavailable after %s", async (_name, outcome) => {
    const probe = make(async () => outcome);
    await probe.refresh();
    expect(probe.current()).toBe("unavailable");
  });

  it("is unavailable when the runner throws", async () => {
    const probe = make(async () => {
      throw new Error("boom");
    });
    await probe.refresh();
    expect(probe.current()).toBe("unavailable");
  });

  it("caches answers, retries failures sooner, and re-checks after invalidate", async () => {
    let now = 0;
    let stdout = "garbage";
    const run = vi.fn<ZotsRunner>(async () => result({ stdout }));
    const probe = make(run, () => now);
    await probe.refresh();
    expect(probe.current()).toBe("unavailable");
    expect(run).toHaveBeenCalledTimes(1);

    now = 150; // past failTtlMs
    stdout = syntheticBalance(100_000);
    probe.current();
    await probe.refresh();
    expect(probe.current()).toBe("ready");
    expect(run).toHaveBeenCalledTimes(2);

    now = 500; // within okTtlMs: cached
    probe.current();
    expect(run).toHaveBeenCalledTimes(2);

    probe.invalidate();
    expect(probe.current()).toBe("checking"); // funds are being spent: the old answer no longer counts
    await probe.refresh();
    expect(probe.current()).toBe("ready");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("discards a check that started before invalidate and decides by the newer one", async () => {
    const releases: Array<(stdout: string) => void> = [];
    const run: ZotsRunner = () => new Promise((resolve) => releases.push((stdout) => resolve(result({ stdout }))));
    const probe = new WalletProbe({ bin: "/bin/zots", run, network: "testnet", enqueue: (t) => t() });
    const stale = probe.refresh();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    probe.invalidate(); // a stamp was accepted while the first check was running
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[0]!(syntheticBalance(100_000)); // the old balance, from before the spend
    await stale;
    expect(probe.current()).toBe("checking");
    releases[1]!(syntheticBalance(5_000));
    await probe.refresh();
    expect(probe.current()).toBe("low_balance");
  });

  it("runs through the shared queue, so it never overlaps a stamp", async () => {
    const queue = new SerialQueue();
    const order: string[] = [];
    let releaseStamp!: () => void;
    void queue.run(() => new Promise<void>((r) => (releaseStamp = () => (order.push("stamp done"), r()))));
    const run: ZotsRunner = async () => (order.push("balance"), result({ stdout: syntheticBalance(100_000) }));
    const probe = new WalletProbe({ bin: "/bin/zots", run, network: "testnet", enqueue: (t) => queue.run(t) });
    const pending = probe.refresh();
    await new Promise((r) => setTimeout(r, 5));
    expect(order).toEqual([]);
    releaseStamp();
    await pending;
    expect(order).toEqual(["stamp done", "balance"]);
  });
});
