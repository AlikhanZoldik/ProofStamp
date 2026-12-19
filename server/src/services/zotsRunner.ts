/**
 * The only place that spawns zots.
 *
 * - `execFile` with an argument array; never a shell or a command string.
 * - Child env = inherited env + NO_COLOR=1 + ZOTS_NETWORK=<configured network>. zots needs
 *   ZOTS_SEED and the rest of its config from the inherited env.
 * - stdout and stderr are returned to the caller for classification only. They
 *   are never logged and never sent to API clients. stderr carries tracing logs
 *   and, when a zots command fails with `?`, anyhow's `Error: ...` line.
 * - Never log the child environment or the arguments' surroundings beyond what is here.
 */
import { execFile } from "node:child_process";
import type { ZcashNetwork } from "../../../shared/src/network.js";

export interface ZotsRunResult {
  /** Process exit code, or null if it did not exit normally. */
  exitCode: number | null;
  stdout: string;
  /** Only for classification (anyhow's `Error:` line). Never log or return it. */
  stderr: string;
  timedOut: boolean;
  /** stdout exceeded the cap, so the process was killed and its output is incomplete. */
  truncated: boolean;
  /** The binary could not be started (missing, not executable, ...). */
  spawnFailed: boolean;
}

export interface RunOptions {
  timeoutMs: number;
  maxOutputBytes: number;
  /** Passed to zots as ZOTS_NETWORK. Defaults to testnet. */
  network?: ZcashNetwork;
}

export type ZotsRunner = (bin: string, args: string[], options: RunOptions) => Promise<ZotsRunResult>;

export const runZots: ZotsRunner = (bin, args, options) =>
  new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        timeout: options.timeoutMs,
        maxBuffer: options.maxOutputBytes,
        env: { ...process.env, NO_COLOR: "1", ZOTS_NETWORK: options.network ?? "testnet" },
        windowsHide: true,
        encoding: "utf8",
        shell: false,
      },
      (error, stdout, stderr) => {
        const stderrText = typeof stderr === "string" ? stderr : "";
        if (!error) {
          resolve({ exitCode: 0, stdout, stderr: stderrText, timedOut: false, truncated: false, spawnFailed: false });
          return;
        }
        const err = error as NodeJS.ErrnoException & { code?: string | number; killed?: boolean; signal?: string | null };
        const truncated = err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
        const spawnFailed = typeof err.code === "string" && !truncated;
        const timedOut = !truncated && !spawnFailed && err.killed === true;
        resolve({
          exitCode: typeof err.code === "number" ? err.code : null,
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: stderrText,
          timedOut,
          truncated,
          spawnFailed,
        });
      },
    );
  });

/** A short description of a failed run for logs and API errors. Contains no CLI output. */
export function describeFailure(result: ZotsRunResult): string {
  if (result.spawnFailed) return "the zots binary could not be started";
  if (result.timedOut) return "zots did not finish before the timeout";
  if (result.truncated) return "zots produced more output than allowed";
  if (result.exitCode !== null && result.exitCode !== 0) return `zots exited with code ${result.exitCode}`;
  return "zots did not exit normally";
}
