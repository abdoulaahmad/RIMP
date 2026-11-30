import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// The sprint's acceptance: the trailer is authored in the studio from nothing
// but the video file, signed, registered, and then recovered by a player from
// a stripped, trimmed, shrunken copy.
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const TRAILER = here("../../demo/public/trailer.mp4");
const KEY = here("../.e2e/private-key.jwk");
const REGISTRY = "http://localhost:8788";
const TOKEN = "rimp_studio_test_token_only_000000000";
const t = (page: Page, name: string) => page.locator(`[data-test="${name}"]`);

// The same video registered twice under different media IDs is, rightly, ambiguous to a
// player. So every test takes back what it registered, and tests run one at a time.
const registered: [string, number][] = [];
test.afterEach(async () => {
  for (const [mediaId, revision] of registered.splice(0)) {
    await fetch(`${REGISTRY}/v1/manifests/${mediaId.slice(9)}/${revision}/revoke`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } });
  }
});

/** Everything the page sent, to show what did and did not leave it. */
function watchRequests(page: Page) {
  const seen: { url: string; method: string; body: string }[] = [];
  page.on("request", (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() ?? "" }));
  return seen;
}

async function openTrailer(page: Page) {
  await page.goto("/");
  await t(page, "video-file").setInputFiles(TRAILER);
  await expect(t(page, "video-name")).toContainText("1280 × 720");
  await expect(t(page, "regions")).toBeVisible();
}

async function goTo(page: Page, seconds: number) {
  await page.evaluate((s) => {
    const v = document.querySelector<HTMLVideoElement>('[data-test="edit-video"]')!;
    return new Promise<void>((done) => {
      v.addEventListener("seeked", () => done(), { once: true });
      v.currentTime = s;
    });
  }, seconds);
}

/** Drag a rectangle given as fractions of the picture. */
async function draw(page: Page, x: number, y: number, w: number, h: number) {
  // An earlier click further down the page may have scrolled the picture out of view.
  await t(page, "regions").scrollIntoViewIfNeeded();
  const box = (await t(page, "regions").boundingBox())!;
  await page.mouse.move(box.x + x * box.width, box.y + y * box.height);
  await page.mouse.down();
  await page.mouse.move(box.x + (x + w / 2) * box.width, box.y + (y + h / 2) * box.height, { steps: 4 });
  await page.mouse.move(box.x + (x + w) * box.width, box.y + (y + h) * box.height, { steps: 4 });
  await page.mouse.up();
}

async function fillTime(page: Page, name: string, seconds: string) {
  await t(page, name).fill(seconds);
  await t(page, name).blur();
}

