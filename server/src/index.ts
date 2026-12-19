import { resolve } from "node:path";
import { createApp } from "./app.js";
import { binaryExists, ConfigError, loadConfig, type AppConfig } from "./config.js";
import { SerialQueue } from "./jobs/serialQueue.js";
import { StampJobs } from "./jobs/stampJobs.js";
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
const run = config.simulate ? createSimulatedZots({ network: config.network, stampDelayMs: SIMULATED_STAMP_DELAY_MS }) : runZots;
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
const baseStamper = createStamper(zotsConfig, run);
const stamper: typeof baseStamper = async (hash) => {
  try {
    return await baseStamper(hash);
  } finally {
    wallet?.invalidate(); // A stamp spent funds: check again on the next health request.
  }
};
const verifier = createVerifier(zotsConfig, run);
const app = createApp({
  config,
  stampJobs: new StampJobs(stamper, queue),
  verifier: (proof) => queue.run(() => verifier(proof)),
  binaryExists,
  zotsVersion: () => version.current(),
  wallet: () => wallet?.current() ?? "not_configured",
  staticDir: resolve(process.cwd(), "dist/client"),
});

const server = app.listen(config.port, config.host, () => {
  // Readiness booleans only, never paths or values.
  const found = binaryExists(config.zotsBin);
  console.info(`ProofStamp listening on http://${config.host}:${config.port} (${config.network})`);
  if (config.simulate) {
    console.info("  SIMULATION MODE: a fake zots runs inside the server. No transactions are made and no wallet is used.");
  }
  if (config.network === "mainnet" && !config.simulate) console.info("  MAINNET: every stamp spends real ZEC.");
  console.info(
    `  zots binary found: ${found} | seed configured: ${config.seedConfigured} | live verify: ${config.liveVerifyEnabled ? "enabled" : "disabled (verification_not_ready)"}`,
  );
  console.info("  Stamp jobs are kept in memory and are lost on restart.");
});
server.on("error", (error: NodeJS.ErrnoException) => {
  // The code (EADDRINUSE, EACCES, ...) only; never paths or environment values.
  console.error(`[server] could not listen on ${config.host}:${config.port} (${error.code ?? "unknown error"})`);
  process.exit(1);
});
