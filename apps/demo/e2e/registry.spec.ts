import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// The browser on one origin, the registry on another: the real cross-origin path.
const REGISTRY = "http://localhost:8787";
const TOKEN = "rimp_local_development_token_only_0000";
const TRAILER = "urn:uuid:7b1d4c52-9a3e-4f60-8c21-5e0d6a9f3b17";
const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url));
const envelope = file("trailer.rimp.jws").toString("utf8").trim();

interface Outcome {
  samples: number;
  candidates: { mediaId: string; publisher: string; latestRevision: number; anchors: { t: number; refT: number; distance: number }[] }[];
  sampleMs: number;
  resolveMs: number;
}

async function resolve(page: Page, src: string, publishers = ["example.org"]) {
  await page.goto("/e2e/harness.html");
  await page.locator("body[data-ready]").waitFor();
  return page.evaluate(
    ([s, r, p]) => (window as unknown as { resolve(s: string, r: string, p: string[]): Promise<Outcome> }).resolve(s, r, p),
    [src, REGISTRY, publishers] as const,
  );
}

/**
 * How many samples have an anchor at each offset, to the nearest 500 ms.
 * The trailer's scenes are nearly still, so one sample matches several
 * reference times and several offsets get support. Choosing between them is
 * the player's job (sprint 4, using the full signed fingerprint). The registry
 * only has to include the true one.
 */
function support(anchors: Outcome["candidates"][number]["anchors"]) {
  const bins = new Map<number, Set<number>>();
  for (const a of anchors) {
    const bin = Math.round((a.refT - a.t) / 500) * 500;
    if (!bins.has(bin)) bins.set(bin, new Set());
    bins.get(bin)!.add(a.t);
  }
  return (offset: number) => bins.get(offset)?.size ?? 0;
}

test.describe.configure({ mode: "serial", timeout: 120_000 });

test("the trailer is registered with its signed envelope and fingerprint (FR-27)", async ({ request }) => {
  const response = await request.post(`${REGISTRY}/v1/media`, {
    headers: { authorization: `Bearer ${TOKEN}` },
    data: { envelope, fingerprint: file("trailer.rfp").toString("base64url") },
  });
  // 409 when an earlier run against the same server already registered it.
  expect([201, 409]).toContain(response.status());
  const rejected = await request.post(`${REGISTRY}/v1/media`, { data: { envelope, fingerprint: "AAAA" } });
  expect(rejected.status()).toBe(401);
});

test("a trimmed, shrunken copy is found, with anchors agreeing on the trim (FR-28)", async ({ page, browserName }) => {
  const result = await resolve(page, "/e2e/assets/trailer-trimmed-small.mp4");
  expect(result.candidates).toHaveLength(1);
  const candidate = result.candidates[0]!;
  expect(candidate).toMatchObject({ mediaId: TRAILER, publisher: "example.org", latestRevision: 1 });
  // The copy starts 3.3 s in. On a 500 ms reference grid the nearest offsets are 3000 and 3500.
  const at = support(candidate.anchors);
  const atTrue = Math.max(at(3000), at(3500));
  console.log(`[measure] ${browserName} resolve: ${result.samples} samples in ${Math.round(result.sampleMs)} ms, registry answered in ${Math.round(result.resolveMs)} ms; ${candidate.anchors.length} anchors; ${atTrue} of ${result.samples} samples have an anchor at the true offset`);
  expect(new Set(candidate.anchors.map((a) => a.t)).size).toBe(result.samples); // every sample is represented
  expect(atTrue).toBeGreaterThanOrEqual(10);
});

test("the padded copy is found at offset zero (FR-28)", async ({ page }) => {
  const result = await resolve(page, "/e2e/assets/trailer-padded.mp4");
  expect(result.candidates[0]?.mediaId).toBe(TRAILER);
  expect(support(result.candidates[0]!.anchors)(0)).toBeGreaterThanOrEqual(10);
});

test("an unrelated video finds nothing (FR-28)", async ({ page }) => {
  const result = await resolve(page, "/e2e/assets/unrelated.mp4");
  expect(result.samples).toBeGreaterThan(0);
  expect(result.candidates).toEqual([]);
});

test("a publisher that was not asked for is not searched", async ({ page }) => {
  const result = await resolve(page, "/e2e/assets/trailer-trimmed-small.mp4", ["other.test"]);
  expect(result.candidates).toEqual([]);
});

test("the envelope and fingerprint come back exactly as registered (FR-29)", async ({ request }) => {
  const id = TRAILER.slice(9);
  expect(await (await request.get(`${REGISTRY}/v1/manifests/${id}/1`)).json()).toEqual({ envelope, revoked: false });
  const block = await (await request.get(`${REGISTRY}/v1/media/${id}/fingerprint`)).body();
  expect(Buffer.compare(block, file("trailer.rfp"))).toBe(0);
});
