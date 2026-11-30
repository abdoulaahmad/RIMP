import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";

// A browser given only a stripped copy: no manifest, no file name, no metadata.
const REGISTRY = "http://localhost:8797";
const TOKEN = "rimp_local_development_token_only_0000";
const TRAILER = "urn:uuid:27301263-55e9-4646-abae-ee3b9e444cee";
const file = (name: string) => readFileSync(new URL(name, import.meta.url));
const publicKey = (JSON.parse(file("../src/trust-policy.json").toString()) as { publishers: Record<string, { keys: { publicKey: string }[] }> }).publishers["example.org"]!.keys[0]!.publicKey;

interface Outcome {
  status: {
    state: string;
    reason?: string;
    manifest?: { mediaId: string };
    recovered?: { offsetMs: number; uncertaintyMs: number; support: number; samples: number; method: string; timing: { sampleMs: number; totalMs: number } };
  };
  asked: string[];
  /** The status after the offset has been narrowed; the same as `status` when it was not. */
  refined: { recovered?: { offsetMs: number; uncertaintyMs: number; refined?: { changes: number; reads: number; ms: number } } };
}

async function recoverInto(page: Page, src: string, consent?: "accept" | "decline"): Promise<Outcome> {
  await page.goto("/e2e/harness.html");
  await page.locator("body[data-ready]").waitFor();
  return page.evaluate(
    ([s, r, k, c]) => (window as unknown as { recoverInto(s: string, r: string, k: string, c?: string): Promise<Outcome> }).recoverInto(s, r, k, c),
    [src, REGISTRY, publicKey, consent] as const,
  );
}
async function pausedAt(page: Page, seconds: number) {
  await page.evaluate(async (t) => {
    const v = document.querySelector("video")!;
    v.pause();
    await new Promise<void>((done) => {
      v.addEventListener("seeked", () => done(), { once: true });
      v.currentTime = t;
    });
  }, seconds);
}
const shown = (page: Page) => page.locator(".rimp-hotspot").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.rimpId));

/** Intersection over union of a hotspot and where its button is drawn, as fractions of a box on screen. */
async function overlap(page: Page, id: string, picture: { x: number; y: number; width: number; height: number }, region: [number, number, number, number]) {
  const spot = (await page.locator(`.rimp-hotspot[data-rimp-id="${id}"]`).boundingBox())!;
  const want = { x: picture.x + region[0] * picture.width, y: picture.y + region[1] * picture.height, width: region[2] * picture.width, height: region[3] * picture.height };
  const w = Math.max(0, Math.min(spot.x + spot.width, want.x + want.width) - Math.max(spot.x, want.x));
  const h = Math.max(0, Math.min(spot.y + spot.height, want.y + want.height) - Math.max(spot.y, want.y));
  return (w * h) / (spot.width * spot.height + want.width * want.height - w * h);
}

test.describe.configure({ timeout: 120_000 });

test.beforeAll(async ({ request }) => {
  const response = await request.post(`${REGISTRY}/v1/media`, {
    headers: { authorization: `Bearer ${TOKEN}` },
    data: { envelope: file("../public/trailer.rimp.jws").toString("utf8").trim(), fingerprint: file("../public/trailer.rfp").toString("base64url") },
  });
  expect([201, 409]).toContain(response.status());
});

