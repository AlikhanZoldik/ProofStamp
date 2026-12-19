import { describe, expect, it, vi } from "vitest";
import { parseZotsVersion, ZotsVersionProbe } from "./zotsVersion.js";
import type { ZotsRunner } from "./zotsRunner.js";

describe("parseZotsVersion", () => {
  it.each([
    ["zots 0.1.1\n", "0.1.1"],
    ["zots-cli 0.2.0\r\n", "0.2.0"],
    ["zots 0.2.0-nu8.1\n", "0.2.0-nu8.1"],
    ["\n  zots 1.0.0+build.5  \n", "1.0.0+build.5"],
  ])("reads %j", (stdout, expected) => {
    expect(parseZotsVersion(stdout)).toBe(expected);
  });

  it.each(["", "zots\n", "zots latest\n", "something 0.1.1\n", "zots 0.1.1 extra\n", "zots 0.1.1\u0007\n"])("rejects %j", (stdout) => {
    expect(parseZotsVersion(stdout)).toBeNull();
  });
});

describe("ZotsVersionProbe", () => {
  const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "", timedOut: false, truncated: false, spawnFailed: false });

  it("runs only --version and caches the result", async () => {
    let now = 0;
    const run = vi.fn<ZotsRunner>(async () => ok("zots 0.1.1\n"));
    const probe = new ZotsVersionProbe("/bin/zots", run, 1000, () => now);
    await probe.refresh();
    expect(probe.current()).toBe("0.1.1");
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[1]).toEqual(["--version"]);
    now = 2000;
    probe.current();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("reports unknown when zots fails or there is no binary", async () => {
    const failing = new ZotsVersionProbe("/bin/zots", async () => ({ ...ok("zots 0.1.1\n"), exitCode: 1 }));
    await failing.refresh();
    expect(failing.current()).toBeNull();
    const none = new ZotsVersionProbe(null, vi.fn<ZotsRunner>());
    await none.refresh();
    expect(none.current()).toBeNull();
  });
});
