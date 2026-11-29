// Checks a deployed copy of the demo in a real browser.
//   node e2e/live-check.mjs [address]     default https://rimp-demo.vercel.app
import { chromium } from "@playwright/test";

const address = process.argv[2] ?? "https://rimp-demo.vercel.app";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
const failed = [];
page.on("requestfailed", (r) => failed.push(r.url()));
await page.goto(address);
await page.waitForSelector("#status[data-state]", { timeout: 30000 });
const status = await page.locator("#status").textContent();
const pausedAt = (t) =>
  page.evaluate(
    (t) =>
      new Promise((done) => {
        const v = document.querySelector("video");
        v.addEventListener("seeked", () => done(), { once: true });
        v.currentTime = t;
      }),
    t,
  );
await pausedAt(4);
const first = await page.locator(".rimp-hotspot").count();
await pausedAt(20);
const later = await page.locator(".rimp-hotspot").count();
await page.locator('.rimp-hotspot[data-rimp-id="about"]').click();
const dialog = await page.locator("dialog.rimp-dialog h2").textContent();
console.log(JSON.stringify({ address, status, hotspotsAt4s: first, hotspotsAt20s: later, dialog, failedRequests: failed.length }, null, 1));
await browser.close();
process.exitCode = status?.includes("signed by") && first === 1 && later === 2 && dialog === "About this demo" ? 0 : 1;
