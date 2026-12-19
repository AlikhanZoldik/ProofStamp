import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { batchProblem, buildMerkleTree, leafNode, MAX_BATCH_FILES, MAX_PATH_LENGTH, parentNode, rootFromPath } from "./merkle.js";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const files = (n: number) => Array.from({ length: n }, (_, i) => digest(`file ${i}`));

// Independent reference using node:crypto, to cross-check the Web Crypto implementation.
const ref = (prefix: number, ...hex: string[]) =>
  createHash("sha256").update(Buffer.concat([Buffer.from([prefix]), ...hex.map((h) => Buffer.from(h, "hex"))])).digest("hex");

describe("merkle nodes", () => {
  it("separates leaves from inner nodes", async () => {
    const [a, b] = files(2) as [string, string];
    expect(await leafNode(a)).toBe(ref(0, a));
    expect(await parentNode(a, b)).toBe(ref(1, a, b));
    expect(await leafNode(a)).not.toBe(a);
  });

  it("builds the expected root for two and three files (odd node carried up, not duplicated)", async () => {
    const [a, b, c] = files(3) as [string, string, string];
    expect((await buildMerkleTree([a, b])).root).toBe(ref(1, ref(0, a), ref(0, b)));
    expect((await buildMerkleTree([a, b, c])).root).toBe(ref(1, ref(1, ref(0, a), ref(0, b)), ref(0, c)));
  });
});

describe("buildMerkleTree", () => {
  it.each([2, 3, 4, 5, 7, 8, 9, 33, MAX_BATCH_FILES])("gives every one of %i files a path to the root", async (n) => {
    const leaves = files(n);
    const tree = await buildMerkleTree(leaves);
    for (let i = 0; i < n; i++) {
      expect(tree.paths[i]!.length).toBeLessThanOrEqual(MAX_PATH_LENGTH);
      expect(await rootFromPath(leaves[i]!, tree.paths[i]!)).toBe(tree.root);
    }
  });

  it("depends on file order", async () => {
    const [a, b] = files(2) as [string, string];
    expect((await buildMerkleTree([a, b])).root).not.toBe((await buildMerkleTree([b, a])).root);
  });

  it("does not lead a modified file to the root", async () => {
    const leaves = files(5);
    const tree = await buildMerkleTree(leaves);
    expect(await rootFromPath(digest("file 2, edited"), tree.paths[2]!)).not.toBe(tree.root);
    // Another file's digest with this file's path does not work either.
    expect(await rootFromPath(leaves[3]!, tree.paths[2]!)).not.toBe(tree.root);
  });

  it.each([
    ["one file", files(1)],
    ["too many files", files(MAX_BATCH_FILES + 1)],
    ["a duplicate", [...files(2), files(1)[0]!]],
    ["an uppercase hash", [files(1)[0]!.toUpperCase(), files(2)[1]!]],
    ["a non-hash", ["abc", files(1)[0]!]],
  ])("rejects %s", async (_name, leaves) => {
    expect(batchProblem(leaves)).not.toBeNull();
    await expect(buildMerkleTree(leaves)).rejects.toThrow();
  });

  it("accepts a valid batch", () => {
    expect(batchProblem(files(3))).toBeNull();
    expect(batchProblem("nope")).not.toBeNull();
  });
});
