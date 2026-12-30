/**
 * Runs the lookup against a local gRPC server that answers with hand-encoded protobuf bytes,
 * so the wire format is checked against the protocol definition rather than against our own encoder.
 * SYNTHETIC data: no response here was captured from a real lightwalletd.
 */
import { Server, ServerCredentials, status, type handleUnaryCall } from "@grpc/grpc-js";
import { afterEach, describe, expect, it } from "vitest";
import { createBlockLookup } from "./blockLookup.js";

const TXID = "26b5dc2ec788d1c1173ea15107bb0ac9cf9f647814a8a8854dd6e76cabc23516";

function varint(value: bigint): number[] {
  const out: number[] = [];
  for (;;) {
    const low = Number(value & 0x7fn);
    value >>= 7n;
    if (value === 0n) return [...out, low];
    out.push(low | 0x80);
  }
}
/** RawTransaction: data = 1 (bytes), height = 2 (uint64). */
const rawTx = (height: bigint) => Buffer.from([0x0a, 0x02, 0xca, 0xfe, ...(height === 0n ? [] : [0x10, ...varint(height)])]);
/** CompactBlock: height = 2, hash = 3, time = 5, one (opaque) vtx = 7. */
const block = (height: bigint, time: bigint) =>
  Buffer.from([0x10, ...varint(height), 0x1a, 0x01, 0xaa, ...(time === 0n ? [] : [0x28, ...varint(time)]), 0x3a, 0x02, 0x08, 0x01]);

let server: Server | undefined;
afterEach(() => {
  server?.forceShutdown();
  server = undefined;
});

type Answer = Buffer | "error" | "hang";

async function serve(tx: Answer, blk: Answer) {
  const requests: Record<string, Buffer> = {};
  const raw = (method: string) => ({
    path: `/cash.z.wallet.sdk.rpc.CompactTxStreamer/${method}`,
    requestStream: false,
    responseStream: false,
    requestDeserialize: (b: Buffer) => b,
    requestSerialize: (b: Buffer) => b,
    responseDeserialize: (b: Buffer) => b,
    responseSerialize: (b: Buffer) => b,
  });
  const answer =
    (method: string, a: Answer): handleUnaryCall<Buffer, Buffer> =>
    (call, callback) => {
      requests[method] = call.request;
      if (a === "error") callback({ code: status.NOT_FOUND, details: "no such transaction" });
      else if (a !== "hang") callback(null, a);
    };
  server = new Server();
  server.addService(
    { GetTransaction: raw("GetTransaction"), GetBlock: raw("GetBlock") },
    { GetTransaction: answer("GetTransaction", tx), GetBlock: answer("GetBlock", blk) },
  );
  const port = await new Promise<number>((resolve, reject) =>
    server!.bindAsync("127.0.0.1:0", ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))),
  );
  return { lookup: createBlockLookup(new URL(`http://127.0.0.1:${port}`), { timeoutMs: 500 }), requests };
}

describe("createBlockLookup", () => {
  it("returns the block's height and own timestamp", async () => {
    const { lookup, requests } = await serve(rawTx(4_762_440n), block(4_762_440n, 1_797_684_500n));
    expect(await lookup(TXID)).toEqual({ state: "mined", height: 4_762_440, time: 1_797_684_500 });
    // TxFilter.hash (field 3) carries the txid in protocol order: reversed from the displayed form.
    const reversed = TXID.match(/../g)!.reverse().join("");
    expect(requests.GetTransaction!.toString("hex")).toBe(`1a20${reversed}`);
    expect([...requests.GetBlock!]).toEqual([0x08, ...varint(4_762_440n)]);
  });

  it.each([
    ["in the mempool (height 0)", 0n],
    ["on an abandoned fork (height -1 as uint64)", 0xffff_ffff_ffff_ffffn],
  ])("says not_mined for a transaction %s", async (_label, height) => {
    const { lookup, requests } = await serve(rawTx(height), block(1n, 1n));
    expect(await lookup(TXID)).toEqual({ state: "not_mined" });
    expect(requests.GetBlock).toBeUndefined();
  });

  it.each<[string, Answer, Answer]>([
    ["the transaction lookup fails", "error", block(5n, 9n)],
    ["the block lookup fails", rawTx(5n), "error"],
    ["the server does not answer in time", "hang", block(5n, 9n)],
    ["the server answers with another block", rawTx(5n), block(6n, 9n)],
    ["the block has no time", rawTx(5n), block(5n, 0n)],
    ["the height is out of range", rawTx(5_000_000_000n), block(5n, 9n)],
    ["the response is not valid protobuf", Buffer.from([0x0a, 0xff]), block(5n, 9n)],
  ])("says unknown when %s", async (_label, tx, blk) => {
    const { lookup } = await serve(tx, blk);
    expect(await lookup(TXID)).toEqual({ state: "unknown" });
  });

  it("says unknown without a server, or for something that is not a txid", async () => {
    expect(await createBlockLookup(null)(TXID)).toEqual({ state: "unknown" });
    const { lookup, requests } = await serve(rawTx(5n), block(5n, 9n));
    expect(await lookup("nope")).toEqual({ state: "unknown" });
    expect(requests.GetTransaction).toBeUndefined();
  });
});
