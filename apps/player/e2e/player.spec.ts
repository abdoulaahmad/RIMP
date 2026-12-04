import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const REGISTRY = "http://localhost:8798";
const TOKEN = "rimp_local_development_token_only_0000";
const demoPath = (rel: string) => fileURLToPath(new URL(`../../demo/${rel}`, import.meta.url));
const trailerMp4 = demoPath("public/trailer.mp4");
const trailerJws = demoPath("public/trailer.rimp.jws");
const trailerRfp = demoPath("public/trailer.rfp");
const trimmedCopyMp4 = demoPath("public/copies/clip-a.mp4");
const demoTrustPolicy = readFileSync(demoPath("src/trust-policy.json"), "utf8");

test.beforeAll(async ({ request }) => {
  const response = await request.post(`${REGISTRY}/v1/media`, {
    headers: { authorization: `Bearer ${TOKEN}` },
    data: {
      envelope: readFileSync(trailerJws, "utf8").trim(),
      fingerprint: readFileSync(trailerRfp).toString("base64url"),
    },
  });
  expect([201, 409]).toContain(response.status());
});

test("opens local video with paired .rimp.jws sidecar offline, renders timeline markers, and jumps to hotspots", async ({ page }) => {
  const registryHits: string[] = [];
  page.on("request", (req) => {
    if (req.url().startsWith(REGISTRY)) registryHits.push(req.url());
  });

  await page.goto("/");

  // Import the demo publisher key via the Trusted Publishers drawer.
  await page.getByTestId("open-trust").click();
  await page.getByTestId("import-policy-input").fill(demoTrustPolicy);
  await page.getByTestId("import-policy-btn").click();
  await page.getByTestId("trust-manager-close").click();
  await expect(page.locator("#trust-count")).toHaveText("1");

  // Open local trailer.mp4 and trailer.rimp.jws together.
  await page.locator("#file-input").setInputFiles([trailerMp4, trailerJws]);
  await expect(page.getByTestId("player-status")).toContainText("Verified 4 interactions from sidecar, signed by example.org");
  // 4 interactions occupy 3 non-overlapping timeline segments ("about" + "watch-again" share 16s..24s).
  await expect(page.locator("#marker-summary")).toHaveText("4 hotspots");
  await expect(page.locator(".timeline-marker")).toHaveCount(3);

  // Clicking a timeline marker pauses inside that hotspot interval and displays the overlay button.
  await page.locator('.timeline-marker[data-marker-id="copy-install"]').click();
  await expect(page.locator('.rimp-hotspot[data-rimp-id="copy-install"]')).toBeVisible();
  await expect(page.locator("#actions-dock .rimp-actions button")).toContainText(["Copy the install command"]);

  // Fullscreen & viewport relayout check (S5-10): hotspot stays aligned over the drawn button
  // both before and after resizing / entering container fullscreen.
  const checkOverlap = async () => {
    const box = (await page.locator("video").boundingBox())!;
    const spot = (await page.locator('.rimp-hotspot[data-rimp-id="copy-install"]').boundingBox())!;
    const want = { x: box.x + 0.36 * box.width, y: box.y + 0.6 * box.height, width: 0.28 * box.width, height: 0.12 * box.height };
    const iw = Math.max(0, Math.min(spot.x + spot.width, want.x + want.width) - Math.max(spot.x, want.x));
    const ih = Math.max(0, Math.min(spot.y + spot.height, want.y + want.height) - Math.max(spot.y, want.y));
    return (iw * ih) / (spot.width * spot.height + want.width * want.height - iw * ih);
  };
  expect(await checkOverlap()).toBeGreaterThanOrEqual(0.85);

  await page.locator("#btn-fullscreen").click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(checkOverlap).toBeGreaterThanOrEqual(0.85);
  await page.setViewportSize({ width: 1200, height: 860 });

  // Sidecar had empty registries, so no network request was sent to the registry at all.
  expect(registryHits).toEqual([]);
});

test("discovers an unpinned publisher on a stripped, trimmed copy and enforces explicit Trust-on-First-Sight", async ({ page }) => {
  const outboundBodies: number[] = [];
  page.on("request", (req) => {
    if (req.url().startsWith(REGISTRY)) {
      outboundBodies.push(req.postDataBuffer()?.byteLength ?? 0);
    }
  });

  await page.goto("/");
  await expect(page.locator("#trust-count")).toHaveText("0");

  // Open stripped, trimmed copy (426x240, starts 3.3s into original) with no sidecar and no trusted publishers.
  await page.locator("#file-input").setInputFiles(trimmedCopyMp4);

  // Consent banner must appear before contacting the registry.
  await expect(page.locator("#consent-banner")).toBeVisible();
  expect(outboundBodies).toEqual([]);
  await page.locator("#consent-allow").click();

  // Trust-on-First-Sight dialog must appear with Ignore focused by default.
  const tofu = page.getByTestId("tofu-dialog");
  await expect(tofu).toBeVisible({ timeout: 30_000 });
  await expect(tofu).toContainText("example.org");
  await expect(page.getByTestId("tofu-ignore")).toBeFocused();

  // Ignoring leaves ordinary playback with zero hotspots and zero trusted publishers.
  await page.getByTestId("tofu-ignore").click();
  await expect(page.locator(".timeline-marker")).toHaveCount(0);
  await expect(page.locator("#trust-count")).toHaveText("0");

  // Re-run lookup and choose "Always trust example.org".
  await page.locator("#btn-retry-lookup").click();
  await page.locator("#consent-allow").click();
  await expect(tofu).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("tofu-always").click();

  // Key is now pinned, recovery completes, and hotspots appear on the shifted timeline.
  await expect(page.locator("#trust-count")).toHaveText("1");
  await expect(page.getByTestId("player-status")).toContainText("Recovered 4 interactions, signed by example.org", { timeout: 30_000 });
  await expect(page.locator("#marker-summary")).toHaveText("4 hotspots");
  await expect(page.locator(".timeline-marker")).toHaveCount(3);

  // Click the merged final segment ("about" + "watch-again") and verify BOTH hotspots open over the trimmed copy.
  await page.locator('.timeline-marker[data-marker-id="about"]').click();
  await expect(page.locator('.rimp-hotspot[data-rimp-id="about"]')).toBeVisible();
  await expect(page.locator('.rimp-hotspot[data-rimp-id="watch-again"]')).toBeVisible();

  // Only tiny descriptor requests ever left the browser (never video bytes).
  expect(outboundBodies.length).toBeGreaterThan(0);
  for (const bytes of outboundBodies) expect(bytes).toBeLessThan(8192);
});
