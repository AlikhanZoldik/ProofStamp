import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["shared/src/**/*.test.ts", "server/src/**/*.test.ts"],
    environment: "node",
    // Vitest 5.1.2 on this Windows machine intermittently failed every suite at
    // startup ("failed to find the current suite" / "reading 'config'") when
    // test files ran in parallel workers. The cause is not known. Running files
    // one after another avoids it; the whole suite still takes a few seconds.
    pool: "forks",
    fileParallelism: false,
  },
});
