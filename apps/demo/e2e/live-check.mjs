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

// The recovery page: allow the lookup, then two copies recover and the stranger does not.
{
  const browser2 = await chromium.launch({ channel: "chrome" });
  const page2 = await browser2.newPage({ viewport: { width: 1200, height: 1000 } });
  const sent = [];
  page2.on("request", (q) => {
    if (q.url().includes("/v1/")) sent.push(new URL(q.url()).origin);
  });
  await page2.goto(`${address}/recover.html`);
  await page2.locator("#consent-yes").click();
  const text = {};
  for (const id of ["original", "clip-a", "clip-b", "clip-c"]) {
    await page2.waitForSelector(`#${id}-status[data-state]`, { timeout: 60000 });
    text[id] = await page2.locator(`#${id}-status`).textContent();
  }
  // Pause the trimmed copy 2 s in: the first button should be there.
  await page2.evaluate(
    () =>
      new Promise((done) => {
        const v = document.querySelector("#clip-a");
        v.addEventListener("seeked", () => done(), { once: true });
        v.currentTime = 2;
      }),
  );
  const hotspot = await page2.locator("#clip-a ~ .rimp-overlay .rimp-hotspot").first().getAttribute("aria-label");
  console.log(JSON.stringify({ page: "recover.html", ...text, hotspotOnTrimmedCopyAt2s: hotspot, registriesContacted: [...new Set(sent)] }, null, 1));
  await browser2.close();
  if (!text["clip-a"].startsWith("Recovered") || !text["clip-b"].startsWith("Recovered") || !text["clip-c"].startsWith("No interactions") || hotspot !== "Read the docs") process.exitCode = 1;
}
