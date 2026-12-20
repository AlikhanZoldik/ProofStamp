import { describe, expect, it } from "vitest";
import { simulatedViewingKey, viewingKeyProblem } from "./viewingKey.js";

// Synthetic, format-only keys: not real viewing keys.
const testnetKey = "uviewtest1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(10);
const mainnetKey = "uview1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(10);

describe("viewingKeyProblem", () => {
  it("accepts a plausible key for the configured network", () => {
    expect(viewingKeyProblem(testnetKey, "testnet")).toBeNull();
    expect(viewingKeyProblem(mainnetKey, "mainnet")).toBeNull();
  });

  it("names the other network when the prefix is the other network's", () => {
    expect(viewingKeyProblem(mainnetKey, "testnet")).toMatch(/other network/);
    expect(viewingKeyProblem(testnetKey, "mainnet")).toMatch(/other network/);
  });

  it.each([
    ["not a string", 42],
    ["too short", "uviewtest1qqqq"],
    ["too long", "uviewtest1" + "q".repeat(2000)],
    ["spending key prefix", "secret-extended-key-test1" + "q".repeat(200)],
    ["uppercase", testnetKey.toUpperCase()],
    ["surrounding whitespace", ` ${testnetKey} `],
    ["newline inside", testnetKey.slice(0, 50) + "\n" + testnetKey.slice(50)],
    ["letter b after the prefix", testnetKey + "b"],
    ["digit 1 after the prefix", testnetKey + "1"],
    ["shell metacharacters", testnetKey + ";rm"],
    ["leading dash (option injection)", "-" + testnetKey],
  ])("rejects %s", (_label, value) => {
    expect(viewingKeyProblem(value, "testnet")).not.toBeNull();
  });

  it.each([
    ["12 words", Array(11).fill("abandon").concat("about").join(" ")],
    ["24 words", Array(23).fill("abandon").concat("art").join(" ")],
    ["24 words over several lines", Array(23).fill("abandon").concat("art").join("\n")],
  ])("warns that a %s seed phrase is not a viewing key", (_label, value) => {
    expect(viewingKeyProblem(value, "testnet")).toMatch(/seed phrase/);
  });

  it("warns that a spending key is not a viewing key", () => {
    expect(viewingKeyProblem("secret-extended-key-test1" + "q".repeat(200), "testnet")).toMatch(/spending key/);
  });

  it("accepts the simulated demo key's format", () => {
    expect(viewingKeyProblem(simulatedViewingKey("testnet"), "testnet")).toBeNull();
    expect(viewingKeyProblem(simulatedViewingKey("mainnet"), "mainnet")).toBeNull();
  });
});
