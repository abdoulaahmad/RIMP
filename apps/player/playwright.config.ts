import { defineConfig } from "@playwright/test";

const channel = process.env.RIMP_E2E_CHANNEL ?? "chrome";
const browsers = (process.env.RIMP_E2E_BROWSERS ?? "chrome").split(",");
const projects = {
  chrome: { name: "chrome", use: channel === "chromium" ? {} : { channel } },
  firefox: { name: "firefox", use: { browserName: "firefox" as const } },
  webkit: { name: "webkit", use: { browserName: "webkit" as const } },
};

export default defineConfig({
  testDir: "e2e",
  reporter: "list",
  timeout: 60_000,
  workers: 1,
  use: { baseURL: "http://localhost:5185", viewport: { width: 1200, height: 860 }, testIdAttribute: "data-test" },
  projects: browsers.map((b) => projects[b as keyof typeof projects]),
  webServer: [
    {
      command: "npm run dev -- --port 5185 --strictPort --bypass-lock",
      url: "http://localhost:5185",
      reuseExistingServer: !process.env.CI,
      env: { VITE_REGISTRY: "http://localhost:8798" },
    },
    {
      command: "npm run dev -w @rimp/registry",
      cwd: "../..",
      url: "http://localhost:8798/v1/publishers/example.org/keys",
      reuseExistingServer: !process.env.CI,
      env: {
        PORT: "8798",
        REGISTRY_DATA: "memory",
        REGISTRY_SEED_DEMO: "1",
        REGISTRY_DEV_TOKEN: "rimp_local_development_token_only_0000",
        REGISTRY_NO_LIMITS: "1",
      },
    },
  ],
});
