# ProofStamp

**Record a document's fingerprint on Zcash testnet and check it later, without showing the document to anyone.**

ProofStamp lets you timestamp a file on **Zcash testnet** and check the receipt later. Your browser computes the file's SHA-256 fingerprint. ProofStamp writes that fingerprint into the encrypted memo of a shielded Zcash transaction, and you keep a small `.zots` receipt. Anyone holding the original file and the receipt can check locally that the file still matches. Confirming the transaction on-chain goes through the ProofStamp server that issued the receipt (see [Status and limitations](#status-and-limitations)).

The file never leaves your device. Only its 64-character fingerprint is sent.

> Built for the Zcash Build Weekend hackathon, **Records & Verification** track. ProofStamp is a web front end for [zOpenTimestamps](https://github.com/AbdelStark/zopentimestamps) (`zots`), which it uses as a CLI instead of reimplementing any Zcash transaction code.

---

## Contents

- [Why](#why)
- [How it works](#how-it-works)
- [How it uses Zcash](#how-it-uses-zcash)
- [Privacy and security](#privacy-and-security)
- [Status and limitations](#status-and-limitations)
- [Quick start](#quick-start)
- [Using the app](#using-the-app)
- [Configuration](#configuration)
- [API](#api)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Roadmap](#roadmap)
- [Credits](#credits)

## Why

Diplomas, contracts, research data, invoices and audit logs often need a durable answer to *"did this exact document exist by then, and is it unchanged?"* The usual answers are not great:

- A trusted notary or service that can read your document, or at least sees who is stamping what.
- A public-blockchain timestamp that puts your fingerprint and your activity on a fully transparent ledger.

ProofStamp keeps the document private and puts the commitment inside a **shielded** Zcash transaction. The fingerprint (in the encrypted memo), the sender and the amount are not visible on-chain. The existence, timing and fee of the transaction still are.

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant S as ProofStamp server
    participant Z as zots CLI
    participant C as Zcash testnet

    Note over B: Stamp
    B->>B: SHA-256(file) with Web Crypto
    B->>S: POST /api/stamp { hash }
    S-->>B: 202 { jobId }
    S->>Z: zots stamp --hash HASH --output TEMP_FILE
    Z->>C: shielded self-send, memo = magic + hash
    Z-->>S: .zots proof file (after the chain tip advances)
    S->>S: strict validation of the proof
    B->>S: GET /api/stamp/:id (polling)
    S-->>B: validated .zots receipt (download)

    Note over B: Check
    B->>B: SHA-256(file), compare with receipt hash
    alt fingerprints differ
        B-->>B: Modified (no server call)
    else fingerprints match
        B->>S: POST /api/verify { proof, fileHash }
        S->>Z: zots verify TEMP_COPY (validated fields only)
        Z->>C: fetch tx, decrypt memo, compare hash
        S-->>B: status only (valid / not_found / ...)
    end
```

A receipt is a small JSON file:

```json
{
  "version": 1,
  "hash": "<64-hex SHA-256 of your file>",
  "hash_algorithm": "sha256",
  "attestations": [
    {
      "network": "testnet",
      "txid": "<64-hex transaction id>",
      "block_height": 3000000,
      "block_time": 1766138400,
      "memo_offset": 0
    }
  ]
}
```

## How it uses Zcash

From the zots 0.1.1 source:

- **Shielded self-send.** Each stamp is a transaction from the server's wallet to its own address, for 0.0001 TAZ (10,000 zatoshis) plus the ZIP-317 fee, with change going to the Orchard pool. The wallet needs shielded (Sapling or Orchard) testnet funds.
- **The memo carries the commitment.** The 512-byte encrypted memo holds an 8-byte magic header (`\0zOTS\0\0\x01`), the 32-byte SHA-256 digest, and zero padding.
- **Verification decrypts the memo.** `zots verify` fetches the transaction from lightwalletd, decrypts its outputs with the wallet's viewing key (derived from its seed), and checks that a memo contains the expected digest.
- **Light client.** zots syncs through a lightwalletd server, so no full node is needed.

So the memo's contents cannot be read on-chain: only a holder of the wallet's keys can decrypt them. The fact that a shielded transaction was made, and when, is public. The receipt you share contains the txid and the fingerprint, so share it only with people who should be able to check the document.

## Privacy and security

| Property | How |
|---|---|
| The document never leaves the device | Hashing happens in the browser with `crypto.subtle.digest`. Requests carry only `{ hash }` or `{ proof, fileHash }`, with a 32 KB body limit |
| The fingerprint is not readable on-chain | It sits in an encrypted shielded memo. Compare a transparent `OP_RETURN` timestamp, where anyone can read it. The transaction itself is still visible |
| Testnet only | The server refuses to start unless `ZOTS_NETWORK` is `testnet` or unset, and always passes `ZOTS_NETWORK=testnet` to zots |
| Secrets stay secret | `ZOTS_SEED` is passed through to zots and never logged, returned or included in errors. `/api/health` reports only *whether* a seed is set |
| Safe process execution | zots is run with `execFile` and an argument array, never through a shell, with timeouts and an output cap. Inputs are validated before anything is spawned, and file paths are always generated by the server |
| Untrusted CLI output | Raw zots output is never logged or sent to the browser. Results are classified against exact, documented lines, and anything unexpected becomes `error` |
| Strict receipts | Receipts must have exact keys, version 1, `sha256`, testnet, hex ids, integer ranges and exactly one attestation. Only the validated fields are passed to zots |
| Browser hardening | A strict Content Security Policy (`'self'` only), `nosniff`, `no-referrer` and `frame-ancestors 'none'`. No external fonts, scripts or trackers |

## Status and limitations

ProofStamp is a hackathon prototype on an experimental, unaudited CLI. These limits are deliberate and are disclosed in the UI as well.

| Area | State |
|---|---|
| In-browser hashing, receipt validation, Modified detection | Working and unit-tested |
| Stamp API, job polling, receipt download | Implemented and tested against a simulated zots. **Not yet run end to end on testnet** |
| On-chain checking | **Off by default (fail-closed).** The API answers `verification_not_ready` until real `zots verify` output has been captured, sanitized and covered by a parser test |

Things a receipt does **not** prove today:

- **Checking goes through the issuer.** The memo can be decrypted only with the stamping wallet's keys, so a receipt is confirmed by the ProofStamp server that issued it. This is not trustless verification by an unrelated wallet. Publishing a viewing key would allow independent checks, but zots 0.1.1 has no command to export one.
- **Height and time are as recorded.** zots 0.1.1 waits until the chain tip advances, then writes that height and the server's wall-clock time into the receipt. `zots verify` does not check them afterwards, so the UI shows them as *"recorded in proof (not verified by zots)"*.
- **Exit code 0 is not success.** `zots verify` prints human-readable text and returns 0 for several failures. ProofStamp therefore reports `valid` only for the exact success line with nothing contradicting it.
- **Jobs are in memory.** Stamp jobs are lost on restart. Stamps run one at a time, with at most three active jobs, and each takes about five minutes plus wallet sync.

## Quick start

Requirements: **Node.js 22+**. Stamping also needs the `zots` binary (0.1.1) and a **testnet** wallet with shielded funds.

```bash
git clone https://github.com/AlikhanZoldik/ProofStamp.git
cd ProofStamp
npm install

npm run dev:server   # API on http://127.0.0.1:8787
npm run dev:client   # UI  on http://localhost:5173  (proxies /api)
```

Open http://localhost:5173. Without configuration the app still runs: fingerprinting and receipt checks work, and stamping is disabled with an explanation.

To enable stamping, create `.env` from the template and fill it in. Never commit `.env`:

```bash
cp .env.example .env
```

Production build, which serves the UI and API on one port:

```bash
npm run build
npm start            # http://127.0.0.1:8787
```

Installing zots: see the [zOpenTimestamps README](https://github.com/AbdelStark/zopentimestamps). Fund the wallet from a testnet faucet using the address from `zots wallet address`, then wait until `zots wallet balance` shows shielded funds.

## Using the app

**Stamp a document**

1. Choose a file (up to 200 MB). Its SHA-256 fingerprint appears, grouped for comparing by eye.
2. Select **Stamp on testnet**. The page shows progress while zots sends the transaction and waits for the chain tip to advance, usually about five minutes.
3. Select **Download .zots receipt** and keep it with the document. You need both to check it later.

**Check a receipt**

1. Choose the document and its `.zots` receipt. The receipt is validated in the browser, and problems are listed in plain language.
2. The two fingerprints are shown side by side. If they differ, the result is **Modified**, and nothing is sent to the server.
3. If they match, **Check proof** asks the issuing server. Possible results:

| Result | Meaning |
|---|---|
| Valid | zots found the fingerprint in the transaction's memo. Height and time are shown as recorded in the receipt |
| Modified | The file is not the one that was stamped |
| Pending | The receipt has no attestation, so it was never confirmed |
| Fingerprint matches, on-chain check not available | Live checking is switched off on this server (the current default) |
| Not found | The receipt's transaction is not on testnet |
| Cannot check on this server | This server's wallet cannot decrypt the transaction. Check it with the ProofStamp server that issued it |
| No clear result | Anything else. The receipt is **not** confirmed |

## Configuration

All settings come from environment variables. `.env.example` lists them with empty or safe values.

| Variable | Default | Purpose |
|---|---|---|
| `ZOTS_BIN` | none | Absolute path to the `zots` binary |
| `ZOTS_SEED` | none | Testnet wallet seed, read by zots. **Secret:** never commit, log or share it |
| `ZOTS_NETWORK` | `testnet` | Must be `testnet` or unset. Anything else stops the server |
| `ZOTS_LIGHTWALLETD`, `ZOTS_BIRTHDAY_HEIGHT`, `ZOTS_DATA_DIR` | zots defaults | Passed through to zots |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Server bind address |
| `PROOFSTAMP_ENABLE_LIVE_VERIFY` | `false` | `true` turns on on-chain checking. Enable it only after real verify output has been captured and tested (see `CLAUDE.md`, verify contract step 7) |

## API

| Method and path | Body | Response |
|---|---|---|
| `GET /api/health` | none | `{ status, network, zotsBinaryFound, seedConfigured, stampReady, liveVerifyEnabled }`. Booleans only, no values or paths |
| `POST /api/stamp` | `{ "hash": "<64 lowercase hex>" }` | `202 { jobId, status: "pending" }`; `400` invalid input; `429` busy; `503` not configured |
| `GET /api/stamp/:id` | none | `{ jobId, status, proof?, error? }`. Statuses are `pending`, `running`, `succeeded` and `failed`. `proof` appears only after validation |
| `POST /api/verify` | `{ "proof": { … }, "fileHash": "<64 lowercase hex>" }` | `{ status, message, recorded?, errors? }` |

`/api/verify` statuses are `invalid_proof` (HTTP 400), `modified`, `pending`, `verification_not_ready`, `valid`, `not_found`, `cannot_verify` and `error`. `recorded` (network, txid, height, time) is included only for `valid`. A malformed body or hash gets `400 { error, message }` instead.

Example:

```bash
curl -s -X POST http://127.0.0.1:8787/api/stamp \
  -H 'content-type: application/json' \
  -d '{"hash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}'
```

## Project structure

```text
shared/src/        validation of hashes and .zots receipts, API types (used by server and client)
server/src/
  config.ts        environment parsing, testnet guard, live-verify gate
  routes/api.ts    the four endpoints
  jobs/            in-memory stamp jobs, one-at-a-time zots queue
  services/        zotsRunner (execFile), stamp, verify, verifyOutput (classification)
  validation/      request-body checks
client/src/
  components/      Stamp and Check panels, file fields, fingerprint display
  lib/             Web Crypto hashing, API client, formatting
```

Stack: Node.js, TypeScript, Express 5, React 19, Vite and Vitest. No database, no auth service, no external services beyond lightwalletd, which zots uses.

## Testing

```bash
npm test            # Vitest: validation, verify-output classification, config, stamp flow, API
npm run build       # type-checks server and client, builds the UI
```

The tests never run zots. They use a fake process runner, so they need no wallet or network.

The `zots verify` output fixtures in `server/src/services/__fixtures__/` are **synthetic**. They were written from the zots source and not captured from a real run. A sanitized real capture is required before live checking is enabled.

## Roadmap

1. Run a real testnet stamp end to end, capture sanitized `zots verify` output, add it as a fixture test, then enable live checking.
2. **Batch stamping:** build a Merkle tree of many file hashes in the browser and stamp only the root. Each file gets its Merkle path plus the root's receipt, so one transaction covers many documents.
3. **Certificates demo:** an issuer stamps a batch of diplomas, and each holder checks their own.
4. Verification by third parties without the issuer's server, once zots can export a viewing key.

## Credits

- [zOpenTimestamps](https://github.com/AbdelStark/zopentimestamps) by AbdelStark (MIT), used as an external CLI and not vendored.
- Built for the Zcash Build Weekend.
