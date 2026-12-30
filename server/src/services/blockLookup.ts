/**
 * Asks lightwalletd which block a transaction is in, and when that block was made.
 *
 * zots writes the stamping server's clock and the chain tip into a receipt and never
 * checks them again, so ProofStamp takes both from the chain itself:
 *
 * 1. GetTransaction(txid) gives the height at which the transaction is mined.
 * 2. GetBlock(height) gives that block's own timestamp.
 *
 * No wallet, seed, viewing key or zots binary is involved: the only thing sent is the
 * transaction ID and the height, both public. The answer is as good as the lightwalletd
 * server that gives it (the one zots trusts as well): block headers and proof of work
 * are not checked here.
 *
 * Message and field definitions are the subset we use of the official light wallet
 * protocol (walletrpc/service.proto and compact_formats.proto, crate lightwallet-protocol 0.4.0).
 */
import { Client, credentials } from "@grpc/grpc-js";
import protobuf from "protobufjs";

export type BlockLookupResult =
  /** Mined on the main chain, in this block. `time` is the block's own timestamp (Unix seconds). */
  | { state: "mined"; height: number; time: number }
  /** Known to the server, but in the mempool or on an abandoned fork: it has no block time. */
  | { state: "not_mined" }
  /** No usable answer (server unreachable, timeout, unexpected data). */
  | { state: "unknown" };

/** Never rejects. `txid` is the usual display form: 64 lowercase hex characters. */
export type BlockLookup = (txid: string) => Promise<BlockLookupResult>;

const { root } = protobuf.parse(`
  syntax = "proto3";
  package cash.z.wallet.sdk.rpc;
  message BlockID { uint64 height = 1; bytes hash = 2; }
  message TxFilter { BlockID block = 1; uint64 index = 2; bytes hash = 3; }
  message RawTransaction { bytes data = 1; uint64 height = 2; }
  message CompactBlock { uint64 height = 2; uint32 time = 5; }
`);
const type = (name: string) => root.lookupType(`cash.z.wallet.sdk.rpc.${name}`);
const BlockID = type("BlockID");
const TxFilter = type("TxFilter");
const RawTransaction = type("RawTransaction");
const CompactBlock = type("CompactBlock");

const SERVICE = "/cash.z.wallet.sdk.rpc.CompactTxStreamer";
const U32_MAX = 4_294_967_295;
/** RawTransaction.height for a transaction mined only on a fork (zcashd's -1 in a uint64 field). */
const FORK_HEIGHT = 0xffff_ffff_ffff_ffffn;
/** A compact block holds every shielded output of the block, so allow more than gRPC's default 4 MiB. */
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

/** The txid in protocol byte order, which is the reverse of the way it is displayed. */
function txidBytes(txid: string): Buffer {
  return Buffer.from(txid, "hex").reverse();
}

export function createBlockLookup(server: URL | null, options: { timeoutMs?: number } = {}): BlockLookup {
  const timeoutMs = options.timeoutMs ?? 15_000;
  return async (txid) => {
    if (!server || !/^[0-9a-f]{64}$/.test(txid)) return { state: "unknown" };
    const secure = server.protocol === "https:";
    let client: Client | undefined;
    try {
      client = new Client(
        `${server.hostname}:${server.port || (secure ? "443" : "80")}`,
        secure ? credentials.createSsl() : credentials.createInsecure(),
        { "grpc.max_receive_message_length": MAX_RESPONSE_BYTES },
      );
      const tx = await unary(client, "GetTransaction", TxFilter, { hash: txidBytes(txid) }, RawTransaction, timeoutMs);
      const height = BigInt(String(tx.height));
      if (height === 0n || height === FORK_HEIGHT) return { state: "not_mined" };
      if (height > BigInt(U32_MAX)) return { state: "unknown" };

      const block = await unary(client, "GetBlock", BlockID, { height: Number(height) }, CompactBlock, timeoutMs);
      const time = Number(block.time);
      // A time of 0 means "not given" in this protocol.
      if (BigInt(String(block.height)) !== height || !Number.isInteger(time) || time < 1 || time > U32_MAX) return { state: "unknown" };
      return { state: "mined", height: Number(height), time };
    } catch {
      // The gRPC error text is not logged or returned: it can name the configured server.
      return { state: "unknown" };
    } finally {
      client?.close();
    }
  };
}

function unary(
  client: Client,
  method: string,
  requestType: protobuf.Type,
  request: Record<string, unknown>,
  responseType: protobuf.Type,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    client.makeUnaryRequest(
      `${SERVICE}/${method}`,
      (value: Record<string, unknown>) => Buffer.from(requestType.encode(requestType.create(value)).finish()),
      // uint64 as a decimal string: the fork marker does not fit in a JavaScript number.
      (bytes: Buffer) => responseType.toObject(responseType.decode(bytes), { longs: String, defaults: true }),
      request,
      { deadline: Date.now() + timeoutMs },
      (error, value) => (error || !value ? reject(error ?? new Error("empty response")) : resolve(value)),
    );
  });
}
