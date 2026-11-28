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
  use: { baseURL: "http://localhost:5173", viewport: { width: 1000, height: 900 } },
  projects: browsers.map((b) => projects[b as keyof typeof projects]),
  // The development server is used so that the test harness page in e2e/ is served too.
  webServer: {
    command: "npm run dev -- --port 5173 --strictPort",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
  },
});