test("opening a video sends it nowhere, and the page asks for nothing but its own files (S7-1, S7-2)", async ({ page }) => {
  const seen = watchRequests(page);
  await openTrailer(page);
  await t(page, "play").click();
  await page.waitForTimeout(500);
  await t(page, "play").click();
  const outside = seen.filter((r) => !r.url.startsWith("http://localhost:5184/") && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
  expect(outside).toEqual([]);
  expect(seen.filter((r) => r.method !== "GET")).toEqual([]);
});

test("a drawn region is stored as fractions and sits where it was drawn, at two window sizes (S7-3)", async ({ page }) => {
  await openTrailer(page);
  await goTo(page, 2);
  await draw(page, 0.36, 0.6, 0.28, 0.12);
  await expect(t(page, "interaction-form")).toBeVisible();
  const region = t(page, "region-button-1");
  for (const size of [{ width: 1300, height: 950 }, { width: 820, height: 700 }]) {
    await page.setViewportSize(size);
    await expect(async () => {
      const picture = (await t(page, "regions").boundingBox())!;
      const drawn = (await region.boundingBox())!;
      // Within one pixel of the fractions drawn, and the picture keeps the video's shape.
      expect(Math.abs(drawn.x - (picture.x + 0.36 * picture.width))).toBeLessThanOrEqual(1);
      expect(Math.abs(drawn.y - (picture.y + 0.6 * picture.height))).toBeLessThanOrEqual(1);
      expect(Math.abs(drawn.width - 0.28 * picture.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(drawn.height - 0.12 * picture.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(picture.width / picture.height - 1280 / 720)).toBeLessThan(0.01);
    }).toPass();
  }

  // Moved and resized with the mouse, it stays inside the picture.
  await page.setViewportSize({ width: 1300, height: 950 });
  // Wait for the layout to follow the window before measuring.
  await expect(async () => {
    const p = (await t(page, "regions").boundingBox())!;
    expect(Math.abs((await region.boundingBox())!.width - 0.28 * p.width)).toBeLessThanOrEqual(1);
    expect(p.width).toBeGreaterThan(700);
  }).toPass();
  const picture = (await t(page, "regions").boundingBox())!;
  const before = (await region.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  // Dragged well past the picture's right edge (but inside the window), it stops at the edge.
  await page.mouse.move(1250, before.y + before.height / 2 - 60, { steps: 5 });
  await page.mouse.up();
  const moved = (await region.boundingBox())!;
  expect(Math.abs(moved.x + moved.width - (picture.x + picture.width))).toBeLessThanOrEqual(1);
  expect(Math.abs(moved.width - before.width)).toBeLessThanOrEqual(1);
  expect(moved.y).toBeLessThan(before.y - 50);
  const handle = (await t(page, "handle-nw").boundingBox())!;
  await page.mouse.move(handle.x + 7, handle.y + 7);
  await page.mouse.down();
  await page.mouse.move(handle.x + 7 - 100, handle.y + 7, { steps: 4 });
  await page.mouse.up();
  const resized = (await region.boundingBox())!;
  expect(Math.abs(resized.width - (moved.width + 100))).toBeLessThanOrEqual(2);
  expect(Math.abs(resized.x + resized.width - (moved.x + moved.width))).toBeLessThanOrEqual(1);
});

test("faults are named beside the field, and an invalid manifest cannot be signed (S7-5)", async ({ page }) => {
  await openTrailer(page);
  await draw(page, 0.1, 0.1, 0.3, 0.2);
  await t(page, "publisher").fill("example.org");
  await t(page, "url").fill("http://example.org/");
  await expect(page.locator(".field.bad [data-test=url]")).toBeVisible();
  await expect(page.locator(".field.bad .field-fault")).toBeVisible();
  await expect(t(page, "interaction-list").locator(".flag")).toHaveText("needs attention");
  await expect(t(page, "sign")).toBeDisabled();
  await t(page, "url").fill("https://example.org/");
  await expect(page.locator(".field.bad")).toHaveCount(0);
  await fillTime(page, "end", "0");
  await expect(page.locator(".interaction-form .field-fault")).toBeVisible();
  // A time that is not a number is put back, not stored.
  await fillTime(page, "end", "soon");
  await expect(t(page, "end")).toHaveValue("0");
});

test("the trailer is authored, previewed, signed and registered in the studio, then recovered from a stripped copy (S7-4 to S7-11, S7-13)", async ({ page, context }) => {
  test.skip(!existsSync(KEY), "the test key has not been made");
  const seen = watchRequests(page);
  await openTrailer(page);
  await t(page, "publisher").fill("example.org");

  // First button: drawn at 2 s, shown from 1 s to 8 s.
  await goTo(page, 2);
  await draw(page, 0.36, 0.6, 0.28, 0.12);
  await t(page, "label").fill("Read the docs");
  await fillTime(page, "start", "1");
  await fillTime(page, "end", "8");
  await t(page, "url").fill("https://example.org/");

  // Second: its interval set from the video's position.
  await goTo(page, 16);
  await draw(page, 0.1, 0.7, 0.3, 0.15);
  await t(page, "label").fill("About this video");
  await t(page, "type").selectOption("show_info");
  await t(page, "title").fill("About");
  await t(page, "body").fill("Made in the studio.");
  await t(page, "start-here").click();
  await goTo(page, 23);
  await t(page, "end-here").click();
  await expect(t(page, "start")).toHaveValue("16");
  await expect(t(page, "end")).toHaveValue("23");
  await expect(t(page, "interaction-list").locator("li")).toHaveCount(2);

  // Preview: the real player, paused inside the first interval.
  await t(page, "tab-preview").click();
  await expect(t(page, "preview-state")).toContainText("Pause the video");
  await page.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>('[data-test="preview-video"]')!;
    return new Promise<void>((done) => {
      v.addEventListener("seeked", () => done(), { once: true });
      v.currentTime = 5;
    });
  });
  await expect(page.locator(".rimp-hotspot")).toHaveCount(1);
  await expect(page.locator(".rimp-hotspot")).toHaveAttribute("aria-label", "Read the docs");
  const video = (await t(page, "preview-video").boundingBox())!;
  const spot = (await page.locator(".rimp-hotspot").boundingBox())!;
  expect(Math.abs(spot.x - (video.x + 0.36 * video.width))).toBeLessThanOrEqual(2);
  expect(Math.abs(spot.width - 0.28 * video.width)).toBeLessThanOrEqual(2);
  await t(page, "tab-edit").click();

  // Fingerprint.
  await t(page, "fingerprint").click();
  await expect(t(page, "fingerprint-result")).toContainText("frames described", { timeout: 90_000 });

  // Sign with a key from a file.
  await expect(t(page, "sign")).toBeDisabled();
  await t(page, "key-file").setInputFiles(KEY);
  await t(page, "kid").fill("demo-2026-11");
  await t(page, "sign").click();
  await expect(t(page, "signed")).toContainText("Signed revision 1 as example.org");

  // The key went nowhere: not into any request, and not into anything the page stores.
  const secret = (JSON.parse(readFileSync(KEY, "utf8")) as { d: string }).d;
  const stored = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, (await indexedDB.databases?.()) ?? []]));
  expect(stored).not.toContain(secret);
  expect(stored).toBe(JSON.stringify([{}, {}, "", []]));

  // Register.
  await t(page, "registry").fill(REGISTRY);
  await t(page, "token").fill(TOKEN);
  await t(page, "register").click();
  await expect(t(page, "registered")).toContainText("Registered revision 1");
  expect(seen.some((r) => r.url.includes(secret) || r.body.includes(secret))).toBe(false);
  const outside = seen.filter((r) => !r.url.startsWith("http://localhost:5184/") && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
  // One request left the page, apart from the browser's permission check for it.
  expect(outside.filter((r) => r.method !== "OPTIONS").map((r) => `${r.method} ${r.url}`)).toEqual([`POST ${REGISTRY}/v1/media`]);
  // It carried the envelope and the fingerprint, and nothing the size of a video.
  expect(outside.find((r) => r.method === "POST")!.body.length).toBeLessThan(20_000);

  // The files, and the trust policy entry for a host.
  const policy = JSON.parse((await t(page, "policy").textContent())!) as { publishers: Record<string, { keys: { kid: string; publicKey: string }[]; registries: string[] }> };
  expect(policy.publishers["example.org"]!.registries).toEqual([REGISTRY]);
  const publicKey = policy.publishers["example.org"]!.keys[0]!.publicKey;
  const mediaId = (await t(page, "media-id").textContent())!.replace("Media ID: ", "");
  registered.push([mediaId, 1]);
  const saved: Record<string, string> = {};
  for (const name of ["save-manifest", "save-envelope", "save-fingerprint"]) {
    const [download] = await Promise.all([page.waitForEvent("download"), t(page, name).click()]);
    saved[download.suggestedFilename()] = await download.path();
  }
  expect(Object.keys(saved).sort()).toEqual(["trailer.rfp", "trailer.rimp.json", "trailer.rimp.jws"]);
  const manifest = JSON.parse(readFileSync(saved["trailer.rimp.json"]!, "utf8")) as { mediaId: string; interactions: { id: string; start: number; end: number }[] };
  expect(manifest.mediaId).toBe(mediaId);
  expect(manifest.interactions.map((i) => [i.id, i.start, i.end])).toEqual([["read-the-docs", 1000, 8000], ["about-this-video", 16000, 23000]]);
  expect(readFileSync(saved["trailer.rfp"]!).subarray(0, 4).toString()).toBe("RFP1");

  // The registry now serves what was signed.
  const stored2 = (await (await fetch(`${REGISTRY}/v1/manifests/${mediaId.slice(9)}/1`)).json()) as { envelope: string };
  expect(stored2.envelope).toBe(readFileSync(saved["trailer.rimp.jws"]!, "utf8").trim());

  // A viewer's player, on another site, given a stripped, trimmed, shrunken copy.
  const viewer = await context.newPage();
  await viewer.goto("http://localhost:5183/e2e/harness.html");
  await viewer.locator("body[data-ready]").waitFor();
  type Harness = { recoverInto(s: string, r: string, k: string): Promise<{ status: { state: string; reason?: string; manifest?: { mediaId: string } } }> };
  const { status } = await viewer.evaluate(([s, r, k]) => (window as unknown as Harness).recoverInto(s, r, k), ["/e2e/assets/trailer-trimmed-small.mp4", REGISTRY, publicKey] as const);
  expect(status.reason).toBeUndefined();
  expect(status.state).toBe("active");
  expect(status.manifest!.mediaId).toBe(mediaId);
  // Copy time 2 s is trailer time 5.3 s: the first button.
  await viewer.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>("#v")!;
    return new Promise<void>((done) => {
      v.addEventListener("seeked", () => done(), { once: true });
      v.currentTime = 2;
    });
  });
  await expect(viewer.locator(".rimp-hotspot")).toHaveAttribute("aria-label", "Read the docs");
});

