import { describe, expect, it } from "vitest";
import { RateLimiter, rateLimitKey } from "./rateLimiter.js";

describe("RateLimiter", () => {
  it("allows max requests per window per key, then reports when to retry", () => {
    let now = 1_000_000;
    const limiter = new RateLimiter({ max: 2, windowMs: 60_000 }, () => now);
    expect(limiter.hit("a")).toEqual({ allowed: true });
    expect(limiter.hit("a")).toEqual({ allowed: true });
    now += 15_000;
    expect(limiter.hit("a")).toEqual({ allowed: false, retryAfterSeconds: 45 });
    expect(limiter.hit("b")).toEqual({ allowed: true });
  });

  it("opens a new window once the old one has passed", () => {
    let now = 0;
    const limiter = new RateLimiter({ max: 1, windowMs: 1_000 }, () => now);
    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(false);
    now = 1_000;
    expect(limiter.hit("a").allowed).toBe(true);
  });

  it("never asks to wait less than one second", () => {
    let now = 0;
    const limiter = new RateLimiter({ max: 1, windowMs: 1_000 }, () => now);
    limiter.hit("a");
    now = 999;
    expect(limiter.hit("a")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it("is off when max is 0", () => {
    const limiter = new RateLimiter({ max: 0, windowMs: 1_000 });
    for (let i = 0; i < 100; i++) expect(limiter.hit("a").allowed).toBe(true);
  });
});

describe("rateLimitKey", () => {
  it("keys IPv4 and IPv4-mapped IPv6 by the full address", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("keys IPv6 by its /64 prefix", () => {
    expect(rateLimitKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:0db8:0001:0002::1")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitKey("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });
});
