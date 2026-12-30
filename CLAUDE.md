# ProofStamp

## Goal

Build a small weekend-hackathon web app in the Records & Verification track. The app lets a user timestamp a document hash on Zcash (testnet; zots supports only testnet, so mainnet is refused outside demo mode) and verify a `.zots` proof. The browser computes SHA-256; document bytes must never be uploaded. Reuse the upstream zOpenTimestamps CLI (`zots`) instead of implementing Zcash transaction logic.

The upstream source checkout currently lives in `zopentimestamps/` for inspection. It is a separate Git repository and is a reference checkout, not the ProofStamp application. Do not modify or commit upstream files unless explicitly asked.

## Work sequence

1. Inspect the local zots source and CLI help before relying on command behavior. Do not implement the app until the initial CLI and source review is complete.
2. Write down verified behavior, limitations, and the proposed API/folder structure.
3. Implement the smallest end-to-end testnet stamp and verify flow.
4. Consider batch/Merkle stamping only after the basic flow works end to end.

Keep changes small and make a commit after each working step. Before a commit, ask the `reviewer` agent to review the changes.

## Proposed stack and layout

- Backend: Node.js + TypeScript + Express (use Fastify only if a concrete need appears).
- Frontend: React + Vite + TypeScript.
- Tests: Vitest for hash validation, proof parsing, and later Merkle logic.

Proposed layout:

```text
server/src/{routes,services,validation,jobs}/
client/src/{components,lib}/
shared/src/
```

Keep CLI invocation, proof parsing, validation, and job state in small server modules. Avoid introducing a monorepo framework or extra services for this prototype.

## zots facts verified from the checked-out source

- Source: `zopentimestamps/`; CLI is the `zots-cli` crate. `zots --version`, `zots --help`, `zots stamp --help`, `zots verify --help`, and `zots wallet --help` were run successfully against the installed `zots 0.1.1` binary at `C:\Users\Admin\.local\bin\zots.exe`. Rust/Cargo are not on PATH, so rebuilding the CLI from source is not currently available.
- `zots stamp [--hash <HASH>] [-o|--output <PATH>] [--no-wait]` accepts either 40 or 64 hex characters in source. A 64-character digest is decoded and used as the 32-byte digest as-is. A 40-character value is treated as a Git hash and hashed. The web API must accept exactly 64 lowercase hex characters.
- `zots verify <PROOF> [--file <FILE>]` prints human-readable output, not JSON; its help exposes no JSON-output option. Source inspection shows a hash mismatch against `--file` prints an error but returns `Ok(())`; a failed on-chain verification also prints a failure and returns `Ok(())`. Therefore exit code 0 does **not** establish validity. Do not decide API validity from exit code alone. Parse/validate the proof and inspect the CLI result carefully; preferably fix or wrap the CLI with a stable machine-readable success/failure contract before relying on it.
- Stamp waits by polling the wallet/lightwalletd tip up to 10 iterations, sleeping 30 seconds per iteration after sync. This can take roughly five minutes plus synchronization time. The current source checks that the tip advanced, not that the stamped transaction itself was confirmed, and records local wall-clock time as `block_time`; disclose these limitations and do not describe the result as a stronger consensus proof than it is.
- `--no-wait` saves a proof with an empty attestations array. The transaction ID is printed separately and is not included in that pending proof. The current CLI has no command to later complete that proof. Do not use `--no-wait` for the MVP unless a separate, verified completion flow is implemented.
- All CLI result lines (success, error, info) go to **stdout** via `println!` (`output.rs`); stderr carries `tracing` logs (`main.rs`) and, when a command fails with `?`, anyhow's `Error: <message>` line from `main` (exit code 1). `colored` disables colour on a non-TTY and honours `NO_COLOR`, but `print_link` always writes an OSC 8 hyperlink escape (`ESC ] 8 ; ; <url> ESC \`). Only errors propagated with `?` (bad proof file, config, lightwalletd fetch, tx parse) give a non-zero exit. A txid that lightwalletd does not know makes `verify_timestamp_tx` propagate `Failed to fetch transaction: {status:?}`, so stderr gets `Error: Failed to fetch transaction: Status { code: NotFound, ... }` and the exit code is 1.
- Success line as printed: `✓ VALID TIMESTAMP (verified on-chain)` (`print_success` adds `✓ `). Failure: `✗ VERIFICATION FAILED`, then `  Reason: <text>` (`print_info` indents two spaces). Known reason texts: `Transaction not found on blockchain`, `Transaction found but memo hash does not match`, `Could not decrypt transaction outputs. This may be a transaction from a different wallet.` These line formats come from source reading; confirm them against real `zots verify` output on this machine before relying on the parser.
- `verify_timestamp_tx` uses the attestation's `block_height` only as decryption context; it does not check that the transaction was actually mined at that height, and `block_time` (local wall-clock time at stamp) is not checked at all.
- Stamp input is `trim()`-ed and a leading `0x` stripped; uppercase hex is accepted by the CLI. Without `-o` the output defaults to `<first 16 hex>.zots` in the working directory, so always pass a server-generated `-o` path in a temp dir.
- Proof JSON as written by the CLI: `{ version: 1, hash, hash_algorithm, attestations: [{ network, txid, block_height, block_time, memo_offset }] }`. `hash_algorithm` is always serialized; `network` is a `mainnet`/`testnet` enum; `txid` is lowercase hex in display byte order; `block_height`/`block_time` are `u32`, `memo_offset` is `u16` (written as `0`). The CLI verifies only `attestations[0]` and ignores the rest.
- `zots wallet balance` syncs the wallet, then prints `  Balance: <x.xxxxxxxx> ZEC (<n> zatoshis)` where `n` is `balance.total()` over **all** pools (transparent and unconfirmed included). The spendable shielded amount (Orchard + Sapling, needed ≥ 20000 zatoshis) is checked only inside `stamp`. `server/src/services/walletProbe.ts` uses this line for `stampReady`; it is parsed strictly and never logged or returned. Not yet confirmed against real output.
- `zots info <PROOF>` prints proof fields in text. `zots wallet` supports `sync`, `balance`, `address`, and `info` (not a `height` subcommand).
- Stamp uses `--hash`, `--output`, `--hash-algorithm`, `--no-wait`; verification takes the proof as a positional argument and optional `--file`.
- Source config reads `ZOTS_SEED` (required), `ZOTS_NETWORK` (defaults to testnet), `ZOTS_LIGHTWALLETD`, `ZOTS_BIRTHDAY_HEIGHT`, and `ZOTS_DATA_DIR`. The source README warns this is experimental and unaudited; use testnet for development and demos (mainnet needs the explicit opt-in described under Security).