test("an envelope is opened and published again as the next revision (S7-12)", async ({ page }) => {
  test.skip(!existsSync(KEY), "the test key has not been made");
  await openTrailer(page);
  await t(page, "publisher").fill("example.org");
  await goTo(page, 2);
  await draw(page, 0.2, 0.2, 0.3, 0.2);
  await t(page, "url").fill("https://example.org/one");
  await t(page, "fingerprint").click();
  await expect(t(page, "fingerprint-result")).toBeVisible({ timeout: 90_000 });
  await t(page, "key-file").setInputFiles(KEY);
  await t(page, "kid").fill("demo-2026-11");
  await t(page, "sign").click();
  await t(page, "registry").fill(REGISTRY);
  await t(page, "token").fill(TOKEN);
  await t(page, "register").click();
  await expect(t(page, "registered")).toContainText("Registered revision 1");
  const mediaId = (await t(page, "media-id").textContent())!;
  registered.push([mediaId.replace("Media ID: ", ""), 1], [mediaId.replace("Media ID: ", ""), 2]);
  const [download] = await Promise.all([page.waitForEvent("download"), t(page, "save-envelope").click()]);
  const envelope = await download.path();

  // Editing after signing makes the signature stale: it must be signed again.
  await t(page, "label").fill("Changed");
  await expect(t(page, "signed")).toHaveCount(0);
  await expect(t(page, "save-envelope")).toBeDisabled();

  // A fresh visit: open the video and the saved envelope.
  await page.reload();
  await t(page, "video-file").setInputFiles(TRAILER);
  await expect(t(page, "video-name")).toBeVisible();
  await t(page, "manifest-file").setInputFiles(envelope);
  await expect(t(page, "message")).toContainText("published as revision 2");
  await expect(t(page, "revision")).toHaveValue("2");
  expect(await t(page, "media-id").textContent()).toBe(mediaId);
  await expect(t(page, "interaction-list").locator("li")).toHaveCount(1);
  await t(page, "interaction-list").locator("button").click();
  await t(page, "url").fill("https://example.org/two");
  await t(page, "fingerprint").click();
  await expect(t(page, "fingerprint-result")).toBeVisible({ timeout: 90_000 });
  await t(page, "key-file").setInputFiles(KEY);
  await t(page, "kid").fill("demo-2026-11");
  await t(page, "sign").click();
  await t(page, "registry").fill(REGISTRY);
  await t(page, "token").fill(TOKEN);
  await t(page, "register").click();
  await expect(t(page, "registered")).toContainText("Registered revision 2");

  // A viewer asking the registry now gets revision 2.
  const id = mediaId.replace("Media ID: ", "");
  const state = (await (await fetch(`${REGISTRY}/v1/manifests/${id.slice(9)}`)).json()) as { latestRevision: number };
  expect(state.latestRevision).toBe(2);
  const latest = (await (await fetch(`${REGISTRY}/v1/manifests/${id.slice(9)}/2`)).json()) as { envelope: string };
  expect(Buffer.from(latest.envelope.split(".")[1]!, "base64url").toString()).toContain("https://example.org/two");

  // A wrong token is refused, and the studio says so.
  await t(page, "label").fill("Third");
  await t(page, "revision").fill("3");
  await t(page, "revision").blur();
  await t(page, "sign").click();
  await expect(t(page, "signed")).toContainText("Signed revision 3");
  await t(page, "token").fill("rimp_not_the_right_token_000000000000");
  await t(page, "register").click();
  await expect(t(page, "message")).toContainText("refused");
});

