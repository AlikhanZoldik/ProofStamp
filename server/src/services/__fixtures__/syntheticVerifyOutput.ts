/**
 * SYNTHETIC `zots verify` output. These are NOT captured from a real run.
 *
 * Hand-written from reading zots 0.1.1 source (zots-cli/src/output.rs and
 * commands/verify.rs, zots-zcash/src/wallet.rs). They exercise the classifier
 * against the source-derived format only. Before live verification is enabled,
 * add sanitized real output under a clearly named `real` fixture
 * (CLAUDE.md, verify contract step 7).
 */
const HASH = "a".repeat(64);
const TXID = "b".repeat(64);
const ESC = "\u001b";

const header = [
  "",
  "Verifying Timestamp",
  "───────────────────",
  "  Proof: /tmp/proofstamp-verify-XXXX/proof.zots",
  `  Hash (sha256): ${HASH}`,
  "  → Verifying against blockchain...",
];

const lines = (...rows: string[]) => rows.join("\n") + "\n";

export const SYNTHETIC_VALID = lines(
  ...header,
  "",
  "✓ VALID TIMESTAMP (verified on-chain)",
  "  Network: testnet",
  "  Block: 3000000",
  "  Time: 2026-12-19T10:00:00+00:00",
  `  TXID: ${TXID}`,
  `  Explorer: ${ESC}]8;;https://blockexplorer.one/zcash/testnet/tx/${TXID}${ESC}\\https://blockexplorer.one/zcash/testnet/tx/${TXID}${ESC}]8;;${ESC}\\`,
);

/** The same success output with colour codes, as if NO_COLOR had been ignored. */
export const SYNTHETIC_VALID_COLOURED = SYNTHETIC_VALID.replace(
  "✓ VALID TIMESTAMP (verified on-chain)",
  `${ESC}[1;32m✓${ESC}[0m ${ESC}[32mVALID TIMESTAMP (verified on-chain)${ESC}[0m`,
);

const failure = (reason: string) =>
  lines(...header, "", "✗ VERIFICATION FAILED", `  Reason: ${reason}`, `  TXID: ${TXID}`);

export const SYNTHETIC_NOT_FOUND = failure("Transaction not found on blockchain");

export const SYNTHETIC_CANNOT_DECRYPT = failure(
  "Could not decrypt transaction outputs. This may be a transaction from a different wallet.",
);

export const SYNTHETIC_MEMO_MISMATCH = failure("Transaction found but memo hash does not match");

export const SYNTHETIC_PENDING = lines(
  "",
  "Verifying Timestamp",
  "───────────────────",
  "  Proof: /tmp/proofstamp-verify-XXXX/proof.zots",
  `  Hash (sha256): ${HASH}`,
  "! No attestations found - proof is pending confirmation",
);

/**
 * SYNTHETIC stdout/stderr for a txid that lightwalletd does not know. Built from
 * source reading (zots-zcash wallet.rs `Failed to fetch transaction: {e:?}`,
 * anyhow's `Error: {err:?}` from `main`) and the shape the user reported from
 * a run ("Error: Failed to fetch transaction ... NotFound", exit code 1). The
 * Status fields after `code` are illustrative, not copied from a real run.
 */
export const SYNTHETIC_FETCH_NOT_FOUND_STDOUT = lines(...header);
export const SYNTHETIC_FETCH_NOT_FOUND_STDERR = lines(
  `Error: Failed to fetch transaction: Status { code: NotFound, message: "transaction not found", source: None }`,
);
