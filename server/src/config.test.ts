import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config.js";

const ABS_BIN = process.platform === "win32" ? "C:\\tools\\zots.exe" : "/usr/local/bin/zots";

describe("loadConfig", () => {
  it("defaults to testnet with live verification disabled", () => {
    const config = loadConfig({});
    expect(config.liveVerifyEnabled).toBe(false);
    expect(config.seedConfigured).toBe(false);
    expect(config.zotsBin).toBeNull();
    expect(config.host).toBe("127.0.0.1");
  });

  it("accepts an explicit testnet", () => {
    expect(() => loadConfig({ ZOTS_NETWORK: "testnet" })).not.toThrow();
  });

  it.each(["mainnet", "Testnet", "main"])("refuses to start with ZOTS_NETWORK=%s", (network) => {
    expect(() => loadConfig({ ZOTS_NETWORK: network })).toThrow(ConfigError);
  });

  it("does not include the network value in the error", () => {
    try {
      loadConfig({ ZOTS_NETWORK: "secret-looking-value" });
      throw new Error("expected ConfigError");
    } catch (error) {
      expect((error as Error).message).not.toContain("secret-looking-value");
    }
  });

  it("enables live verification only for the exact value true", () => {
    expect(loadConfig({ PROOFSTAMP_ENABLE_LIVE_VERIFY: "true" }).liveVerifyEnabled).toBe(true);
    for (const value of ["1", "yes", "TRUE", " true", ""]) {
      expect(loadConfig({ PROOFSTAMP_ENABLE_LIVE_VERIFY: value }).liveVerifyEnabled).toBe(false);
    }
  });

  it("reports only whether a seed is configured", () => {
    const config = loadConfig({ ZOTS_SEED: "placeholder words for a test" });
    expect(config.seedConfigured).toBe(true);
    expect(JSON.stringify(config)).not.toContain("placeholder words");
    expect(loadConfig({ ZOTS_SEED: "   " }).seedConfigured).toBe(false);
  });

  it("requires ZOTS_BIN to be an absolute path", () => {
    expect(() => loadConfig({ ZOTS_BIN: "zots" })).toThrow(ConfigError);
    expect(loadConfig({ ZOTS_BIN: ABS_BIN }).zotsBin).toBe(ABS_BIN);
  });

  it("validates PORT", () => {
    expect(loadConfig({ PORT: "9000" }).port).toBe(9000);
    expect(() => loadConfig({ PORT: "0" })).toThrow(ConfigError);
    expect(() => loadConfig({ PORT: "abc" })).toThrow(ConfigError);
  });
});
