import { describe, expect, it } from "vitest";
import type { Descriptor } from "@rimp/fingerprint";
import { estimateOffset } from "../src/align.ts";

/** A deterministic 32-byte hash; different seeds are about 128 bits apart. */
function hashFor(seed: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(32);
  let x = (seed * 2654435761 + 12345) >>> 0;
  for (let i = 0; i < 32; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}
function near(hash: Uint8Array, bits: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hash);
  for (let i = 0; i < bits; i++) out[(i * 7) % 32]! ^= 1 << ((i * 3) % 8);
  return out;
}

/** A reference on the 500 ms grid. `scene(n)` says which picture record n shows; `drift(n)` adds a few bits within a scene. */
const reference = (count: number, scene: (n: number) => number, drift: (n: number) => number = () => 0): Descriptor[] =>
  Array.from({ length: count }, (_, n) => ({ hash: near(hashFor(scene(n)), drift(n)), timeMs: n * 500, quality: 90 }));

/** What a copy trimmed by `trimMs` shows at its own time t: the reference frame at t + trimMs. */
const sampleAt = (ref: Descriptor[], t: number, trimMs: number, noise = 2) => {
  const n = Math.min(ref.length - 1, Math.max(0, Math.round((t + trimMs) / 500)));
  return { hash: near(ref[n]!.hash, noise), timeMs: t };
};
const spread = (durationMs: number, count = 12) => Array.from({ length: count }, (_, i) => Math.floor(((i + 0.5) * durationMs) / count));

describe("estimateOffset (FR-21)", () => {
  // Every frame different: the easy case.
  const moving = reference(60, (n) => n);

  it("finds a zero offset for an untrimmed copy", () => {
    const r = estimateOffset(spread(30000).map((t) => sampleAt(moving, t, 0)), moving);
    expect(r).toMatchObject({ ok: true, support: 12 });
    if (r.ok) expect(Math.abs(r.offsetMs)).toBeLessThanOrEqual(r.uncertaintyMs);
  });

  it.each([3300, 7700, 500, 12250])("finds a trim of %i ms to within the sampling grid", (trim) => {
    const r = estimateOffset(spread(30000 - trim).map((t) => sampleAt(moving, t, trim)), moving);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.offsetMs - trim)).toBeLessThanOrEqual(r.uncertaintyMs);
    expect(r.uncertaintyMs).toBe(350);
  });

  it("finds a negative offset when the copy has extra material in front", () => {
    const lead = 4000;
    const samples = spread(30000).map((t) => (t < lead ? { hash: hashFor(9000 + t), timeMs: t } : sampleAt(moving, t, -lead)));
    const r = estimateOffset(samples, moving);
    expect(r.ok && Math.abs(r.offsetMs + lead)).toBeLessThanOrEqual(300);
  });

  it("uses small changes within a scene to place a video of nearly still scenes", () => {
    // Three 8-second scenes; within a scene each record differs from the next by 2 bits (a moving progress bar).
    const still = reference(48, (n) => Math.floor(n / 16), (n) => (n % 16) * 2);
    const r = estimateOffset(spread(20700).map((t) => sampleAt(still, t, 3300, 1)), still);
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.abs(r.offsetMs - 3300)).toBeLessThanOrEqual(r.uncertaintyMs);
  });

  it("refuses a video of one completely unchanging screen: the offset cannot be known", () => {
    const frozen = reference(60, () => 1);
    const r = estimateOffset(spread(20000).map((t) => sampleAt(frozen, t, 5000, 0)), frozen);
    expect(r).toMatchObject({ ok: false, reason: "offset_uncertain" });
  });

  it("accepts scenes that are frozen inside but cut at known times, when samples cross the cuts", () => {
    const cuts = reference(48, (n) => Math.floor(n / 4)); // a new still picture every 2 s
    const r = estimateOffset(spread(20700).map((t) => sampleAt(cuts, t, 3300, 1)), cuts);
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.abs(r.offsetMs - 3300)).toBeLessThanOrEqual(r.uncertaintyMs);
  });

  it("refuses a video that repeats, where two places explain the samples equally well", () => {
    const loop = reference(60, (n) => n % 20); // the same 10 seconds three times
    const r = estimateOffset(spread(9000).map((t) => sampleAt(loop, t, 0)), loop);
    expect(r).toMatchObject({ ok: false, reason: "offset_ambiguous" });
  });

  it("refuses a different video (ST-2)", () => {
    const other = spread(30000).map((t) => ({ hash: hashFor(50000 + t), timeMs: t }));
    expect(estimateOffset(other, moving)).toMatchObject({ ok: false, reason: "no_match" });
  });

  it("refuses when too few samples match, and says how many did", () => {
    // Only 4 of 12 samples come from the reference.
    const samples = spread(30000).map((t, i) => (i < 4 ? sampleAt(moving, t, 0) : { hash: hashFor(70000 + i), timeMs: t }));
    expect(estimateOffset(samples, moving)).toMatchObject({ ok: false, reason: "too_few_matches", support: 4 });
  });

  it("tolerates a minority of samples that do not match, such as frames caught in motion", () => {
    const samples = spread(30000).map((t, i) => (i % 4 === 3 ? { hash: hashFor(80000 + i), timeMs: t } : sampleAt(moving, t, 2000)));
    const r = estimateOffset(samples, moving);
    expect(r).toMatchObject({ ok: true, support: 9 });
  });

  it("does not accept a match that explains only the tail of the samples", () => {
    // The copy's last four samples happen to equal the reference's first four records.
    const samples = spread(30000).map((t, i) => (i >= 8 ? { hash: near(moving[i - 8]!.hash, 1), timeMs: t } : { hash: hashFor(60000 + i), timeMs: t }));
    expect(estimateOffset(samples, moving).ok).toBe(false);
  });

  it("needs a minimum number of samples", () => {
    expect(estimateOffset(spread(30000, 3).map((t) => sampleAt(moving, t, 0)), moving)).toMatchObject({ ok: false, reason: "too_few_samples" });
    expect(estimateOffset(spread(30000).map((t) => sampleAt(moving, t, 0)), [])).toMatchObject({ ok: false, reason: "too_few_samples" });
  });
});
