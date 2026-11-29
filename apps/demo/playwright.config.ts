import { defineConfig } from "@playwright/test";

// Chrome: uses the one installed on the machine. Set RIMP_E2E_CHANNEL to another channel,
// or to "chromium" after `npx playwright install chromium`.
// Other engines: RIMP_E2E_BROWSERS=chrome,firefox,webkit after `npx playwright install firefox webkit`.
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
  use: { baseURL: "http://localhost:5183", viewport: { width: 1000, height: 900 } },
  projects: browsers.map((b) => projects[b as keyof typeof projects]),
  // The development server is used so that the test harness page in e2e/ is served too.
  webServer: [
    {
      command: "npm run dev -- --port 5183 --strictPort --bypass-lock",
      url: "http://localhost:5183",
      reuseExistingServer: !process.env.CI,
      // The tests have a registry of their own, on a port a developer's own local registry does not use.
      env: { VITE_REGISTRY: "http://localhost:8797" },
    },
    {
      // A local registry on another origin, with an empty in-memory database and the demo publisher.
      command: "npm run dev -w @rimp/registry",
      cwd: "../..",
      url: "http://localhost:8797/v1/publishers/example.org/keys",
      reuseExistingServer: !process.env.CI,
      env: {
        PORT: "8797",
        REGISTRY_DATA: "memory",
        REGISTRY_SEED_DEMO: "1",
        REGISTRY_DEV_TOKEN: "rimp_local_development_token_only_0000",
        REGISTRY_NO_LIMITS: "1",
      },
    },
  ],
});
