import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "services/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // Tests against a hosted database cross the network for every statement.
    ...(process.env.REGISTRY_TEST_DB === "neon" ? { testTimeout: 120_000, hookTimeout: 120_000 } : {}),
  },
});
