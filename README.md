# ProofStamp

**▶ Demo video:** [watch on YouTube](https://www.youtube.com/watch?v=Y4GSvOAT2eU)

**▶ Demo site (simulation only):** [proofstamp-demo.onrender.com](https://proofstamp-demo.onrender.com/). It does **not** write to or read from Zcash: a fake zots inside the server answers, no transaction is sent, nothing is checked on-chain, and every result says *simulated*. The free instance sleeps when idle, so the first load can take about a minute.

## Why

On 4 August 2026 Kazakhstan's Ministry of Science and Higher Education reported 46 fake diplomas and 20 websites that made them ([zakon.kz](https://www.zakon.kz/obshestvo/6526954-46-poddelnykh-diplomov-i-20-saytov-v-minnauki-rk-sdelali-vazhnoe-zayavlenie.html)). If a university stamps each diploma it issues, an employer can check a diploma file and its receipt with the university's ProofStamp server or viewing key: *Valid* means that wallet stamped this exact file, *Modified* means it was changed. ProofStamp adds to the state's own diploma checks; it does not replace them.

ProofStamp timestamps a document on Zcash **testnet** without uploading it. Your browser computes the file's SHA-256 fingerprint; ProofStamp has the zots CLI put that fingerprint into the encrypted memo of a shielded Zcash transaction and gives you a small receipt. Later, the same file and receipt check as **Valid**, and any edited copy as **Modified**. A receipt is checked on the issuer's ProofStamp server, or by anyone holding the issuer's viewing key (with any ProofStamp server or the zots CLI).

Built for **Zcash Build Weekend**, track **Records & Verification**, around the [zOpenTimestamps](https://github.com/AbdelStark/zopentimestamps) CLI (`zots`) by AbdelStark. It calls the CLI rather than reimplementing any Zcash transaction code.

## Judge quick start (five minutes)

**1. What the demo site shows.** A simulation of the whole flow, marked *simulated* in the header (**Demo mode**), on every result and in receipt file names (`*.SIMULATED.zots`). It is useful for trying the interface; it proves nothing about Zcash. The real testnet runs are below.

**2. A real testnet proof, and how to check it yourself.**

| | |
|---|---|
| Transaction | [`26b5dc2ec788d1c1173ea15107bb0ac9cf9f647814a8a8854dd6e76cabc23516`](https://blockexplorer.one/zcash/testnet/tx/26b5dc2ec788d1c1173ea15107bb0ac9cf9f647814a8a8854dd6e76cabc23516) (block explorer) |
| Block | 4762440, as recorded in the receipt; the explorer showed the transaction in that block on 2026-12-19 |
| Network | testnet, after NU8, stamped with zots 0.2.0 on 2026-12-19 |
| File and receipt | [`samples/proofstamp-test.txt`](samples/proofstamp-test.txt) and [`samples/proofstamp-test.txt.zots`](samples/proofstamp-test.txt.zots) |

**Ready-made zots for Windows x86_64** (built from our fork, branch `nu8-upgrade`, commit `e7518a0`; needs the Microsoft Visual C++ Redistributable, `VCRUNTIME140.dll`). On Linux or macOS, [build it from the fork](#3-real-stamping-on-testnet). The exe is not code-signed, so Windows SmartScreen may warn on first run. Save it into your clone of this repository and run the commands below there, in **Git Bash** (`"$(cat …)"` is Bash syntax, not PowerShell):

```bash
# 1. Download zots-0.2.0-nu8-windows-x86_64.exe into the clone folder from
#    https://github.com/AlikhanZoldik/zopentimestamps/releases/tag/zots-0.2.0-nu8
# 2. Check its SHA-256: this must print "OK"
echo "49187ffb7da82be15f5662cc0f023564e005884a9dd854e1202f6f3e638696a1  zots-0.2.0-nu8-windows-x86_64.exe" | sha256sum -c
# 3. Verify the real receipt with the issuer's published viewing key (no seed, no wallet, no .env)
./zots-0.2.0-nu8-windows-x86_64.exe verify samples/proofstamp-test.txt.zots --file samples/proofstamp-test.txt --ufvk "$(cat samples/issuer-testnet.ufvk)"
# → ✓ Hash matches original file … Key: issuer viewing key (no seed) … ✓ VALID TIMESTAMP (verified on-chain)
```

With zots built from [our fork](#3-real-stamping-on-testnet) yourself, the same check is:

```bash
zots verify samples/proofstamp-test.txt.zots --file samples/proofstamp-test.txt --ufvk "$(cat samples/issuer-testnet.ufvk)"
# → ✓ Hash matches original file … Key: issuer viewing key (no seed) … ✓ VALID TIMESTAMP (verified on-chain)
```

[`samples/issuer-testnet.ufvk`](samples/issuer-testnet.ufvk) is the viewing key of the **testnet** wallet that made the stamp, published on purpose ([Check it yourself](#check-it-yourself)). The real output of `zots verify --ufvk` on this receipt (without `--file`) is kept as a test fixture, [`realVerifyOutputUfvk.testnet.json`](server/src/services/__fixtures__/realVerifyOutputUfvk.testnet.json); the `--file` line was seen in a live run and is not in the fixture. Without zots you can still check two things: the explorer link shows the transaction exists (blockexplorer.one keeps only the last 14 days of testnet, so the link may stop working in early January 2027), and `sha256sum samples/proofstamp-test.txt` prints `b1d2d764…ff990587`, the `hash` in the receipt.

**3. The main scenario: Valid, then Modified.** On the [demo site](https://proofstamp-demo.onrender.com/) (simulated), or locally ([Run the demo locally](#run-the-demo-locally)):

1. **Stamp a document** → choose [`samples/proofstamp-test.txt`](samples/proofstamp-test.txt) → **Stamp (simulated)** → **Download** the receipt.
2. **Check a receipt** → drop the same file and that receipt → **Valid (simulated)**.
3. Same receipt with [`samples/proofstamp-test-edited.txt`](samples/proofstamp-test-edited.txt) → **Modified** (decided in the browser).

The real version of step 2, on the issuer's testnet server, is the screenshot below. The real receipt in `samples/` does not read Valid on the demo site: the fake chain only knows its own stamps, so it reads *Not found (simulated)*.

**4. Batch example.** Four certificates in [`samples/batch/`](samples/batch) were stamped in **one** real testnet transaction (txid [`7fb10f58…0fabca`](https://blockexplorer.one/zcash/testnet/tx/7fb10f58913a295b79e18dd21ad272e53a1a3a825b94225f335f8e436f0fabca), block 4765146 as recorded), each with its own receipt (`certificate-N.txt.proofstamp.json`); see [Status](#status). On the demo site, choose 2 to 64 files at once to try a simulated batch.

**5. What it does not prove** (details in [Limitations](#limitations) and the [threat model](#threat-model)):

- **Testnet only.** zots supports only testnet; ProofStamp refuses to start on mainnet outside demo mode.
- **You trust the issuer's key or server.** A check needs the issuer's server or its viewing key; a Valid result shows that *that* wallet stamped the file. zots also trusts the lightwalletd server it asks.
- **Time as good as the block.** The date shown is that of the block holding the transaction, read from the chain at every check; if lightwalletd does not answer, the receipt's own date is shown, labelled *not verified*. A miner sets a block's timestamp, and it can be off by up to about two hours; ProofStamp trusts the lightwalletd server for it.
- **Existence, not truth.** A receipt shows the file existed unchanged by the stamp, not that its content is true or who wrote it.

![The check page on Zcash testnet with zots 0.2.0: the sample file and its receipt read "Valid", with block height 4762440, the transaction ID and a QR code to share the check](docs/screenshot-real-valid.png)

*A real check, not demo mode: `samples/proofstamp-test.txt` with its receipt, checked on-chain by zots 0.2.0 on the issuer's server (Zcash testnet, 2026-12-19). The screenshot predates the block check: height and time are now read from the chain ([Block time](#block-time-from-the-chain)).*

---

## Status

What has actually been run, on Zcash **testnet**, on 2026-12-19 and 2026-12-20:

| What | Result |
|---|---|
| Stamp through the web UI | txid [`0b6ff3f6…724bd`](https://blockexplorer.one/zcash/testnet/tx/0b6ff3f6d2b4f9fee9f154fb6f36c959801dae85fffe6bc7adf2072b066724bd), block 4762698 as recorded in the receipt. The browser hashed the file, the server ran zots, and the receipt was downloaded from the UI |
| Check through the web UI | With that receipt, both as the downloaded `.zots` file and through its check link: the same file gives **Valid** (checked on-chain by zots), an edited copy gives **Modified** |
| Stamp and check with the zots CLI | txid [`26b5dc2e…c23516`](https://blockexplorer.one/zcash/testnet/tx/26b5dc2ec788d1c1173ea15107bb0ac9cf9f647814a8a8854dd6e76cabc23516), block 4762440 as recorded; `zots verify` reports it valid. In the UI, with the files in [`samples/`](samples): the stamped file gives **Valid**, the edited copy **Modified** (screenshot above) |
| Independent of zots | The public explorer linked above shows both transactions confirmed, in the same blocks as their receipts record (checked 2026-12-19). It shows only that a shielded transaction exists: the memo stays encrypted. That explorer keeps the last 14 days of testnet transactions |
| Output parser | Confirmed against real `zots verify` output for four cases (valid, unknown txid, another wallet, wrong hash), with the wallet's seed and with only its viewing key, kept as test fixtures |
| zots version | 0.2.0, our NU8 port of zOpenTimestamps: [AlikhanZoldik/zopentimestamps, branch `nu8-upgrade`](https://github.com/AlikhanZoldik/zopentimestamps/tree/nu8-upgrade). zots 0.1.1 does not work on today's network; see [Known limitations](#known-limitations-zots-and-nu8) |
| Independent check | `zots verify --ufvk` with the issuer wallet's viewing key, on a machine with no seed and no `.env`: **Valid** for the real receipt; another wallet's key gives *Key does not match*. The same through a ProofStamp server started with no seed, in the browser ("Check with a viewing key") and the API |
| Batch stamp (Merkle tree), verified on testnet | 4 files in **one transaction**, through the ProofStamp server's batch API on 2026-12-20: txid [`7fb10f58…0fabca`](https://blockexplorer.one/zcash/testnet/tx/7fb10f58913a295b79e18dd21ad272e53a1a3a825b94225f335f8e436f0fabca), block 4765146 as recorded in the receipts. Each of the 4 receipts checks **Valid** on-chain, both with the server's wallet and with only the issuer's viewing key; another certificate's file with a receipt, or an edited file, gives **Modified**. Files and receipts: [`samples/batch/`](samples/batch) |
| Not run | Mainnet (zots supports only testnet, see [Limitations](#limitations)) |

These are three stamps (two single, one batch) from one wallet, checked by the server that issued them and with only that wallet's viewing key. That is the model ProofStamp offers; see [the trade-off](#what-makes-it-different).

## Check it yourself

No wallet, no seed, and not our server: zots asks a public lightwalletd server for the transaction. The issuer's **viewing key** lets zots decrypt the memo; it can read that wallet's transactions but cannot spend.

**With the zots CLI** (build it from [our fork](#3-real-stamping-on-testnet)):

```bash
zots verify samples/proofstamp-test.txt.zots --file samples/proofstamp-test.txt --ufvk "$(cat samples/issuer-testnet.ufvk)"
```

Expect `✓ Hash matches original file`, `Key: issuer viewing key (no seed)` and `✓ VALID TIMESTAMP (verified on-chain)`. Try `samples/proofstamp-test-edited.txt` instead: *Hash does NOT match original file*.

**In the browser**: on any ProofStamp server (your own, started with only `ZOTS_BIN` and `PROOFSTAMP_ENABLE_LIVE_VERIFY=true`, no seed), open **Check with a viewing key**, drop the file and the receipt, and paste the key.

The key in [`samples/issuer-testnet.ufvk`](samples/issuer-testnet.ufvk) belongs to the **testnet** wallet that stamped the samples. It is published for this demo on purpose: anyone can read that wallet's testnet history with it. A real issuer would decide whether to publish its key, knowing it reveals every fingerprint that wallet has stamped.

The server passes the key to zots as a command-line argument (never logged or returned), so other users of that machine could see it in the process list while the check runs; that is fine for a published key, not for a private one.

In demo mode, the same tab offers a made-up demo issuer key (*Valid (simulated)*); any other key reads *Key does not match (simulated)*.

## Run the demo locally

You need **Node.js 22 or later** and Git. Demo mode needs no wallet, no zots binary and no seed: a fake zots inside the server answers instead, and every result says so.

```bash
git clone https://github.com/AlikhanZoldik/ProofStamp.git
cd ProofStamp
npm install
npm run build
PROOFSTAMP_SIMULATE=true npm start        # Windows PowerShell: $env:PROOFSTAMP_SIMULATE="true"; npm start
```

Open http://127.0.0.1:8787 (the header shows a **Demo mode** badge), then:

1. **Stamp a document** → choose `samples/proofstamp-test.txt` → **Stamp (simulated)** → after a few seconds, **Download proofstamp-test.txt.SIMULATED.zots**.
2. **Check a receipt** → drag the same file and the receipt you downloaded onto the two drop areas (or click them to choose) → **Check the receipt** → **Valid (simulated)**.
3. Same receipt, but choose `samples/proofstamp-test-edited.txt` (one character differs) → **Modified**. This comparison happens in the browser.
4. Optional: after a *Valid* result, **Open check page** (or scan its QR code) and choose the file again; the receipt is filled in from the link.

What the files in [`samples/`](samples) are:

| File | What it is |
|---|---|
| `proofstamp-test.txt` | The file of the real CLI stamp in [Status](#status) |
| `proofstamp-test.txt.zots` | Its real receipt (txid `26b5dc2e…c23516`, testnet) |
| `proofstamp-test-edited.txt` | The same file with its date changed: always *Modified* against that receipt |
| `batch/certificate-1.txt` … `certificate-4.txt` | Four sample certificates stamped together in one real testnet transaction (txid `7fb10f58…0fabca`) |
| `batch/certificate-N.txt.proofstamp.json` | Each certificate's batch receipt: its Merkle path to the stamped root, plus the zots proof of the root |
| `issuer-testnet.ufvk` | The viewing key of the testnet wallet that stamped all samples, for [Check it yourself](#check-it-yourself) |

The real receipt reads *Valid* on the issuer's server, the one whose wallet stamped it (screenshot at the top), and anywhere with the issuer's viewing key ([Check it yourself](#check-it-yourself)). On your own server, without the key, it cannot: in demo mode it reads *Not found (simulated)*, because the fake chain knows only its own stamps; with your own zots wallet it reads *Wrong issuer*, because only the stamping wallet can decrypt the memo; with on-chain checking off it reads *Not checked on-chain*. The edited copy reads *Modified* everywhere.

To stamp for real on testnet, see [Real stamping on testnet](#3-real-stamping-on-testnet).

## Contents

- [Judge quick start](#judge-quick-start-five-minutes)
- [Status](#status)
- [Check it yourself](#check-it-yourself)
- [Run the demo locally](#run-the-demo-locally)
- [Why](#why)
- [The problem](#the-problem)
- [What makes it different](#what-makes-it-different)
- [Use case: certificates and diplomas](#use-case-certificates-and-diplomas)
- [How it works](#how-it-works)
- [Run it](#run-it)
- [Privacy](#privacy)
- [Threat model](#threat-model)
- [Limitations](#limitations)
- [Known limitations: zots and NU8](#known-limitations-zots-and-nu8)
- [Configuration](#configuration)
- [API](#api)
- [Project structure and tests](#project-structure-and-tests)
- [What was written with AI](#what-was-written-with-ai)
- [Roadmap](#roadmap)
- [Team](#team)
- [Credits](#credits)

## The problem

Diplomas, contracts, research data and audit logs often need an answer to *"did this exact file exist by then, and is it unchanged?"* The usual answers each give something away:

- A notary or timestamping service sees the document, or at least who stamps what and when.
- A public-chain timestamp (for example an `OP_RETURN` commitment) puts the fingerprint and the stamper's activity on a fully transparent ledger.

ProofStamp keeps the document on the user's device and puts only the fingerprint on-chain, inside an encrypted shielded memo. The memo's contents, the sender and the amount are not readable on-chain. That a transaction happened, when, and its fee, still are.

## What makes it different

- **Checkable without the issuer.** With the issuer's viewing key, anyone checks a receipt with `zots verify --ufvk` or on any ProofStamp server, with no seed and no access to the issuer's server. We added this to zots and tested it on testnet ([Check it yourself](#check-it-yourself)). Trust a key only if it comes from the issuer, for example from its official site.
- **Many documents, one transaction.** Choose up to 64 files and they share one stamp and one fee: the server builds a Merkle tree over their fingerprints (RFC 6962 domain separation) and stamps only the root. Each file gets its own receipt, which reveals only sibling hashes, never the other files or their names. A university can stamp a whole graduating class at once. **Verified on testnet**: 4 files in one transaction, each receipt checked Valid on-chain ([Status](#status)). [Details](#batch-stamping-many-files-one-transaction).
- **Receipts that open from a link or a QR code.** Every receipt comes with a check link and a QR code. The person checking opens it, chooses the document, and reads the result: no account, nothing to install. The receipt travels in the URL fragment, which browsers never send to the server. [Details](#check-links-and-qr-codes).
- **A real stamp on today's network.** zots 0.1.1 does not work since NU8. We ported it, stamped on testnet with the CLI and through the web UI, and checked both on-chain ([Status](#status)). The parser that reads zots output is tested against that real output.
- **An open zots fork anyone can build.** The NU8 port is public at [AlikhanZoldik/zopentimestamps, branch `nu8-upgrade`](https://github.com/AlikhanZoldik/zopentimestamps/tree/nu8-upgrade), under the original MIT licence and authorship, with [build steps](#3-real-stamping-on-testnet) for Windows, Linux and macOS.
- **The fingerprint does not reveal the document, and is not public on-chain.** Only a SHA-256 hash leaves the browser, and on-chain it sits in an encrypted shielded memo rather than a transparent `OP_RETURN`. Holders of the issuer's viewing key can read it. (A short or predictable document can still be guessed by someone holding its receipt; see [Limitations](#limitations).)
- **Built on open source, in the spirit of OpenTimestamps.** ProofStamp wraps AbdelStark's open-source [zOpenTimestamps](https://github.com/AbdelStark/zopentimestamps) CLI, which takes its idea from OpenTimestamps. Its `.zots` receipt is its own JSON format: it is not compatible with OpenTimestamps `.ots` files or calendars.

Compared with the usual ways to timestamp a document:

| | Upload-based timestamping and e-notary services | Public-chain timestamps (for example OpenTimestamps on Bitcoin) | ProofStamp |
|---|---|---|---|
| Where the file goes | Often uploaded to the service | Hashed locally | Hashed in the browser with Web Crypto, never uploaded |
| What the chain shows | Usually no chain, or a public hash | A Merkle root in a transparent Bitcoin transaction | A shielded Zcash transaction. Memo, sender and amount are encrypted; that a transaction happened, when, and its fee are visible |
| Who sees the fingerprint | The service | Calendar servers receive a hash combined with a random nonce, not the fingerprint itself | The issuer's ProofStamp server |
| What it is for | Any file | Any file | Any file: a general tool, not a registry built for one kind of record (such as tenders or bounties) |
| What a checker needs | Often an account with the service | The `.ots` file and a client tool | A browser: open the check link, or drop the file and the receipt. No account, nothing to install |
| Many files at once | Varies | Yes, by aggregation | Yes, up to 64 files in one transaction with one receipt each |
| Who can check | The service | Anyone, independently | Anyone holding the issuer's viewing key, on any ProofStamp server or with the zots CLI; without the key, only the issuer's server |

The trade-off is in the last two rows. The encrypted memo keeps the fingerprint off a public ledger, so a checker needs either the issuer's server or the issuer's viewing key. Whoever holds that key can read every memo of that wallet, that is every fingerprint it ever stamped (not the documents). An issuer decides who gets it: publishing it makes checks independent and makes its fingerprints readable to everyone.

## Use case: certificates and diplomas

The app has a **Certificates** tab that walks through this scenario.

**The issuer**, for example a university:

1. Produces the final PDF of each certificate. Any later edit, even re-saving, changes its fingerprint.
2. Stamps the PDFs on its own ProofStamp server, one at a time or the whole class in one transaction ([batch stamping](#batch-stamping-many-files-one-transaction)). Only fingerprints leave the registrar's computer.
3. Sends each graduate the PDF together with its receipt.
4. Publishes the address of its ProofStamp server, for example on its official verification page.

**The holder or an employer:**

1. Gets the PDF and the receipt from the graduate.
2. Opens the issuer's ProofStamp server and chooses **Check a receipt**.
3. Drops both files. The PDF is fingerprinted in the browser.
4. Reads a large result: **Valid** (the issuer's wallet stamped exactly this file), **Modified** (not the file that was stamped), **Not found** (the receipt points to no known transaction) or **Error** (no clear answer, so not confirmed).

What this does not tell you: whether the certificate's content is true, whether the issuer is who it claims to be (that trust comes from where you found its ProofStamp address), or whether the certificate was later revoked. See the [threat model](#threat-model).

## How it works

```mermaid
flowchart LR
    F["Your file<br/>(stays on your device)"] -->|"SHA-256 in the browser"| H["64-hex fingerprint"]
    H -->|"POST /api/stamp"| S["Issuer's ProofStamp server"]
    S -->|"zots stamp"| T["Shielded Zcash transaction<br/>encrypted memo = fingerprint"]
    T --> R[".zots receipt<br/>+ check link / QR"]
    R --> B{"Browser compares<br/>file and receipt fingerprints"}
    F --> B
    B -->|"differ"| M["Modified<br/>(no server call)"]
    B -->|"match"| V["Issuer's ProofStamp server:<br/>zots verify decrypts the memo"]
    V --> OK["Valid / Not found / Wrong issuer / Error"]
```

Step by step:

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant S as ProofStamp server
    participant Z as zots CLI
    participant C as Zcash

    Note over B: Stamp
    B->>B: SHA-256(file) with Web Crypto
    B->>S: POST /api/stamp { hash }
    S-->>B: 202 { jobId }
    S->>Z: zots stamp --hash HASH --output TEMP_FILE
    Z->>C: shielded self-send, memo = magic + hash
    Z-->>S: TXID printed, then .zots proof once the chain tip advances
    S->>S: strict validation of the proof
    S->>C: which block is the transaction in, and its time?
    B->>S: GET /api/stamp/:id (polling)
    S-->>B: validated .zots receipt (download)

    Note over B: Check
    B->>B: SHA-256(file), compare with receipt hash
    alt fingerprints differ
        B-->>B: Modified (no server call)
    else fingerprints match
        B->>S: POST /api/verify { proof, fileHash }
        S->>Z: zots verify TEMP_COPY (validated fields only)
        Z->>C: fetch tx via lightwalletd, decrypt memo, compare hash
        S->>C: which block is the transaction in, and its time?
        S-->>B: status, and the block for valid (valid / not_found / ...)
    end
```

How it uses Zcash, from the zots source:

- **Shielded self-send.** Each stamp is a transaction from the server's wallet to its own address for 10,000 zatoshis plus the ZIP-317 fee, as a shielded self-send. The wallet needs shielded funds. With zots 0.2.0 on today's testnet (after NU6.3), the stamp's outputs land in the new Ironwood pool, and `zots verify` checks them there.
- **The memo carries the commitment.** The 512-byte encrypted memo holds an 8-byte magic header (`\0zOTS\0\0\x01`), the 32-byte SHA-256 digest and zero padding.
- **Checking decrypts the memo.** `zots verify` fetches the transaction from lightwalletd, decrypts its outputs with the stamping wallet's viewing key (derived from its seed), and looks for a memo with the expected digest.
- **Light client.** zots syncs through lightwalletd, so no full node is needed.

A receipt is a small JSON file:

```json
{
  "version": 1,
  "hash": "<64-hex SHA-256 of the file>",
  "hash_algorithm": "sha256",
  "attestations": [
    { "network": "testnet", "txid": "<64-hex>", "block_height": 3000000, "block_time": 1766138400, "memo_offset": 0 }
  ]
}
```

### Block time from the chain

zots writes the chain tip and the stamping server's clock into a receipt, and `zots verify` checks neither. ProofStamp therefore asks the chain itself ([`blockLookup.ts`](server/src/services/blockLookup.ts)), over lightwalletd's gRPC protocol and without zots, a wallet or a key:

1. `GetTransaction` gives the height at which the transaction is mined; `GetBlock` gives that block's own timestamp.
2. **When stamping**, the receipt gets that height and time instead of the ones zots wrote.
3. **When checking**, they are read again, and the result shows the chain's values. A receipt that names another block, or a time more than two hours away, gets a warning. A transaction that is not in a main-chain block reads *Pending*, never *Valid*. If lightwalletd does not answer, the height and time are labelled *not verified*.

Anyone can compare a receipt's block and time with the chain, with no wallet, seed, key or zots. This does not check that the transaction holds the file's fingerprint; that needs a full check:

```bash
npm run block-time -- samples/proofstamp-test.txt.zots
```

### Check links and QR codes

Each receipt card and each result screen shows a **check link** with a QR code. Opening the link (or scanning the code) shows this server's check page with the receipt already filled in. The person checking chooses the document and sees the result: no account, nothing to install, no receipt file to handle.

- The receipt rides in the URL **fragment** (`/#check=…`), which browsers never send to the server, so it stays out of requests and access logs. The document never does.
- To keep the QR code scannable, the receipt is packed into bytes before base64url: about 100 characters for a single receipt and at most about 410 for a batch one.
- On opening, the page rebuilds the receipt JSON and validates it with the same strict rules as an uploaded file. A damaged or edited link is refused.
- The link points to the issuer's server, the one that can read the memo. It is the same issuer-run check, made quicker to reach.

### Batch stamping: many files, one transaction

Choose 2 to 64 files together and they share one stamp. This suits a university issuing a whole graduating class at once.

1. The browser hashes each file. Only the digests go to the server, in order; file names stay in the browser.
2. The server builds a Merkle tree over the digests and stamps only the root with zots, so it is one transaction and one fee.
   - Leaves are `SHA-256(0x00 ‖ digest)` and inner nodes `SHA-256(0x01 ‖ left ‖ right)`, the RFC 6962 domain separation.
   - A node without a partner is carried up a level rather than duplicated.
3. Each file gets its own receipt, `<name>.proofstamp.json`. This is ProofStamp's format, not something zots reads:
   ```json
   {
     "proofstamp_batch": 1,
     "leaf_hash": "<64-hex SHA-256 of this file>",
     "path": [{ "side": "left", "hash": "<64-hex>" }, { "side": "right", "hash": "<64-hex>" }],
     "zots": { "version": 1, "hash": "<Merkle root>", "hash_algorithm": "sha256", "attestations": [ … ] }
   }
   ```
4. Checking takes one file and its receipt; the other files are not needed.
   - The server compares the file with `leaf_hash`. A changed file is *Modified*.
   - It recomputes the root from the path and requires it to equal `zots.hash`. A tampered receipt is *Not a receipt*.
   - Only then does it run `zots verify` on the inner proof.
   - A receipt reveals only sibling hashes from the tree, never the other files or their names.

## Run it

Requirements: **Node.js 22 or later**. Real stamping also needs the `zots` binary and a wallet with shielded funds. The demo mode needs neither.

### 1. Install

```bash
git clone https://github.com/AlikhanZoldik/ProofStamp.git
cd ProofStamp
npm install
```

### 2. Demo mode (no wallet needed)

```bash
npm run build
PROOFSTAMP_SIMULATE=true npm start      # http://127.0.0.1:8787
```

On Windows PowerShell: `$env:PROOFSTAMP_SIMULATE="true"; npm start`.

[Run the demo locally](#run-the-demo-locally) walks through it with the sample files.

![Demo mode: a diploma from a batch stamp, opened from a check link, reads "Valid (simulated)"; below it, a QR code to share the check](docs/screenshot-simulated-valid.png)

*Demo mode (note the Demo mode badge and "Valid (simulated)"): no real transaction was sent or checked.*

In demo mode a **fake zots inside the server** answers instead of the real binary. Nothing is spawned, no wallet is used and no transaction is sent. The real stamper, receipt validation and output parser still run, on output shaped like zots's. The header shows a **Demo mode** badge next to the network, a valid result reads **Valid (simulated)**, receipts download as `*.SIMULATED.zots`, simulated transaction IDs start with `5151515151515151`, and every stamp and verify response carries `"simulated": true`. A real ProofStamp server answers a simulated receipt with *Not found* without calling zots. Simulated receipts prove nothing.

### 3. Real stamping on testnet

1. **Build zots 0.2.0** from the [`nu8-upgrade` branch](https://github.com/AlikhanZoldik/zopentimestamps/tree/nu8-upgrade) of our fork of AbdelStark's zOpenTimestamps. zots 0.1.1 does not work on today's network ([why](#known-limitations-zots-and-nu8)). The viewing-key check (`zots verify --ufvk`, `zots wallet ufvk`) also exists only in this branch, not upstream.
   - Prerequisites: [rustup](https://rustup.rs). The branch's `rust-toolchain.toml` pins Rust 1.100.1, which rustup installs on the first build; the crates need 1.91 or later. The `aws-lc-sys` dependency also needs a C compiler and CMake. NASM is not needed: `.cargo/config.toml` selects its prebuilt assembly.
   - **Windows** (how it was built and tested): install the Visual Studio 2022 Build Tools with the *Desktop development with C++* workload, which includes MSVC and CMake (`winget install Microsoft.VisualStudio.2022.BuildTools`, then add that workload). `.cargo/config.toml` already points at the Build Tools' CMake in its default folder (if yours is elsewhere, set `CMAKE` to its `cmake.exe`), so:
     ```powershell
     git clone -b nu8-upgrade https://github.com/AlikhanZoldik/zopentimestamps.git
     cd zopentimestamps
     cargo build --release -p zots-cli
     .\target\release\zots.exe --version      # zots 0.2.0
     ```
   - **Linux or macOS** (not tested): install a C compiler and CMake, and override the Windows CMake path from `.cargo/config.toml`:
     ```bash
     git clone -b nu8-upgrade https://github.com/AlikhanZoldik/zopentimestamps.git
     cd zopentimestamps
     CMAKE=cmake cargo build --release -p zots-cli
     ./target/release/zots --version          # zots 0.2.0
     ```
   The first build downloads and compiles several hundred crates and takes a while. The upstream [zOpenTimestamps README](https://github.com/AbdelStark/zopentimestamps) documents the CLI itself.
2. **Configure.** Copy the template and fill it in. **Never commit `.env`.**
   ```bash
   cp .env.example .env
   ```
   Set `ZOTS_BIN` to the absolute path of the zots you built and `ZOTS_SEED` to a **testnet** wallet's seed phrase. For a new wallet, also uncomment `ZOTS_BIRTHDAY_HEIGHT` and set it a little below the current testnet height, or the first sync starts from zots's much older default. Leave optional lines commented out rather than empty: zots reads an empty value as set, and fails on it. Set `PROOFSTAMP_ENABLE_LIVE_VERIFY=true` to check receipts on-chain.
3. **Fund the wallet.** Get its address by running `zots wallet address` in the ProofStamp folder (zots reads `.env` from the current folder) and request testnet ZEC from a faucet. On 2026-12-19 `faucet.testnet.valargroup.dev` paid this way; a faucet that runs on a chain fork of testnet sends funds the wallet never sees. Wait until `zots wallet balance` shows the funds. They must be **shielded**: zots cannot stamp from transparent funds and, in this version, cannot shield them, so if the stamp fails with *"The issuer wallet's funds are not shielded"*, shield them with another wallet or send shielded ZEC.
4. Start it:
   ```bash
   npm run dev:server   # API on http://127.0.0.1:8787 (reads .env)
   npm run dev:client   # UI on http://localhost:5173 (proxies /api)
   ```
   or, for one port: `npm run build && npm start`.
5. Wait for the wallet check. On start the server runs `zots wallet balance`, which syncs the wallet first. Until that check passes, the stamp button stays disabled and shows why (still syncing, too little ZEC, or lightwalletd unreachable). The same check runs again behind every accepted stamp, so the server takes no further stamp until it knows the balance after the spend.
6. In the UI: **Choose the document** → **Stamp on testnet** (about five minutes) → **Download the receipt**. Check it under **Check a receipt**.

On-chain checking is **off by default** (`PROOFSTAMP_ENABLE_LIVE_VERIFY=false`); while it is off, a check compares fingerprints and answers *"Not checked on-chain"*, never *Valid*. The parser has been confirmed against real output of the NU8-compatible zots 0.2.0, so set it to `true` when you run that build. See [why](#known-limitations-zots-and-nu8).

## Privacy

- **The file never leaves the browser.** Hashing uses `crypto.subtle.digest`. Requests carry only `{ hash }` or `{ proof, fileHash }`, with a 32 KB body limit, so a file cannot be uploaded even by mistake.
- **The fingerprint is not readable on-chain.** It sits in an encrypted shielded memo, unlike a transparent `OP_RETURN` timestamp.
- **What stays public:** that the server's wallet made a shielded transaction, when, and its fee. The receipt itself contains the txid and the fingerprint, so share it only with people who should be able to check the document. Anyone holding a receipt and a guess at the file can confirm the guess.
- **No tracking.** A strict Content Security Policy (`'self'` only), no external fonts, scripts or analytics.
- **Logs** record only event names, statuses, error codes and durations. A redacting logger replaces anything else (hashes, txids, paths, CLI output, IP addresses) with `[redacted]`.

## Threat model

**What a Valid result shows**

- The issuer's wallet sent a shielded transaction whose memo contains this file's SHA-256 fingerprint, so the file existed, in exactly this form, no later than that transaction.
- The transaction is known to lightwalletd on the configured network.

**What it does not show**

- **That the content is true**, or who wrote it. A timestamp proves existence and integrity, not authorship or truth.
- **The exact minute.** The date shown is the block's own timestamp, [read from the chain](#block-time-from-the-chain). Miners set it, and it can be off by up to about two hours. The file may of course be older than its stamp.
- **That the key or server is really the issuer's.** A check decrypts the memo with the stamping wallet's keys: on the issuer's server (its seed), or anywhere with the issuer's viewing key. A Valid result shows that the wallet behind that key or server stamped the file. Which wallet belongs to the university comes from where the key or server address was published.
- **That lightwalletd told the truth.** zots fetches the transaction, and ProofStamp its block and time, from a lightwalletd server; neither checks block headers or proof of work. A dishonest lightwalletd could serve a made-up transaction or time; the block explorer is a second, independent source that it exists.
- **That the issuer is legitimate.** A fake university can run its own server. Trust comes from where the server's address was published.
- **That a certificate is still in force.** Revocation needs a separate list kept by the issuer.

**What the server defends against**

| Threat | Defence |
|---|---|
| Upload of private files | Hashing in the browser; only 64-hex digests are accepted |
| Seed or key leakage | `ZOTS_SEED` goes only to the zots child process. It is never logged, returned or put in errors; `/api/health` reports only whether it is set |
| Command injection | `execFile` with an argument array, no shell. Inputs are validated before anything is spawned, and all file paths are generated by the server |
| Forged or malformed receipts | Strict schema (exact keys, version 1, SHA-256, configured network, hex ids, integer ranges, exactly one attestation). Only a freshly serialized copy of the validated fields reaches zots |
| Backdated receipts | The height and time in a receipt are never presented as fact: every check reads the transaction's real block from the chain, shows that, and warns when the receipt differs |
| Misreading zots output | zots prints text and exits 0 on several failures. Results are classified against exact lines, and anything unexpected is `error`. *Valid* is never inferred from an exit code |
| Wallet draining and abuse | Per-IP limits (6 stamps and 60 on-chain checks per hour by default, IPv6 per /64), a daily cap on stamps from all clients together (48 on testnet, 10 on mainnet by default), at most 3 stamps queued or running (one runs at a time), 409 for a hash already being stamped. The server binds to `127.0.0.1` and warns at startup when `HOST` makes it reachable from elsewhere |
| Wrong network | Testnet only. zots supports only testnet, so `ZOTS_NETWORK=mainnet` stops the server (it is allowed only with the fake zots of demo mode, plus `PROOFSTAMP_ALLOW_MAINNET=true`); any other value stops it too |
| Simulated results passed off as real | Simulation is off by default, marked in every response and on screen, and simulated receipts are recognizable by their txid |
| A stamp killed halfway | If zots is stopped after it printed the txid, the job becomes **incomplete**: the UI shows the txid, says a transaction was probably sent without a receipt, and warns against stamping again blindly |

**Before exposing a real wallet.** Stamping has no login. Anyone who can reach the server can spend the wallet's funds, up to the daily cap, and limits kept in memory reset on restart. For a public deployment, put the stamp page behind your own authentication (for example a reverse proxy with a login), keep only a small balance in the wallet, and set `PROOFSTAMP_STAMP_LIMIT_PER_DAY` to what you can afford to lose. On mainnet that loss is real ZEC.

Out of scope for this prototype: authentication of issuers, a compromised server host, denial of service beyond simple rate limits, and the security of zots itself, which its authors describe as experimental and unaudited.

## Limitations

In short; the details follow in the next section and in the [threat model](#threat-model).

- **Checking needs the issuer's key or server.** The memo is encrypted to the stamping wallet. With the issuer's viewing key anyone can check (any ProofStamp server, or `zots verify --ufvk`); without it, only the issuer's server can. You trust that the key is the issuer's, and the lightwalletd server zots asks. Without either, a block explorer still shows that the transaction exists, but not what its memo holds.
- **A published viewing key opens the whole wallet to reading.** It reveals every memo (every fingerprint stamped with that wallet), amounts and balance, though it cannot spend. Use a wallet only for stamping, and decide deliberately whom to give its key.
- **The viewing-key check is our addition to zots.** `zots verify --ufvk` and `zots wallet ufvk` are in our fork, not upstream, and were tested on testnet (valid, unknown txid, another wallet's key, wrong hash).
- **Block time comes from one lightwalletd server.** ProofStamp checks height and time against the chain, but trusts that server for the answer. The zots CLI on its own still prints the unchecked values from the receipt.
- **A fingerprint hides the document, not a guess at it.** Anyone holding a receipt can hash a candidate file and compare. For short or predictable documents (a form with a few fields), share receipts only with people who should check them.
- **Not OpenTimestamps-compatible.** `.zots` is zOpenTimestamps's own format; OpenTimestamps tools cannot read it.
- **Partly tested.** Three real testnet stamps from one wallet: two single stamps and one batch of 4 files.
- **No mainnet.** zots (upstream and our fork alike) uses testnet consensus parameters for every wallet operation; `ZOTS_NETWORK=mainnet` changes only the network label written into the receipt. ProofStamp therefore refuses to start on mainnet with the real zots. Use testnet.
- **zots is experimental and unaudited**, by its authors' own description, and our NU8 port has not been reviewed upstream.
- **Prototype server.** Stamping has no login (anyone who can reach the server spends its wallet, up to a daily cap); jobs and rate limits live in memory and are lost on restart; one stamp runs at a time and takes about five minutes.
- **Real stamping takes setup.** It needs zots built from Rust source and a testnet wallet with shielded funds. Without them, demo mode runs everything except the chain, and says so on every result.

## Known limitations: zots and NU8

- **NU8.** zots 0.1.1 predates the NU8 network upgrade. Its verify path parses fetched transactions with a hardcoded `BranchId::Nu6` (`zots-zcash/src/wallet.rs`), and it depends on `zcash_primitives` 0.26.1 (a pinned librustzcash git revision), which predates NU8. On testnet, where NU8 is active, its wallet did not see faucet payments at all. **Use zots 0.2.0** from [AlikhanZoldik/zopentimestamps, branch `nu8-upgrade`](https://github.com/AlikhanZoldik/zopentimestamps/tree/nu8-upgrade), a fork of AbdelStark's zOpenTimestamps that keeps its MIT licence and authorship. The branch moves to the latest librustzcash crates (`zcash_primitives` 0.32.1, `zcash_protocol` 0.12.1, `zcash_client_backend` 0.26.0). It picks the branch ID from the block height and handles the new Ironwood pool: change goes there, and its outputs are checked when verifying.
  - The port is ours and unreviewed upstream. Its tests pass for `zots-core`, `zots-zcash` and `zots-cli`; the desktop app and `ikki` in that repository were not built. Shielding transparent funds is not ported and returns an error.
  - ProofStamp is written to work with either version. It passes the same arguments to every zots version (`stamp --hash --hash-algorithm --output`, `verify <proof>`). It reads only the proof file and a few exact output lines.
  - `/api/health` and the UI show the `zots --version` in use.
  - If a newer zots changes its wording, the affected results become `error`, never `valid`, until the parser is updated.
- **On-chain checking is gated.** The output parser was written from the zots source, then confirmed against real `zots verify` output of zots 0.2.0 on testnet (`server/src/services/__fixtures__/realVerifyOutput.testnet.json`, test `verifyOutput.real.test.ts`): *Valid* for the issuer's own receipt, *Not found* for an unknown txid, *Wrong issuer* (`cannot_verify`) for another wallet, and `error` for a hash that is not in the memo. The gate is still off by default; zots 0.1.1 output on an NU8 network is not covered.
- **Not-found has two shapes.** For an unknown txid, lightwalletd answers with gRPC `NotFound`. zots then prints `Error: Failed to fetch transaction: … NotFound` and exits with code 1, rather than printing its own *VERIFICATION FAILED* line. ProofStamp recognizes exactly that shape as *Not found*.
- **The wallet check sees only the total balance.** `zots wallet balance` prints the sum over all pools, including transparent and unconfirmed funds; zots has no command that prints the spendable shielded part. The server enables stamping when the synced total reaches the 20000 zatoshis zots requires. A wallet whose funds are still transparent passes the check, and the stamp then fails before anything is sent. The server recognizes zots's "funds are in the transparent pool" error and the UI explains it (*"The issuer wallet's funds are not shielded"*, with what the operator can do). That error line is matched from the zots source and tested on synthetic output: the test wallet never held transparent funds. A total below 20000 does reliably mean there is not enough to stamp. `/api/health` reports only a state code (`ready`, `low_balance`, …), never the amount. The balance parser was written from the zots source and is unit-tested on synthetic output; with the real zots 0.2.0 and the funded testnet wallet it reported `ready`.
- **Three real testnet stamps so far**, with zots 0.2.0 and the same wallet (see [Status](#status)):
  - with the zots CLI: txid `26b5dc2ec788d1c1173ea15107bb0ac9cf9f647814a8a8854dd6e76cabc23516`, confirmed by `zots verify`. The file and its receipt are in [`samples/`](samples), and the receipt also in `server/src/services/__fixtures__/realProof.testnet.json`;
  - through the web UI: txid `0b6ff3f6d2b4f9fee9f154fb6f36c959801dae85fffe6bc7adf2072b066724bd`. Its receipt checked in the UI as **Valid** for the stamped file and **Modified** for an edited copy, from the `.zots` file and from the check link;
  - a batch of 4 files on 2026-12-20, through the server's batch API: txid `7fb10f58913a295b79e18dd21ad272e53a1a3a825b94225f335f8e436f0fabca`, block 4765146 as recorded. All 4 receipts in [`samples/batch/`](samples/batch) checked **Valid**, with the wallet and with only the viewing key. The block explorer's page did not show block details to a text fetch, so the block number here is the one zots recorded, and the transaction's existence was confirmed through lightwalletd by `zots verify`.
- **Mainnet does not work with zots.** zots builds and parses every transaction with `TEST_NETWORK` (throughout `zots-zcash/src/wallet.rs`, upstream too); `ZOTS_NETWORK` only sets the `network` field of the proof. A mainnet run would mislabel testnet stamps or fail, so ProofStamp refuses to start with `ZOTS_NETWORK=mainnet` unless it runs the fake zots of demo mode.
- **Jobs live in memory.** They are lost on restart. Stamps run one at a time, each taking about five minutes plus wallet sync.

## Configuration

All settings come from environment variables; `.env.example` lists them with safe values.

| Variable | Default | Purpose |
|---|---|---|
| `ZOTS_BIN` | none | Absolute path to the `zots` binary |
| `ZOTS_SEED` | none | Wallet seed, read by zots. **Secret:** never commit, log or share it |
| `ZOTS_NETWORK` | `testnet` | `testnet`. `mainnet` stops the server unless `PROOFSTAMP_SIMULATE=true` (zots supports only testnet). Anything else stops it too |
| `PROOFSTAMP_ALLOW_MAINNET` | `false` | Must be `true` for `ZOTS_NETWORK=mainnet`, which only demo mode accepts |
| `ZOTS_LIGHTWALLETD`, `ZOTS_BIRTHDAY_HEIGHT`, `ZOTS_DATA_DIR` | zots defaults | Passed through to zots. ProofStamp also asks `ZOTS_LIGHTWALLETD` for block times (`https://testnet.zec.rocks:443` when unset) |
| `PROOFSTAMP_SIMULATE` | `false` | `true` runs the fake zots ([demo mode](#2-demo-mode-no-wallet-needed)) |
| `PROOFSTAMP_ENABLE_LIVE_VERIFY` | `false` | `true` turns on on-chain checking, only after the real-output fixture exists |
| `PROOFSTAMP_STAMP_LIMIT_PER_HOUR` | `6` | Stamps per client IP per hour; `0` turns the limit off |
| `PROOFSTAMP_STAMP_LIMIT_PER_DAY` | `48` testnet, `10` mainnet | Stamps accepted from all clients together per 24-hour window (a batch counts as one; a stamp that later fails still counts); `0` turns it off |
| `PROOFSTAMP_VERIFY_LIMIT_PER_HOUR` | `60` | On-chain checks per client IP per hour; `0` turns it off |
| `PROOFSTAMP_TRUST_PROXY` | `false` | `true` only behind exactly one reverse proxy you control |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Bind address |

## API

| Method and path | Body | Response |
|---|---|---|
| `GET /api/health` | none | `{ status, network, simulated, zotsVersion, zotsBinaryFound, seedConfigured, stampReady, wallet, stampBlocker, liveVerifyEnabled, independentCheckReady, simulatedViewingKey? }`. `wallet` is the last wallet check as a state code; `stampBlocker` is `{ code, message }` explaining why `stampReady` is false. No paths, balances or secret values. `liveVerifyEnabled` reports the real-output gate only; in demo mode checks run on the fake zots even while it is `false` |
| `POST /api/stamp` | `{ "hash": "<64 lowercase hex>" }` | `202 { jobId, status }` |
| `POST /api/stamp/batch` | `{ "hashes": ["<64 lowercase hex>", …] }` (2 to 64, distinct) | `202 { jobId, status, batchSize }` |
| `GET /api/stamp/:id` | none | `{ jobId, status, proof?, blockVerified?, error?, errorCode?, txid?, batchSize?, receipts? }`; `receipts` holds one batch receipt per file, in request order |
| `POST /api/verify` | `{ "proof": { … }, "fileHash": "<64 lowercase hex>", "viewingKey"?: "uviewtest1…" }`; `proof` is a `.zots` proof or a batch receipt; with `viewingKey`, zots decrypts with that key instead of this server's wallet (no seed needed) | `{ status, message, recorded?, chain?, errors?, batch?, independent? }` |

- **Stamp job statuses:** `pending`, `running`, `succeeded` (with `proof`), `failed`, and `incomplete`. An incomplete job has a `txid`: a transaction was probably sent, but there is no receipt. `errorCode` is one of `timeout`, `zots_failed`, `bad_proof`, `funds_not_shielded` (the wallet's funds are transparent; nothing was sent), `insufficient_funds` (nothing was sent) or `server_error`.
- **Verify statuses:**
  - `valid`, with `recorded` (network, txid, height and time as the receipt states them) and `chain` (`block_height`, `block_time`, `receiptAgrees`: the real block; absent when lightwalletd did not answer);
  - `modified`;
  - `not_found`;
  - `cannot_verify` (the receipt comes from another issuer's wallet, or the viewing key given is not the stamping wallet's);
  - `pending` (no attestation, or the transaction is not in a main-chain block);
  - `verification_not_ready` (the gate is off);
  - `invalid_proof` (HTTP 400);
  - `error`.
- **Simulation:** in demo mode every stamp and verify response also has `"simulated": true`.

**Errors** come back as `{ error, message }`:

| HTTP | `error` | When |
|---|---|---|
| 400 | `invalid_request`, `invalid_hash`, `invalid_viewing_key` | Malformed body, hash, or viewing key (wrong network prefix, characters or length) |
| 404 | `job_not_found`, `not_found` | Unknown job (jobs live in memory) or unknown route |
| 409 | `already_stamping` | This hash is already queued or running; the body includes its `jobId` |
| 413 | `too_large` | Body over 32 KB |
| 429 | `rate_limited` | Per-IP limit reached; `Retry-After` header and `retryAfterSeconds` |
| 503 | `not_configured`, `wallet_not_ready`, `busy`, `daily_limit` | zots not configured, the issuer wallet not synced or funded (see `stampBlocker` in health), three stamps already active, or the daily stamp cap used up (`Retry-After` and `retryAfterSeconds`) |
| 500 | `server_error` | Unexpected; details are never returned |

```bash
curl -s -X POST http://127.0.0.1:8787/api/stamp \
  -H 'content-type: application/json' \
  -d '{"hash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}'
```

## Project structure and tests

```text
shared/src/        hash and .zots receipt validation, Merkle tree and batch receipts,
                   network and explorer helpers, API types
server/src/
  config.ts        environment parsing, network guard, gates
  log.ts           the redacting logger
  routes/api.ts    the endpoints, rate limits, error codes
  jobs/            in-memory stamp jobs, one-at-a-time zots queue
  services/        zotsRunner (execFile), stamp, verify, blockLookup and receiptBlock (block height and time),
                   verifyOutput (classification),
                   simulatedZots (demo mode), zotsVersion, walletProbe, rateLimiter
client/src/
  components/      three-step stamp flow (single or batch), check page and verdict,
                   check link with QR code, certificates guide
  lib/             Web Crypto hashing, API client, formatting, verdict table, check links
samples/           the file and real receipt of the CLI testnet stamp, and an edited copy
docs/              screenshots
```

Stack: Node.js, TypeScript, Express 5, React 19, Vite and Vitest. No database and no external services beyond a lightwalletd server, used by zots and for block times.

```bash
npm test         # Vitest: validation, output classification, stamp and timeout handling,
                 # rate limits, logging, simulation end to end, API, client verdict rules
npm run build    # type-checks server and client, builds the UI
```

The tests never run the real zots or contact lightwalletd; the block lookup is tested against a local gRPC server with synthetic answers. Most `zots verify` and `zots stamp` output fixtures are **synthetic**, written from the zots source and labelled as such (including the wallet-funds errors). The exceptions are `realVerifyOutput.testnet.json` and `realVerifyOutputUfvk.testnet.json`: real, sanitized `zots verify` output of zots 0.2.0 from testnet (with the wallet's seed, and with only its viewing key), with the real receipt in `realProof.testnet.json`. On the development machine (Windows), Vitest 5.1.2 several times failed every suite at startup ("failed to find the current suite") before any test ran; a rerun passed each time. The cause is unknown.

## What was written with AI

Disclosed in the spirit of the hackathon:

- **Code:** the ProofStamp application code was written by Claude (Anthropic) through Claude Code, directed and reviewed by the author. That covers the server, client, shared validation, tests and styles. Each change was also checked by a separate reviewer agent focused on secret handling, safe process execution and verification correctness, before it was committed.
- **Facts about zots:** the facts about zots were found by reading its source and running its `--help` commands, and are recorded in `CLAUDE.md`.
- **Documents:** this README and `CLAUDE.md` were drafted with AI help.
- **Not AI-written:** zOpenTimestamps (`zots`) itself, which ProofStamp only calls.
- **Not invented:** no real CLI output was invented. Fixtures that imitate zots output are clearly marked synthetic; the one real fixture was captured from a real run and only sanitized.
- **zots NU8 port and viewing-key check:** the [`nu8-upgrade`](https://github.com/AlikhanZoldik/zopentimestamps/tree/nu8-upgrade) changes in our zopentimestamps fork (dependency upgrade, API port, `verify --ufvk` and `wallet ufvk`) were also written by Claude through Claude Code. The rest of zots is AbdelStark's.

## Roadmap

1. Offer the NU8 port upstream to zOpenTimestamps, and make zots take its network from the configuration so mainnet can work.
2. Offer the viewing-key check upstream too; accept an incoming viewing key, which reveals less than a full one.
3. Persistent jobs and a revocation list for issuers.

## Team

- Alikhan Beisenbay

## Credits

- [zOpenTimestamps](https://github.com/AbdelStark/zopentimestamps) by AbdelStark (MIT), used as an external CLI and not vendored. The NU8-compatible build comes from our fork, [AlikhanZoldik/zopentimestamps](https://github.com/AlikhanZoldik/zopentimestamps/tree/nu8-upgrade), which keeps the original licence and authorship.
- Built for Zcash Build Weekend, Records & Verification track.

## License

ProofStamp is released under the [MIT License](LICENSE). zOpenTimestamps keeps its own MIT licence and authorship.