test("a key made in the studio is saved to a file, kept nowhere else, and signs (S7-14)", async ({ page }) => {
  await openTrailer(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Make a new key…" }).click()]);
  expect(download.suggestedFilename()).toBe("rimp-private-key.jwk");
  const jwk = JSON.parse(readFileSync(await download.path(), "utf8")) as { kty: string; crv: string; d: string; x: string };
  expect(jwk).toMatchObject({ kty: "OKP", crv: "Ed25519" });
  // The page tells the public half and not the private one, and keeps neither in storage.
  await expect(t(page, "message")).toContainText(jwk.x);
  expect(await page.content()).not.toContain(jwk.d);
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  expect(stored).toBe(JSON.stringify([{}, {}, ""]));
  // The key is of use only once chosen from the file, like any other.
  await expect(t(page, "sign")).toBeDisabled();
  await t(page, "publisher").fill("example.org");
  await draw(page, 0.2, 0.2, 0.3, 0.2);
  await t(page, "url").fill("https://example.org/");
  await t(page, "fingerprint").click();
  await expect(t(page, "fingerprint-result")).toBeVisible({ timeout: 90_000 });
  await t(page, "key-file").setInputFiles(await download.path());
  await t(page, "kid").fill("made-here");
  await t(page, "sign").click();
  await expect(t(page, "signed")).toContainText("with key made-here");
  expect(JSON.parse((await t(page, "policy").textContent())!).publishers["example.org"].keys[0]).toEqual({ kid: "made-here", publicKey: jwk.x });
});

test("a file that is not a private key is turned away", async ({ page }) => {
  await openTrailer(page);
  await t(page, "key-file").setInputFiles({ name: "key.jwk", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "abc" })) });
  await expect(t(page, "message")).toContainText("not an Ed25519 private key");
  await expect(t(page, "sign")).toBeDisabled();
});