## Verify contract (until zots has a machine-readable mode)

**1. Validate the proof before spawning zots.** Reject with `400 invalid_proof` unless all of these hold:

- The top level has exactly the keys `version`, `hash`, `hash_algorithm`, `attestations`; each attestation has exactly `network`, `txid`, `block_height`, `block_time`, `memo_offset`. No unknown keys.
- `version === 1`; `hash_algorithm === "sha256"` (the browser hashes with SHA-256, so `blake3` is rejected).
- `hash` matches `^[0-9a-f]{64}$`.
- `attestations` has **exactly one** entry. Zero entries returns `pending` without spawning zots (the MVP never creates such proofs). More than one is rejected as `invalid_proof`: zots checks only the first, so any others would be shown unverified.
- `network` equals the server's configured network (`testnet` by default); `txid` matches `^[0-9a-f]{64}$`.
- `block_height` is an integer in `1..4294967295`, `block_time` an integer in `0..4294967295`, `memo_offset` an integer in `0..65535`. No floats, strings or negatives.
- No string contains control characters (C0, DEL, C1). The regexes above already exclude them; keep the check as a guard.

Then compare `hash` with the browser-computed hash and return `modified` on mismatch, without spawning zots. Otherwise write a **freshly serialized copy of the validated fields** (never the client's raw bytes) to a server-generated path in a per-request temp dir, run `zots verify <path>` without `--file`, then delete the temp dir.

**2. Capture output safely.** Use `execFile` with an args array, a timeout, `maxBuffer`, and `env: { ...process.env, NO_COLOR: "1" }`. Merge into the inherited environment, because zots needs `ZOTS_SEED`, `ZOTS_NETWORK` and the rest of its config. Never log, print or return the child environment, including in error messages. Capture stderr as well, for classification only. Decode both as UTF-8 and normalize `\r\n` to `\n`. Return `error` on a timeout, a kill, a `maxBuffer` overflow or other truncation, or a non-zero exit, except the single NotFound case in step 4.

**3. Strip escapes.** Remove OSC sequences (`ESC ] … BEL` or `ESC ] … ESC \`, which covers OSC 8 links) and CSI sequences (`ESC [ … final byte`). If any `ESC` or other control character apart from `\n` and `\t` remains, return `error`.

**4. Classify lines.** Compare each line after `trim()` against these exact strings:

- `valid`: exit 0, **exactly one** line equal to `✓ VALID TIMESTAMP (verified on-chain)`, **no** line starting with `✗`, no line containing `VERIFICATION FAILED`, and **no** line starting with `Reason:`.
- `not_found`: exit 0, exactly one line equal to `✗ VERIFICATION FAILED`, exactly one line starting with `Reason:`, that line equal to `Reason: Transaction not found on blockchain`, and no success line. **Or** exit code exactly 1, no verdict line on stdout (no `✓`, `✗`, `VERIFICATION FAILED` or `Reason:`), and exactly one stderr line starting with `Error:`, which starts with `Error: Failed to fetch transaction:` and contains `code: NotFound` (lightwalletd's gRPC status in tonic's Debug format). Any other non-zero exit is `error`.
- `cannot_verify` (non-valid): exit 0, exactly one line equal to `✗ VERIFICATION FAILED`, exactly one line starting with `Reason:`, that line equal to `Reason: Could not decrypt transaction outputs. This may be a transaction from a different wallet.`, and no success line. This is the expected result for a proof stamped by another wallet. See the issuer-server model below.
- `error` (non-valid): everything else, including `Transaction found but memo hash does not match`, `No attestations found`, an unknown reason, duplicate or contradictory lines, both a success and a failure line, a non-zero exit other than the NotFound fetch error, a timeout, or truncation.

Never show "Valid" for `pending`, `cannot_verify`, `error`, or any output that doesn't match the `valid` rule exactly. Exit code 0 on its own never means valid.

**5. Present the result honestly.** After zots says `valid`, `server/src/services/blockLookup.ts` asks lightwalletd (`GetTransaction`, then `GetBlock`) for the block the transaction is in. Show that height and time (`chain` in the response), and warn when the receipt differs (`receiptAgrees: false`). A transaction in the mempool or on a fork is `pending`, never `valid`. If the lookup gives no answer, show the receipt's values labelled **not verified**. The stamper writes the same chain values into new receipts (`blockVerified`). The lookup trusts lightwalletd and has been tested only against a synthetic local gRPC server so far; `npm run block-time -- <receipt>` runs it for real. The zots CLI itself checks only that the transaction exists and that its decrypted memo holds the hash. It does not check that the transaction was mined at that height or at that time, and `block_time` is the stamping server's wall-clock time.

**6. Never return raw CLI output.** API responses carry only the status and fields taken from the validated proof. Never include zots stdout or stderr in responses, error messages or the UI. Server logs may record the status and exit code, not the raw output.

**7. Test the parser against real output before relying on it.** The line formats above come from source reading only. Before `/api/verify` reports `valid`, `not_found` or `cannot_verify` to users, capture real `zots verify` output from this machine for each case that can be produced. Sanitize it: remove the proof path and any wallet, seed or key material. Commit it as a fixture with a Vitest parser test. Never invent or hand-write a "real output" fixture. Synthetic test inputs are fine for unit tests if they are clearly named as synthetic. **Current status (2026-12-19): real output captured** from zots 0.2.0 (zopentimestamps `nu8-upgrade` branch) on testnet for `valid`, `not_found` (fetch NotFound, exit 1), `cannot_verify` (another wallet) and memo mismatch (`error`), in `server/src/services/__fixtures__/realVerifyOutput.testnet.json` with `verifyOutput.real.test.ts`. zots 0.1.1 output on an NU8 network is not covered; 0.1.1 does not work there.

## API proposal

- `GET /api/health`: report backend status and, only if it can be queried safely and reliably, wallet sync/balance information. Never expose secrets or full environment values.
- `POST /api/stamp`: accept `{ "hash": "<64 lowercase hex>" }`, validate before spawning the CLI, create a job ID, and return `202` with `{ "jobId": "...", "status": "pending" }`.
- `GET /api/stamp/:id`: return `{ "jobId", "status", "proof?", "error?" }`; proof is returned only after confirmation and proof parsing succeed.
- `POST /api/verify`: accept the proof JSON and the browser-computed file hash. Follow the verify contract above. Statuses: `invalid_proof` (400), `modified`, `pending`, `valid`, `not_found`, `cannot_verify`, `error`. Only `valid` may be shown as "Valid", never on exit code 0 alone.

MVP verification model: the ProofStamp server is both the issuer and the verifier. On-chain verification only works for proofs stamped by this server's wallet, because the memo is decrypted with that seed. A holder checks a certificate by sending the proof and their file hash to the issuer's ProofStamp instance, which is "verify with the issuer's service", not trustless third-party verification. Say this in the UI and docs. Independent verification: our zots fork (`nu8-upgrade`) adds `zots verify <proof> --ufvk <UFVK>` (no seed, no wallet DB) and `zots wallet ufvk`. `/api/verify` accepts an optional `viewingKey` (validated by `shared/src/viewingKey.ts`, passed as `--ufvk`); that path needs only `ZOTS_BIN`. Real output is in `realVerifyOutputUfvk.testnet.json`. A valid result shows that the key's wallet stamped the file; the checker must trust that the key is the issuer's, and zots trusts lightwalletd. The testnet issuer key is published in `samples/issuer-testnet.ufvk` on purpose; never publish a key without the user's approval. The upstream zots 0.1.1/0.2.0 builds without `--ufvk` answer it with exit code 2, which classifies as `error`.

Keep job state in memory for the hackathon MVP and document that jobs disappear on restart. Do not accept user-supplied filesystem paths for proof output or proof input.

## Security and privacy rules

- Testnet only. zots (upstream and fork) uses `TEST_NETWORK` for every wallet operation and only labels the proof with `ZOTS_NETWORK`, so `ZOTS_NETWORK=mainnet` refuses startup unless `PROOFSTAMP_SIMULATE=true` (plus `PROOFSTAMP_ALLOW_MAINNET=true`); any other value refuses startup. The runner passes the configured network to zots as `ZOTS_NETWORK`, and proofs for another network are `invalid_proof`. Development and demos stay on testnet.
- Simulation mode (`PROOFSTAMP_SIMULATE=true`, off by default) swaps the zots binary for the in-process fake in `server/src/services/simulatedZots.ts`. It spawns nothing and uses no wallet. Every stamp and verify response carries `simulated: true`, and simulated txids start with `5151515151515151`. The UI shows a Demo mode badge in the header next to the network, a simulated valid reads "Valid (simulated)", and receipts download as `*.SIMULATED.zots`. Simulated output is ours, so it bypasses the live-verify gate; it never counts as the real-output fixture of verify contract step 7.
- Never print, log, return, commit, or include `ZOTS_SEED` or keys in errors, diagnostics, screenshots, or test fixtures.
- Keep `.env` ignored; commit only `.env.example` with variable names and safe placeholder values. Never read `.env` into agent context.
- `.claude/settings.json` denies the Read tool on secret env filenames (`.env`, `.env.local`, `.env.development`, `.env.production`, `.env.prod`, `.env.test`, `.env.staging`, `.env.backup`, `.env.bak`, `.env.old`, `.env.save`, `.env.*.local`, `.env.*.bak`, `.env.*.backup`), both at the root and in subfolders. `.env.example` stays readable. These rules do **not** stop shell commands from reading files. Never use Bash or PowerShell (`cat`, `type`, `Get-Content`, `env`, `printenv`, `set`, `Get-ChildItem Env:`, `$env:…`) to print env files or environment values.
- Invoke the binary with Node `child_process.execFile` and an argument array. Never use a shell command string or interpolate user input into a command.
- Resolve the binary from `ZOTS_BIN`. Set an execution timeout appropriate for the observed stamp wait and cap output size.
- Do not upload file contents. Hash with browser Web Crypto and send only the digest.
- Validate all API inputs and proof JSON. Treat CLI output as untrusted input.
- Do not claim privacy properties that the current CLI cannot provide. Its verify implementation decrypts shielded memos with the wallet seed used to stamp, so a verifier using another issuer's proof may not be able to verify it with an unrelated wallet.

## Commands

The currently installed CLI is available on PATH as `zots`. Check help with:

```powershell
zots --version
zots --help
zots stamp --help
zots verify --help
zots wallet --help
```

To rebuild the upstream source checkout after Rust 1.88+ is installed:

```powershell
Set-Location .\zopentimestamps
cargo build --release -p zots-cli
.\target\release\zots.exe --help
.\target\release\zots.exe stamp --help
.\target\release\zots.exe verify --help
```

ProofStamp scripts (run from the repository root):

```powershell
npm install
npm test               # Vitest: shared/ and server/ tests
npm run block-time -- samples/proofstamp-test.txt.zots   # real block and time of a receipt, no zots or seed
npm run build          # tsc for server + shared, then tsc check and Vite build for the client
npm run dev:server     # API on 127.0.0.1:8787, loads .env if present
npm run dev:client     # Vite on :5173, proxies /api to the server
npm start              # built server; also serves dist/client
```

Live verification gate: `PROOFSTAMP_ENABLE_LIVE_VERIFY` defaults to off, and `/api/verify` then returns `verification_not_ready` without running zots. Set it to exactly `true` only after verify contract step 7 is done: real output captured, sanitized, committed as a fixture under `server/src/services/__fixtures__/` with "real" in its name, and covered by a passing parser test. That is done for zots 0.2.0 (`realVerifyOutput.testnet.json`); the other fixtures there are synthetic.

Do not claim tests passed unless they were run and their result was observed.

Demo mode: `npm run build`, then start with `PROOFSTAMP_SIMULATE=true` (`$env:PROOFSTAMP_SIMULATE="true"; npm start` in PowerShell). The fake zots needs no `ZOTS_BIN` or seed and never spawns the binary. Vitest 5.1.2 on this machine occasionally fails every suite at startup ("failed to find the current suite") before any test runs; rerun before concluding anything, and report both runs.
