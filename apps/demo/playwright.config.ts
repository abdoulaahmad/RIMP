import { defineConfig } from "@playwright/test";

// Uses the Chrome already installed on the machine. Set RIMP_E2E_CHANNEL to
// another channel, or to "chromium" after `npx playwright install chromium`.
const channel = process.env.RIMP_E2E_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "e2e",
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    ...(channel === "chromium" ? {} : { channel }),
    viewport: { width: 1000, height: 900 },
  },
  webServer: {
    command: "npm run build && npm run preview -- --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
  },
});
