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

  it.each(["Testnet", "main", "MAINNET", "regtest"])("refuses to start with ZOTS_NETWORK=%s", (network) => {
    expect(() => loadConfig({ ZOTS_NETWORK: network })).toThrow(ConfigError);
  });

  it("refuses mainnet unless PROOFSTAMP_ALLOW_MAINNET is exactly true", () => {
    expect(() => loadConfig({ ZOTS_NETWORK: "mainnet" })).toThrow(ConfigError);
    expect(() => loadConfig({ ZOTS_NETWORK: "mainnet", PROOFSTAMP_ALLOW_MAINNET: "1" })).toThrow(ConfigError);
    expect(loadConfig({ ZOTS_NETWORK: "mainnet", PROOFSTAMP_ALLOW_MAINNET: "true", PROOFSTAMP_SIMULATE: "true" }).network).toBe("mainnet");
    expect(loadConfig({}).network).toBe("testnet");
    expect(loadConfig({ PROOFSTAMP_ALLOW_MAINNET: "true" }).network).toBe("testnet");
  });

  it("enables simulation only for the exact value true", () => {
    expect(loadConfig({}).simulate).toBe(false);
    expect(loadConfig({ PROOFSTAMP_SIMULATE: "yes" }).simulate).toBe(false);
    expect(loadConfig({ PROOFSTAMP_SIMULATE: "true" }).simulate).toBe(true);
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

  it("refuses mainnet with the real zots, even with PROOFSTAMP_ALLOW_MAINNET=true (zots supports only testnet)", () => {
    expect(() => loadConfig({ ZOTS_NETWORK: "mainnet", PROOFSTAMP_ALLOW_MAINNET: "true" })).toThrow(/supports only testnet/);
    expect(() => loadConfig({ ZOTS_NETWORK: "mainnet", PROOFSTAMP_ALLOW_MAINNET: "true", ZOTS_BIN: "/usr/local/bin/zots" })).toThrow(ConfigError);
    expect(() => loadConfig({ ZOTS_NETWORK: "mainnet", PROOFSTAMP_SIMULATE: "true" })).toThrow(ConfigError);
  });

  it("has default per-IP limits that can be changed or turned off", () => {
    expect(loadConfig({}).stampRateLimit).toEqual({ max: 6, windowMs: 3_600_000 });
    expect(loadConfig({}).verifyRateLimit.max).toBe(60);
    expect(loadConfig({ PROOFSTAMP_STAMP_LIMIT_PER_HOUR: "0" }).stampRateLimit.max).toBe(0);
    expect(loadConfig({}).stampDailyLimit).toEqual({ max: 48, windowMs: 86_400_000 });
    expect(loadConfig({ ZOTS_NETWORK: "mainnet", PROOFSTAMP_ALLOW_MAINNET: "true", PROOFSTAMP_SIMULATE: "true" }).stampDailyLimit.max).toBe(10);
    expect(loadConfig({ PROOFSTAMP_STAMP_LIMIT_PER_DAY: "3" }).stampDailyLimit.max).toBe(3);
    expect(loadConfig({ PROOFSTAMP_STAMP_LIMIT_PER_DAY: "0" }).stampDailyLimit.max).toBe(0);
    expect(() => loadConfig({ PROOFSTAMP_STAMP_LIMIT_PER_DAY: "-1" })).toThrow(/PROOFSTAMP_STAMP_LIMIT_PER_DAY/);
    expect(loadConfig({ PROOFSTAMP_VERIFY_LIMIT_PER_HOUR: " 5 " }).verifyRateLimit.max).toBe(5);
    for (const bad of ["-1", "1.5", "ten", "1e3"]) {
      expect(() => loadConfig({ PROOFSTAMP_STAMP_LIMIT_PER_HOUR: bad })).toThrow(ConfigError);
    }
  });

  it("trusts a proxy only for the exact value true", () => {
    expect(loadConfig({}).trustProxy).toBe(false);
    expect(loadConfig({ PROOFSTAMP_TRUST_PROXY: "1" }).trustProxy).toBe(false);
    expect(loadConfig({ PROOFSTAMP_TRUST_PROXY: "true" }).trustProxy).toBe(true);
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

  it("takes the lightwalletd server zots uses, with the public testnet one as default", () => {
    expect(loadConfig({}).lightwalletd?.host).toBe("testnet.zec.rocks");
    expect(loadConfig({ ZOTS_LIGHTWALLETD: "" }).lightwalletd?.host).toBe("testnet.zec.rocks");
    expect(loadConfig({ ZOTS_LIGHTWALLETD: "http://127.0.0.1:9067" }).lightwalletd?.host).toBe("127.0.0.1:9067");
    expect(loadConfig({ ZOTS_LIGHTWALLETD: "not a url" }).lightwalletd).toBeNull();
    expect(loadConfig({ ZOTS_LIGHTWALLETD: "file:///etc/passwd" }).lightwalletd).toBeNull();
  });
});
