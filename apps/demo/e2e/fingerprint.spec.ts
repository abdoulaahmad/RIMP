import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { hammingDistance, parseFingerprint, type Descriptor } from "@rimp/fingerprint";

/** The trailer's committed fingerprint, made outside the browser with FFmpeg as the decoder. */
const expected = parseFingerprint(new Uint8Array(readFileSync(new URL("../public/trailer.rfp", import.meta.url))))!;
const expectedAt = new Map(expected.map((r) => [r.timeMs, r]));
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
const MATCH = 31;

interface FingerprintOutcome {
  width: number;
  height: number;
  durationMs: number;
  blockHex: string;
  coverage: { slots: number; usable: number; uncovered: number };
  discarded: number;
  box: { left: number; top: number; right: number; bottom: number };
  sceneChanges: number[];
  timing: { frames: number; totalMs: number };
}
interface SampleOutcome {
  descriptors: { timeMs: number; quality: number; hashHex: string }[];
  box: FingerprintOutcome["box"];
  timing: { frames: number; totalMs: number };
}
type Harness = { fingerprint(src: string, sceneChangeBits?: number): Promise<FingerprintOutcome>; sample(src: string, n: number): Promise<SampleOutcome> };

async function harness(page: Page) {
  await page.goto("/e2e/harness.html");
  await page.locator("body[data-ready]").waitFor();
}
const fingerprint = (page: Page, src: string, sceneChangeBits?: number) =>
  page.evaluate(([s, b]) => (window as unknown as Harness).fingerprint(s, b), [src, sceneChangeBits] as const);
const sample = (page: Page, src: string, n: number) => page.evaluate(([s, c]) => (window as unknown as Harness).sample(s, c), [src, n] as const);

/** Distances between records on the 500 ms grid and the expected record `shiftMs` later. */
function gridDistances(records: Descriptor[], shiftMs = 0) {
  const out: number[] = [];
  for (const r of records) {
    const ref = expectedAt.get(r.timeMs + shiftMs);
    if (r.timeMs % 500 === 0 && ref) out.push(hammingDistance(r.hash, ref.hash));
  }
  return out.sort((a, b) => a - b);
}
const stats = (d: number[]) => ({ n: d.length, median: d[Math.floor(d.length / 2)], worst: d.at(-1) });

test.describe.configure({ timeout: 120_000 });

test("a browser fingerprints the trailer close to the reference fingerprint (FR-15, FR-18, risk R5)", async ({ page, browserName }) => {
  await harness(page);
  const result = await fingerprint(page, "/trailer.mp4");
  const records = parseFingerprint(fromHex(result.blockHex))!;
  expect(records).not.toBeNull();
  expect([result.width, result.height, result.durationMs]).toEqual([1280, 720, 24000]);
  expect(result.box).toEqual({ left: 0, top: 0, right: 1280, bottom: 720 });
  expect(result.coverage).toEqual({ slots: 48, usable: 48, uncovered: 0 });

  const d = gridDistances(records);
  const perFrame = result.timing.totalMs / result.timing.frames;
  console.log(`[measure] ${browserName} full fingerprint: distance to FFmpeg-decoded reference ${JSON.stringify(stats(d))}; ${result.timing.frames} frames in ${Math.round(result.timing.totalMs)} ms (${perFrame.toFixed(0)} ms per frame)`);
  expect(d).toHaveLength(48);
  expect(d.at(-1)).toBeLessThanOrEqual(MATCH);
});

test("scene changes are located to within a few frames (FR-19)", async ({ page }) => {
  await harness(page);
  // The trailer cuts at 8 s and 16 s. The second cut is a large change and is
  // found with the default setting. The first is between two similar-looking
  // title cards (about 50 bits apart) and needs a lower setting; the default
  // is not calibrated yet.
  const byDefault = await fingerprint(page, "/trailer.mp4");
  expect(byDefault.sceneChanges).toHaveLength(1);
  expect(Math.abs(byDefault.sceneChanges[0]! - 16000)).toBeLessThanOrEqual(100);

  const sensitive = await fingerprint(page, "/trailer.mp4", 45);
  expect(sensitive.sceneChanges).toHaveLength(2);
  expect(Math.abs(sensitive.sceneChanges[0]! - 8000)).toBeLessThanOrEqual(100);
  expect(Math.abs(sensitive.sceneChanges[1]! - 16000)).toBeLessThanOrEqual(100);
  // Each located change adds one record just after it.
  expect(parseFingerprint(fromHex(sensitive.blockHex))!.length).toBeGreaterThanOrEqual(48);
});

test("black bars are found and removed, so a padded, smaller copy still matches (FR-16)", async ({ page, browserName }) => {
  await harness(page);
  const result = await fingerprint(page, "/e2e/assets/trailer-padded.mp4");
  // The picture is 640 x 360 inside 640 x 640, starting at row 140.
  expect(result.box.left).toBe(0);
  expect(result.box.right).toBe(640);
  expect(Math.abs(result.box.top - 140)).toBeLessThanOrEqual(1);
  expect(Math.abs(result.box.bottom - 500)).toBeLessThanOrEqual(1);
  const d = gridDistances(parseFingerprint(fromHex(result.blockHex))!);
  console.log(`[measure] ${browserName} padded 640x640 copy vs reference: ${JSON.stringify(stats(d))}`);
  expect(d.length).toBeGreaterThanOrEqual(46);
  expect(d.at(-1)).toBeLessThanOrEqual(MATCH);
});

test("twelve samples from a trimmed, shrunken copy match the reference at the trim offset", async ({ page, browserName }) => {
  await harness(page);
  const result = await sample(page, "/e2e/assets/trailer-trimmed-small.mp4", 12);
  expect(result.descriptors.length).toBeGreaterThanOrEqual(10);
  // The copy starts 3.3 s into the trailer. Each sample is compared with the nearest reference record.
  const distances = result.descriptors.map((s) => {
    const nearest = Math.round((s.timeMs + 3300) / 500) * 500;
    return hammingDistance(fromHex(s.hashHex), expectedAt.get(nearest)!.hash);
  }).sort((a, b) => a - b);
  const perFrame = result.timing.totalMs / result.timing.frames;
  console.log(`[measure] ${browserName} 12 samples of a trimmed 426x240 copy: ${JSON.stringify(stats(distances))}; ${Math.round(result.timing.totalMs)} ms total (${perFrame.toFixed(0)} ms per sample)`);
  expect(distances.filter((d) => d <= MATCH).length).toBeGreaterThanOrEqual(10);
});
