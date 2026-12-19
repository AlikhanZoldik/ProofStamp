import express, { type ErrorRequestHandler } from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ApiError } from "../../shared/src/api.js";
import { logError } from "./log.js";
import { createApiRouter, type ApiDeps } from "./routes/api.js";

export interface AppOptions extends ApiDeps {
  /** Built client to serve in production (dist/client). Skipped if missing. */
  staticDir?: string;
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function createApp(options: AppOptions) {
  const app = express();
  app.disable("x-powered-by");
  // Only behind a reverse proxy you control: the first X-Forwarded-For hop becomes req.ip.
  if (options.config.trustProxy) app.set("trust proxy", 1);

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", CSP);
    next();
  });

  // Requests carry a hash or a small proof only; files never reach the server.
  app.use("/api", express.json({ limit: "32kb", strict: true }));
  app.use("/api", createApiRouter(options));
  app.use("/api", (_req, res) => {
    const body: ApiError = { error: "not_found", message: "Unknown API route." };
    res.status(404).json(body);
  });

  if (options.staticDir && existsSync(join(options.staticDir, "index.html"))) {
    const dir = options.staticDir;
    app.use(express.static(dir, { index: "index.html" }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(join(dir, "index.html")));
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    const body: ApiError =
      status === 413
        ? { error: "too_large", message: "Request body is too large. Send only the hash and the .zots proof." }
        : status < 500
          ? { error: "invalid_request", message: "Request body must be valid JSON." }
          : { error: "server_error", message: "Unexpected server error." };
    if (status >= 500) logError("server", "unexpected_error");
    res.status(status).json(body);
  };
  app.use(onError);

  return app;
}
