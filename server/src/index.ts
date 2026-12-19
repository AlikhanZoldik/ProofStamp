import { resolve } from "node:path";
import { createApp } from "./app.js";
import { binaryExists, ConfigError, loadConfig, type AppConfig } from "./config.js";
import { SerialQueue } from "./jobs/serialQueue.js";
import { StampJobs } from "./jobs/stampJobs.js";
import { createStamper } from "./services/stamp.js";
import { createVerifier } from "./services/verify.js";
import { runZots } from "./services/zotsRunner.js";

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

const queue = new SerialQueue();
const stamper = createStamper(config, runZots);
const verifier = createVerifier(config, runZots);
const app = createApp({
  config,
  stampJobs: new StampJobs(stamper, queue),
  verifier: (proof) => queue.run(() => verifier(proof)),
  binaryExists,
  staticDir: resolve(process.cwd(), "dist/client"),
});

const server = app.listen(config.port, config.host, () => {
  // Readiness booleans only, never paths or values.
  const found = binaryExists(config.zotsBin);
  console.info(`ProofStamp listening on http://${config.host}:${config.port} (testnet)`);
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