test("a trimmed, shrunken copy with no manifest recovers its hotspots at the right time and place (TC-10, TC-11, TC-12)", async ({ page, browserName }) => {
  // The copy starts 3.3 s into the trailer and is 426 x 240.
  const { status, refined } = await recoverInto(page, "/e2e/assets/trailer-trimmed-small.mp4");
  expect(status.state).toBe("active");
  expect(status.manifest!.mediaId).toBe(TRAILER);
  const r = status.recovered!;
  expect(Math.abs(r.offsetMs - 3300)).toBeLessThanOrEqual(r.uncertaintyMs);
  expect(r.uncertaintyMs).toBeLessThanOrEqual(550);
  // Hotspots were in place at `status`; the narrowing came afterwards and must stay honest.
  const fine = refined.recovered!;
  expect(Math.abs(fine.offsetMs - 3300)).toBeLessThanOrEqual(fine.uncertaintyMs);
  expect(fine.uncertaintyMs).toBeLessThanOrEqual(r.uncertaintyMs);

  // Copy time 2 s is trailer time 5.3 s: the "Read the docs" button (1 s to 8 s).
  await pausedAt(page, 2);
  expect(await shown(page)).toEqual(["read-docs"]);
  const video = (await page.locator("video").boundingBox())!;
  const iou = await overlap(page, "read-docs", video, [0.36, 0.6, 0.28, 0.12]);
  expect(iou).toBeGreaterThanOrEqual(0.85);

  // Copy time 14 s is trailer time 17.3 s: two buttons (16 s to 24 s).
  await pausedAt(page, 14);
  expect(await shown(page)).toEqual(["about", "watch-again"]);

  // The cut from the first button to the second is at trailer time 8 s, copy time 4.7 s.
  // Step across it and record what shows. Nothing may show on the wrong side.
  let lastFirst = -1;
  let firstSecond = -1;
  for (let ms = 3500; ms <= 6000; ms += 100) {
    await pausedAt(page, ms / 1000);
    const ids = await shown(page);
    if (ids.includes("read-docs")) {
      expect(ms).toBeLessThan(4700);
      lastFirst = ms;
    }
    if (ids.includes("copy-install")) {
      expect(ms).toBeGreaterThanOrEqual(4700);
      if (firstSecond < 0) firstSecond = ms;
    }
  }
  console.log(
    `[measure] ${browserName} recovery by ${r.method}: offset ${r.offsetMs} ms (true 3300), uncertainty ±${r.uncertaintyMs} ms, ${r.support}/${r.samples} samples; ` +
      `sampling ${Math.round(r.timing.sampleMs)} ms, total ${Math.round(r.timing.totalMs)} ms; overlap ${iou.toFixed(3)}; ` +
      (fine.refined ? `narrowed to ${fine.offsetMs} ms ±${fine.uncertaintyMs} ms from ${fine.refined.changes} scene changes in ${Math.round(fine.refined.ms)} ms more; ` : "not narrowed; ") +
      `at the 4700 ms cut the first button was last shown at ${lastFirst} ms and the second first shown at ${firstSecond} ms`,
  );
  expect(lastFirst).toBeGreaterThan(3500);
  expect(firstSecond).toBeGreaterThan(0);
});

test("a seek action on a recovered manifest lands at the right place in the copy", async ({ page }) => {
  await recoverInto(page, "/e2e/assets/trailer-trimmed-small.mp4");
  await pausedAt(page, 14);
  await page.locator('.rimp-hotspot[data-rimp-id="watch-again"]').click();
  // The target is trailer time 0, which is before the copy begins: it goes to the copy's start.
  await expect.poll(() => page.evaluate(() => document.querySelector("video")!.currentTime)).toBe(0);
});

test("a copy padded with black bars places hotspots over the picture, not the bars (FR-23, TC-12)", async ({ page, browserName }) => {
  // 640 x 360 picture inside a 640 x 640 frame, starting at row 140.
  const { status } = await recoverInto(page, "/e2e/assets/trailer-padded.mp4");
  expect(status.state).toBe("active");
  expect(Math.abs(status.recovered!.offsetMs)).toBeLessThanOrEqual(status.recovered!.uncertaintyMs);
  await pausedAt(page, 4);
  expect(await shown(page)).toEqual(["read-docs"]);
  const video = (await page.locator("video").boundingBox())!;
  const picture = { x: video.x, y: video.y + (140 / 640) * video.height, width: video.width, height: (360 / 640) * video.height };
  const iou = await overlap(page, "read-docs", picture, [0.36, 0.6, 0.28, 0.12]);
  console.log(`[measure] ${browserName} padded copy: offset ${status.recovered!.offsetMs} ms (true 0), uncertainty ±${status.recovered!.uncertaintyMs} ms; overlap ${iou.toFixed(3)}`);
  expect(iou).toBeGreaterThanOrEqual(0.85);
});

test("an unrelated video shows nothing and plays as usual (FR-24, TC-1)", async ({ page }) => {
  const { status } = await recoverInto(page, "/e2e/assets/unrelated.mp4");
  expect(status).toEqual({ state: "inactive", reason: "no registry recognised this video" });
  await expect(page.locator("#wrap > *")).toHaveCount(1);
  await page.evaluate(() => document.querySelector("video")!.play());
  await page.waitForFunction(() => document.querySelector("video")!.currentTime > 0.3);
});

test("nothing is sent to a registry until consent is given, and declining means ordinary playback (FR-26)", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (q) => {
    if (q.url().startsWith(REGISTRY)) calls.push(q.url());
  });
  const declined = await recoverInto(page, "/e2e/assets/trailer-trimmed-small.mp4", "decline");
  expect(declined.status).toEqual({ state: "inactive", reason: "looking this video up was declined" });
  expect(declined.asked).toEqual([REGISTRY]);
  expect(calls).toEqual([]);

  const accepted = await recoverInto(page, "/e2e/assets/trailer-trimmed-small.mp4", "accept");
  expect(accepted.status.state).toBe("active");
  expect(accepted.asked).toEqual([REGISTRY]);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every((u) => u.startsWith(`${REGISTRY}/v1/`))).toBe(true);
});

test("a registry that cannot be reached means ordinary playback (FR-24)", async ({ page }) => {
  await page.route(`${REGISTRY}/**`, (route) => route.abort());
  const { status } = await recoverInto(page, "/e2e/assets/trailer-trimmed-small.mp4");
  expect(status).toEqual({ state: "inactive", reason: "no registry recognised this video" });
  await expect(page.locator("#wrap > *")).toHaveCount(1);
});

