# ProofStamp

ProofStamp is a web app for proving that a document existed at a point in time, without revealing the document. It is a Zcash Build Weekend prototype for the Records & Verification track.

- **Stamp:** your browser computes the file's SHA-256 fingerprint. The server records only that fingerprint in the memo of a shielded Zcash **testnet** transaction, using [zOpenTimestamps](https://github.com/AbdelStark/zopentimestamps) (`zots`). You download a `.zots` receipt.
- **Check:** pick the document and its receipt. The browser recomputes the fingerprint and compares it with the receipt. A mismatch means **Modified**. If they match, the server can confirm the transaction on-chain once live checking is enabled (see [Status](#status)).

The file never leaves the browser. Only the 64-character hex digest, and when checking the small `.zots` JSON, are sent to the server.

## Status

| Part | State |
|---|---|
| In-browser hashing, receipt validation, hash comparison | Working, unit-tested |
| Stamp API and job polling | Implemented and unit-tested with a fake `zots`; **not yet run against real testnet** |
| On-chain checking (`zots verify`) | **Off by default.** The API returns `verification_not_ready` until a real CLI output has been captured, sanitized and covered by a fixture test |

## What a receipt does and does not prove

- **Checking goes through the issuer.** zots stores the fingerprint in an encrypted shielded memo and decrypts it with the stamping wallet's seed. A receipt can therefore be confirmed only by the ProofStamp server that issued it. This is not trustless verification by an unrelated wallet. Publishing a viewing key would allow independent checks, but the CLI cannot do that yet.
- **Height and time are as recorded.** zots 0.1.1 waits until the chain tip advances, then writes that height and the server's wall-clock time into the receipt. `zots verify` checks that the transaction exists and that its memo holds the fingerprint. It does not check that height or time, so the UI labels them "recorded in proof (not verified by zots)".
- **Testnet only.** The server refuses to start if `ZOTS_NETWORK` is anything other than `testnet`. zots is experimental and unaudited.

## Run it

Requirements: Node.js 22 or later. Stamping also needs the `zots` binary and a funded testnet wallet.

```bash
npm install
cp .env.example .env     # fill in values; never commit .env
npm run dev:server       # API on http://127.0.0.1:8787
npm run dev:client       # UI on http://localhost:5173
```

Production build: `npm run build`, then `npm start` (serves the UI and API on one port).

Without `ZOTS_BIN` and `ZOTS_SEED`, the app still runs. Fingerprinting and receipt checks work, and stamping is disabled with a clear message.

### Configuration

| Variable | Purpose |
|---|---|
| `ZOTS_BIN` | Absolute path to the `zots` binary |
| `ZOTS_SEED`, `ZOTS_LIGHTWALLETD`, `ZOTS_BIRTHDAY_HEIGHT`, `ZOTS_DATA_DIR` | Read by zots itself. ProofStamp passes them through and never logs or returns them. `/api/health` reports only whether a seed is set |
| `ZOTS_NETWORK` | Must be `testnet` or unset |
| `HOST`, `PORT` | Server bind address (default `127.0.0.1:8787`) |
| `PROOFSTAMP_ENABLE_LIVE_VERIFY` | `true` enables on-chain checking. Leave it off until the real-output fixture exists (see `CLAUDE.md`, verify contract step 7) |

## API

| Route | Description |
|---|---|
| `GET /api/health` | Readiness booleans: binary found, seed configured, stamp ready, live verify enabled. No values or paths |
| `POST /api/stamp` `{ "hash": "<64 lowercase hex>" }` | `202 { jobId, status: "pending" }` |
| `GET /api/stamp/:id` | `{ jobId, status, proof?, error? }`. The proof is included only after it has been validated |
| `POST /api/verify` `{ "proof": {…}, "fileHash": "<hex>" }` | `{ status, message, recorded? }`. Statuses: `invalid_proof`, `modified`, `pending`, `verification_not_ready`, `valid`, `not_found`, `cannot_verify`, `error` |

Stamp jobs are kept in memory and are **lost when the server restarts**. Stamps run one at a time, with at most three active jobs.

## How the server uses zots

- It spawns zots with `execFile` and an argument array, never a shell. The child environment is the inherited one plus `NO_COLOR=1` and `ZOTS_NETWORK=testnet`. The server sets a timeout and caps output size.
- `zots stamp --hash <hex> --hash-algorithm sha256 --output <server temp path>`. The proof file is read back, strictly validated (exact keys, SHA-256, testnet, one attestation, hash equals the request) and the temp dir is deleted. `--no-wait` is never used.
- `zots verify` prints human-readable text, and exit code 0 does not mean valid. Output is classified line by line against exact strings (`server/src/services/verifyOutput.ts`), and anything unexpected becomes `error`. Raw CLI output is never logged or returned.

## Layout

```text
shared/src/    hash and .zots validation, API types (used by server and client)
server/src/    Express app: config, routes, jobs, zots runner, stamp/verify services
client/src/    React UI: Stamp and Check flows, in-browser hashing
```

Tests: `npm test` (Vitest). The `zots verify` output fixtures in `server/src/services/__fixtures__/` are **synthetic**, written from reading the zots source, not captured from a real run.

## Credits

Built on zOpenTimestamps (MIT), which is used as an external CLI and not vendored.
