/**
 * `npm run block-time -- <receipt> [<receipt> ...]`
 *
 * Prints, for each receipt, the block its transaction is really in and that block's own
 * timestamp, next to what the receipt says. Needs no zots, wallet, seed or .env; only
 * access to the lightwalletd server. It does not check the file or the memo.
 */
import { readFileSync } from "node:fs";
import { recordAgreesWithChain } from "../../../shared/src/blockCheck.js";
import { isZcashNetwork } from "../../../shared/src/network.js";
import { parseReceiptText } from "../../../shared/src/receipt.js";
import { lightwalletdUrl } from "../config.js";
import { createBlockLookup } from "../services/blockLookup.js";

const utc = (seconds: number) => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: npm run block-time -- <receipt.zots | receipt.proofstamp.json> ...");
  process.exit(2);
}

const network = isZcashNetwork(process.env.ZOTS_NETWORK) ? process.env.ZOTS_NETWORK : "testnet";
const lookup = createBlockLookup(lightwalletdUrl(process.env.ZOTS_LIGHTWALLETD, network));
let failed = false;
for (const file of files) {
  console.log(file);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    console.log("  The file could not be read.");
    failed = true;
    continue;
  }
  const receipt = parseReceiptText(text, network);
  if (!receipt.ok || receipt.proofCheck.state !== "confirmed") {
    console.log("  Not a confirmed ProofStamp receipt.");
    failed = true;
    continue;
  }
  const { txid, block_height, block_time } = receipt.proofCheck.attestation;
  const block = await lookup(txid);
  console.log(`  Transaction:  ${txid}`);
  console.log(`  Receipt says: block ${block_height}, ${utc(block_time)}`);
  if (block.state === "mined") {
    const agrees = recordAgreesWithChain({ block_height, block_time }, { block_height: block.height, block_time: block.time });
    console.log(`  Chain says:   block ${block.height}, ${utc(block.time)}`);
    console.log(agrees ? "  The receipt agrees with the chain." : "  The receipt does NOT agree with the chain.");
    if (!agrees) failed = true;
  } else {
    console.log(block.state === "not_mined" ? "  Chain says:   not in a block of the main chain." : "  Chain says:   no answer from lightwalletd.");
    failed = true;
  }
}
console.log("This compares blocks only. Whether the transaction holds the file's fingerprint needs a full check (ProofStamp or zots verify).");
process.exitCode = failed ? 1 : 0;
