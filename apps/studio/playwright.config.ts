import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

// As in the demo: Chrome by default; RIMP_E2E_BROWSERS=chrome,firefox,webkit for all three.
const channel = process.env.RIMP_E2E_CHANNEL ?? "chrome";
const browsers = (process.env.RIMP_E2E_BROWSERS ?? "chrome").split(",");
const projects = {
  chrome: { name: "chrome", use: channel === "chromium" ? {} : { channel } },
  firefox: { name: "firefox", use: { browserName: "firefox" as const } },
  webkit: { name: "webkit", use: { browserName: "webkit" as const } },
};
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  testDir: "e2e",
  reporter: "list",
  timeout: 120_000,
  // The tests share one registry, and two copies of one video in it are ambiguous by design.
  workers: 1,
  use: { baseURL: "http://localhost:5184", viewport: { width: 1300, height: 950 }, acceptDownloads: true },
  projects: browsers.map((b) => projects[b as keyof typeof projects]),
  webServer: [
    { command: "npm run dev -- --port 5184 --bypass-lock", url: "http://localhost:5184", reuseExistingServer: !process.env.CI },
    {
      // The demo's test page, used to check that what the studio published can be recovered by a player.
      command: "npm run dev -w @rimp/demo -- --port 5183 --strictPort --bypass-lock",
      cwd: "../..",
      url: "http://localhost:5183",
      reuseExistingServer: !process.env.CI,
    },
    {
      // A registry of the studio's own, on its own port, with one publisher whose key is made for the test.
      command: "node apps/studio/e2e/make-key.mjs && npm run dev -w @rimp/registry",
      cwd: "../..",
      url: "http://localhost:8788/v1/publishers/example.org/keys",
      reuseExistingServer: !process.env.CI,
      env: {
        PORT: "8788",
        REGISTRY_DATA: "memory",
        REGISTRY_SEED_FILE: here(".e2e/seed.json"),
        STUDIO_ORIGINS: "http://localhost:5184",
        REGISTRY_NO_LIMITS: "1",
      },
    },
  ],
});