test("the demo's recovery page asks first, then recovers the two copies and leaves the stranger alone", async ({ page }) => {
  await page.goto("/recover.html");
  await expect(page.locator("#original-status")).toHaveAttribute("data-state", "active");
  // Nothing is looked up until the visitor allows it.
  await expect(page.locator("#consent")).toBeVisible();
  await expect(page.locator("#consent-registry")).toHaveText("localhost:8797");
  await expect(page.locator("#clip-a-status")).not.toHaveAttribute("data-state", /.+/);
  await page.locator("#consent-yes").click();
  await expect(page.locator("#clip-a-status")).toHaveAttribute("data-state", "active", { timeout: 30_000 });
  await expect(page.locator("#clip-b-status")).toHaveAttribute("data-state", "active", { timeout: 30_000 });
  await expect(page.locator("#clip-c-status")).toHaveAttribute("data-state", "inactive", { timeout: 30_000 });
  await expect(page.locator("#clip-a-status")).toContainText("signed by example.org");
  await expect(page.locator("#clip-c-status")).toContainText("no registry recognised this video");
});

test("a video file the visitor chooses is recovered on the demo's recovery page, without being uploaded", async ({ page }) => {
  const sent: { url: string; bytes: number }[] = [];
  page.on("request", (r) => r.method() !== "GET" && sent.push({ url: r.url(), bytes: (r.postData() ?? "").length }));
  await page.goto("/recover.html");
  await expect(page.locator("#own-status")).toHaveText("No file chosen.");
  await page.locator("#own-file").setInputFiles({ name: "my-copy.mp4", mimeType: "video/mp4", buffer: file("assets/trailer-trimmed-small.mp4") });
  // The question is at the top of the page and the card at the bottom: it must come into view, and the card must say what it waits for.
  await expect(page.locator("#consent")).toBeInViewport();
  await expect(page.locator("#own-status")).toContainText("Waiting for your answer");
  await page.locator("#consent-yes").click();
  await expect(page.locator("#own-status")).toContainText("Recovered 4 interactions, signed by example.org", { timeout: 30_000 });
  // Copy time 2 s is trailer time 5.3 s: the first button.
  await page.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>("#own")!;
    return new Promise<void>((done) => {
      v.addEventListener("seeked", () => done(), { once: true });
      v.currentTime = 2;
    });
  });
  await expect(page.locator(".card:has(#own) .rimp-hotspot")).toHaveAttribute("aria-label", "Read the docs");
  // Only fingerprints left the page: a few small requests to the registry, nothing the size of the video.
  expect(sent.length).toBeGreaterThan(0);
  for (const r of sent) {
    expect(r.url.startsWith(REGISTRY)).toBe(true);
    expect(r.bytes).toBeLessThan(10_000);
  }
});

test("declining on the demo's recovery page leaves every stripped video as an ordinary video", async ({ page }) => {
  await page.goto("/recover.html");
  await page.locator("#consent-no").click();
  for (const id of ["clip-a", "clip-b", "clip-c"]) await expect(page.locator(`#${id}-status`)).toContainText("looking this video up was declined");
  await expect(page.locator(".rimp-overlay")).toHaveCount(1); // only the original's
});

test.describe("a video the page may not read", () => {
  // A real second origin that serves the video without cross-origin headers.
  let server: Server;
  let address = "";
  test.beforeAll(async () => {
    const body = file("assets/trailer-trimmed-small.mp4");
    server = createServer((req, res) => {
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      const from = range ? Number(range[1]) : 0;
      const to = range && range[2] ? Number(range[2]) : body.length - 1;
      res.writeHead(range ? 206 : 200, {
        "content-type": "video/mp4",
        "accept-ranges": "bytes",
        "content-length": to - from + 1,
        ...(range ? { "content-range": `bytes ${from}-${to}/${body.length}` } : {}),
      });
      res.end(body.subarray(from, to + 1));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/clip.mp4`;
  });
  test.afterAll(() => void server.close());

  test("it plays as usual, and nothing is shown (FR-24)", async ({ page }) => {
    await page.goto("/e2e/harness.html");
    await page.locator("body[data-ready]").waitFor();
    const outcome = await page.evaluate(
      ([s, r, k]) => (window as unknown as { recoverInto(s: string, r: string, k: string): Promise<Outcome> }).recoverInto(s, r, k),
      [address, REGISTRY, publicKey] as const,
    );
    expect(outcome.status.state).toBe("inactive");
    await expect(page.locator("#wrap > *")).toHaveCount(1);
    // The viewer's own player is unaffected: it has loaded the video.
    expect(await page.evaluate(() => document.querySelector("video")!.videoWidth)).toBe(426);
  });
});
