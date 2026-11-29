import { describe, expect, it } from "vitest";
import type { Descriptor } from "@rimp/fingerprint";
import { estimateOffset, lookAtRest, refineOffset, restPlaces, type FrameReader } from "../src/index.ts";

/** A hash that depends only on the seed; different seeds differ in about half their bits. */
function hashFor(seed: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(32);
  let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < 32; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

/**
 * A made-up original: scenes of given lengths, each a still picture, except
 * those marked moving, where every frame differs. `sceneAt` gives the picture
 * at any time.
 */
function original(scenes: { ms: number; moving?: boolean }[]) {
  const ends: number[] = [];
  let total = 0;
  for (const s of scenes) ends.push((total += s.ms));
  const sceneAt = (t: number) => {
    const n = ends.findIndex((e) => t < e);
    const scene = n < 0 ? scenes.length - 1 : n;
    return scenes[scene]!.moving ? hashFor(100_000 + Math.floor(t / 20)) : hashFor(scene + 1);
  };
  const reference: Descriptor[] = [];
  for (let t = 0; t < total; t += 500) reference.push({ hash: sceneAt(t), timeMs: t, quality: 90 });
  return { reference, sceneAt, durationMs: total, cuts: ends.slice(0, -1) };
}

/** A copy that starts `trimMs` into the original, read as a browser would. */
function copyOf(o: ReturnType<typeof original>, trimMs: number) {
  let reads = 0;
  const read: FrameReader = async (t) => (reads++, { hash: o.sceneAt(t + trimMs), quality: 90 });
  return { read, durationMs: o.durationMs - trimMs, reads: () => reads };
}

const STILL = [3200, 1700, 2900, 2300, 4100, 1900, 2600, 3300, 2100, 2800].map((ms) => ({ ms }));

describe("restPlaces", () => {
  it("names only moments the reference shows to be still, moved by the offset", () => {
    const o = original([{ ms: 2000 }, { ms: 3000, moving: true }, { ms: 2000 }]);
    const places = restPlaces(o.reference, 0, o.durationMs);
    expect(places.length).toBeGreaterThan(0);
    for (const t of places) expect(t + 250 <= 2000 || t >= 5000).toBe(true);
    expect(restPlaces(o.reference, 1000, o.durationMs).every((t) => places.includes(t + 1000))).toBe(true);
  });

  it("gives nothing for a video that never rests", () => {
    expect(restPlaces(original([{ ms: 8000, moving: true }]).reference, 0, 8000)).toEqual([]);
  });
});

describe("lookAtRest", () => {
  const scenes = STILL.flatMap((s, i) => [s, { ms: 1500 + 100 * i, moving: true }]);
  const o = original(scenes);

  it("finds frames at rest and stops as soon as the match is decided", async () => {
    const copy = copyOf(o, 3300);
    const decided = (s: readonly Descriptor[]) => estimateOffset(s, o.reference).ok;
    const { samples, reads } = await lookAtRest(copy.read, o.reference, [3300], { durationMs: copy.durationMs, enough: decided });
    const result = estimateOffset(samples, o.reference);
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && Math.abs(result.offsetMs - 3300)).toBeLessThanOrEqual(550);
    expect(reads).toBeLessThanOrEqual(24);
    expect(reads).toBe(copy.reads());
  });

  it("tries the next offset when the first leads nowhere, and keeps what it found", async () => {
    const copy = copyOf(o, 3300);
    const decided = (s: readonly Descriptor[]) => estimateOffset(s, o.reference).ok;
    const { samples } = await lookAtRest(copy.read, o.reference, [9150, 3300], { durationMs: copy.durationMs, enough: decided, lanes: 3 });
    expect(estimateOffset(samples, o.reference)).toMatchObject({ ok: true });
  });

  it("returns frames of the received video, never of the reference: another video is still refused", async () => {
    const other = copyOf(original(STILL.map((s, i) => ({ ms: s.ms + 400 * (i % 3) })).reverse().map((s, i) => (i % 2 ? s : { ...s, moving: true }))), 0);
    const strange: FrameReader = async (t, lane) => {
      const d = await other.read(t, lane);
      return d && { ...d, hash: d.hash.map((b) => b ^ 0x5a) as Uint8Array<ArrayBuffer> };
    };
    const { samples } = await lookAtRest(strange, o.reference, [0, 2000], { durationMs: o.durationMs, enough: (s) => estimateOffset(s, o.reference).ok });
    expect(estimateOffset(samples, o.reference).ok).toBe(false);
  });

  it("skips frames that cannot be read", async () => {
    const { samples, reads } = await lookAtRest(async () => null, o.reference, [0], { durationMs: o.durationMs });
    expect(samples).toEqual([]);
    expect(reads).toBeGreaterThan(0);
  });
});

describe("refineOffset", () => {
  const o = original(STILL);

  it.each([0, 3300, 7700, 1234])("narrows an accepted offset of %i ms and stays within what it states", async (trim) => {
    const copy = copyOf(o, trim);
    for (const wrongBy of [-500, -200, 0, 300, 500]) {
      const fine = await refineOffset(copy.read, o.reference, { offsetMs: trim + wrongBy, uncertaintyMs: 550 }, { durationMs: copy.durationMs, lanes: 3 });
      expect(fine).not.toBeNull();
      expect(fine!.uncertaintyMs).toBeLessThan(400);
      expect(Math.abs(fine!.offsetMs - trim)).toBeLessThanOrEqual(fine!.uncertaintyMs);
      expect(fine!.changes).toBeGreaterThanOrEqual(2);
    }
  });

  it("gives up when there are fewer than two changes of scene", async () => {
    const one = original([{ ms: 6000 }, { ms: 6000 }]);
    expect(await refineOffset(copyOf(one, 0).read, one.reference, { offsetMs: 0, uncertaintyMs: 550 }, { durationMs: one.durationMs })).toBeNull();
    const none = original([{ ms: 9000 }]);
    expect(await refineOffset(copyOf(none, 0).read, none.reference, { offsetMs: 0, uncertaintyMs: 550 }, { durationMs: none.durationMs })).toBeNull();
  });

  it("gives up when the changes contradict one another", async () => {
    // A copy whose second half runs 600 ms late: no single offset fits both halves.
    const read: FrameReader = async (t) => ({ hash: o.sceneAt(t < 13000 ? t : t - 600), quality: 90 });
    const fine = await refineOffset(read, o.reference, { offsetMs: 0, uncertaintyMs: 550 }, { durationMs: o.durationMs, maxChanges: 20, slackMs: 0 });
    expect(fine).toBeNull();
  });

  it("gives up when frames cannot be read", async () => {
    expect(await refineOffset(async () => null, o.reference, { offsetMs: 0, uncertaintyMs: 550 }, { durationMs: o.durationMs })).toBeNull();
  });
});
