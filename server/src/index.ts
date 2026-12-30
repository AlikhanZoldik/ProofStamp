import { resolve } from "node:path";
import { createApp } from "./app.js";
import { binaryExists, ConfigError, loadConfig, type AppConfig } from "./config.js";
import { SerialQueue } from "./jobs/serialQueue.js";
import { StampJobs } from "./jobs/stampJobs.js";
import { createBlockLookup } from "./services/blockLookup.js";
import { createReceiptBlockSetter } from "./services/receiptBlock.js";
import { createStamper } from "./services/stamp.js";
import { createVerifier } from "./services/verify.js";
import { createSimulatedZots, SIMULATED_BIN } from "./services/simulatedZots.js";
import { WalletProbe } from "./services/walletProbe.js";
import { ZotsVersionProbe } from "./services/zotsVersion.js";
import { runZots } from "./services/zotsRunner.js";

/** How long a simulated stamp "waits for a block": long enough to see the progress UI. */
const SIMULATED_STAMP_DELAY_MS = 8_000;

let config: AppConfig;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`[config] ${error.message}`);
    process.exit(1);
  }
  throw error;
}

// In simulation mode the fake zots replaces the binary; nothing is ever spawned.
const simulator = config.simulate ? createSimulatedZots({ network: config.network, stampDelayMs: SIMULATED_STAMP_DELAY_MS }) : null;
const run = simulator ?? runZots;
const lookupBlock = simulator?.lookupBlock ?? createBlockLookup(config.lightwalletd);
const zotsConfig: AppConfig = config.simulate ? { ...config, zotsBin: SIMULATED_BIN } : config;
const version = new ZotsVersionProbe(config.simulate || binaryExists(config.zotsBin) ? zotsConfig.zotsBin : null, run);
void version.refresh();

const queue = new SerialQueue();
// Checks with `zots wallet balance` (which syncs first) that the wallet can pay for a stamp.
// Only for a real, configured zots; simulation has no wallet.
const realZotsReady = !config.simulate && binaryExists(config.zotsBin) && config.seedConfigured;
const wallet = realZotsReady
  ? new WalletProbe({ bin: config.zotsBin!, run, network: config.network, enqueue: (task) => queue.run(task) })
  : null;
void wallet?.refresh();
const stamper = createStamper(zotsConfig, run);
const verifier = createVerifier(zotsConfig, run);
const app = createApp({
  config,
  stampJobs: new StampJobs(stamper, queue, undefined, createReceiptBlockSetter(lookupBlock)),
  verifier: (proof, viewingKey) => queue.run(() => verifier(proof, viewingKey)),
  lookupBlock,
  binaryExists,
  zotsVersion: () => version.current(),
  wallet: () => wallet?.current() ?? "not_configured",
  // Called right after a stamp is queued: "checking" until a balance check behind it finishes.
  onStampAccepted: () => wallet?.invalidate(),
  staticDir: resolve(process.cwd(), "dist/client"),
});

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

const server = app.listen(config.port, config.host, () => {
  // Readiness booleans only, never paths or values.
  const found = binaryExists(config.zotsBin);
  console.info(`ProofStamp listening on http://${config.host}:${config.port} (${config.network})`);
  if (config.simulate) {
    console.info("  SIMULATION MODE: a fake zots runs inside the server. No transactions are made and no wallet is used.");
  }
  if (config.network === "mainnet" && !config.simulate) console.info("  MAINNET: every stamp spends real ZEC.");
  if (!config.simulate && !isLoopback(config.host)) {
    const daily = config.stampDailyLimit.max > 0 ? `at most ${config.stampDailyLimit.max} stamps a day in total` : "NO daily stamp limit";
    console.warn(`  WARNING: reachable beyond this machine. Stamping has no login: anyone who reaches the server can spend wallet funds (${daily}).`);
  }
  console.info(
    `  zots binary found: ${found} | seed configured: ${config.seedConfigured} | live verify: ${config.liveVerifyEnabled ? "enabled" : "disabled (verification_not_ready)"}`,
  );
  if (!config.simulate && !config.lightwalletd) {
    console.warn("  WARNING: ZOTS_LIGHTWALLETD is not an http(s) URL, so block times cannot be verified.");
  }
  console.info("  Stamp jobs are kept in memory and are lost on restart.");
});
server.on("error", (error: NodeJS.ErrnoException) => {
  // The code (EADDRINUSE, EACCES, ...) only; never paths or environment values.
  console.error(`[server] could not listen on ${config.host}:${config.port} (${error.code ?? "unknown error"})`);
  process.exit(1);
});
