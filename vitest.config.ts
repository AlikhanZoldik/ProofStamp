import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["shared/src/**/*.test.ts", "server/src/**/*.test.ts", "client/src/lib/**/*.test.ts"],
    environment: "node",
    // Vitest 5.1.2 on this Windows machine sometimes fails every suite at startup
    // ("failed to find the current suite" / "reading 'config'") before any test
    // runs. Forks and sequential files made it rarer but did not remove it, and
    // the cause is not known. A rerun passes; it is not a test failure.
    pool: "forks",
    fileParallelism: false,
  },
});
