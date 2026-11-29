/**
 * Decides where a received video sits on the reference timeline, by comparing
 * a few of its frames with the publisher's signed fingerprint (FR-21, FR-22).
 *
 * For an assumed offset, each sample is compared with the reference record
 * nearest in time to (sample time + offset). The cost of an offset is the mean
 * distance in bits, with a sample that has no match counted at a fixed
 * penalty. The estimate is where the cost is lowest.
 *
 * Because this runs against the signed fingerprint, it is also the proof that
 * the received video is the one the publisher signed for: a different video
 * finds no offset with enough matching samples.
 */
import { hammingDistance, type Descriptor } from "@rimp/fingerprint";

export interface AlignOptions {
  /** Two frames match at this many differing bits or fewer. */
  matchBits: number;
  /** A sample is compared with a reference record at most this far from its expected time. */
  reachMs: number;
  /** Offsets are tried at this spacing. */
  stepMs: number;
  /** Cost given to a sample with no match, in bits. */
  missBits: number;
  /** Offsets whose cost is within this many bits of the best are indistinguishable from it. */
  toleranceBits: number;
  /** Fewest matching samples for a match to stand. */
  minSupport: number;
  /** Fewest matching samples as a share of the samples that could have matched. */
  minShare: number;
  /** A match whose offset is uncertain by more than this, end to end, is refused. */
  maxSpreadMs: number;
  /** Fewest samples that must overlap the reference for an offset to be considered. */
  minOverlap: number;
  /** The stated uncertainty is never less than this plus one step. */
  floorMs: number;
}

/**
 * Chosen on the tuning part of the benchmark corpus, 96 copies of eight phone
 * recordings (sprint 8). Only the uncertainty floor moved, from 500 to 300 ms.
 * The rest are the starting values of decision D20: the corpus did not
 * distinguish between them, so they were left alone.
 */
export const DEFAULT_ALIGN: AlignOptions = {
  matchBits: 31,
  reachMs: 250,
  stepMs: 50,
  missBits: 64,
  toleranceBits: 3,
  minSupport: 6,
  minShare: 0.6,
  maxSpreadMs: 1000,
  minOverlap: 6,
  floorMs: 300,
};

export type AlignFailure = "too_few_samples" | "no_match" | "too_few_matches" | "offset_uncertain" | "offset_ambiguous";

export type AlignResult =
  | {
      ok: true;
      /** Reference time = received time + offsetMs. */
      offsetMs: number;
      /** The true offset is taken to lie within offsetMs plus or minus this. */
      uncertaintyMs: number;
      /** Samples matching at the estimate, of those that overlap the reference there. */
      support: number;
      overlap: number;
      meanBits: number;
    }
  | { ok: false; reason: AlignFailure; support: number; overlap: number; spreadMs?: number };

interface Point {
  offset: number;
  cost: number;
  support: number;
  overlap: number;
  bits: number;
}

/**
 * The few offsets that best explain the samples, whether or not any of them
 * would be accepted. Used to decide where to take a second, aligned look.
 * Offsets closer together than `apartMs` count as one.
 */
export function rankOffsets(
  samples: readonly Pick<Descriptor, "hash" | "timeMs">[],
  reference: readonly Descriptor[],
  count = 3,
  apartMs = 1000,
  options: Partial<AlignOptions> = {},
): { offsetMs: number; support: number; cost: number }[] {
  const points = scan(samples, reference, { ...DEFAULT_ALIGN, ...options }).filter((p) => p.support > 0).sort((a, b) => a.cost - b.cost);
  const chosen: Point[] = [];
  for (const p of points) {
    if (chosen.length >= count) break;
    if (chosen.every((c) => Math.abs(c.offset - p.offset) >= apartMs)) chosen.push(p);
  }
  return chosen.map((p) => ({ offsetMs: p.offset, support: p.support, cost: p.cost }));
}

function scan(samples: readonly Pick<Descriptor, "hash" | "timeMs">[], reference: readonly Descriptor[], o: AlignOptions): Point[] {
  if (samples.length === 0 || reference.length === 0) return [];
  const distance = samples.map((s) => reference.map((r) => hammingDistance(s.hash, r.hash)));
  const refTimes = reference.map((r) => r.timeMs);
  const first = refTimes[0]!;
  const last = refTimes[refTimes.length - 1]!;
  const sampleTimes = samples.map((s) => s.timeMs);
  const points: Point[] = [];
  const from = Math.floor((first - Math.max(...sampleTimes)) / o.stepMs) * o.stepMs;
  const to = Math.ceil((last - Math.min(...sampleTimes)) / o.stepMs) * o.stepMs;
  for (let offset = from; offset <= to; offset += o.stepMs) {
    let support = 0;
    let overlap = 0;
    let bits = 0;
    for (let i = 0; i < samples.length; i++) {
      const target = sampleTimes[i]! + offset;
      if (target < first - o.reachMs || target > last + o.reachMs) continue;
      overlap++;
      let lo = 0;
      let hi = refTimes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (refTimes[mid]! < target) lo = mid + 1;
        else hi = mid;
      }
      const j = lo > 0 && Math.abs(refTimes[lo - 1]! - target) <= Math.abs(refTimes[lo]! - target) ? lo - 1 : lo;
      const d = Math.abs(refTimes[j]! - target) <= o.reachMs ? distance[i]![j]! : Infinity;
      if (d <= o.matchBits) {
        support++;
        bits += d;
      }
    }
    points.push({ offset, cost: (bits + (samples.length - support) * o.missBits) / samples.length, support, overlap, bits });
  }
  return points;
}

export function estimateOffset(
  samples: readonly Pick<Descriptor, "hash" | "timeMs">[],
  reference: readonly Descriptor[],
  options: Partial<AlignOptions> = {},
): AlignResult {
  const o = { ...DEFAULT_ALIGN, ...options };
  if (samples.length < o.minSupport || reference.length === 0) return { ok: false, reason: "too_few_samples", support: 0, overlap: 0 };

  // Every sample against every reference record, once.
  const distance = samples.map((s) => reference.map((r) => hammingDistance(s.hash, r.hash)));
  const refTimes = reference.map((r) => r.timeMs);
  const first = refTimes[0]!;
  const last = refTimes[refTimes.length - 1]!;
  const sampleTimes = samples.map((s) => s.timeMs);

  const evaluate = (offset: number): Point => {
    let support = 0;
    let overlap = 0;
    let bits = 0;
    for (let i = 0; i < samples.length; i++) {
      const target = sampleTimes[i]! + offset;
      if (target < first - o.reachMs || target > last + o.reachMs) continue;
      overlap++;
      // Nearest reference record in time (records are in order).
      let lo = 0;
      let hi = refTimes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (refTimes[mid]! < target) lo = mid + 1;
        else hi = mid;
      }
      const j = lo > 0 && Math.abs(refTimes[lo - 1]! - target) <= Math.abs(refTimes[lo]! - target) ? lo - 1 : lo;
      const d = Math.abs(refTimes[j]! - target) <= o.reachMs ? distance[i]![j]! : Infinity;
      if (d <= o.matchBits) {
        support++;
        bits += d;
      }
    }
    // Samples that fall outside the reference at this offset count as misses too:
    // an offset that explains only a corner of the video is a poor explanation.
    const cost = (bits + (samples.length - support) * o.missBits) / samples.length;
    return { offset, cost, support, overlap, bits };
  };

  const from = Math.floor((first - Math.max(...sampleTimes)) / o.stepMs) * o.stepMs;
  const to = Math.ceil((last - Math.min(...sampleTimes)) / o.stepMs) * o.stepMs;
  const points: Point[] = [];
  for (let offset = from; offset <= to; offset += o.stepMs) points.push(evaluate(offset));

  let best = points[0]!;
  for (const p of points) if (p.cost < best.cost) best = p;
  if (best.support === 0) return { ok: false, reason: "no_match", support: 0, overlap: best.overlap };

  // The run of neighbouring offsets that cannot be told from the best.
  const near = (p: Point) => p.cost <= best.cost + o.toleranceBits;
  const at = points.indexOf(best);
  let lo = at;
  let hi = at;
  while (lo > 0 && near(points[lo - 1]!)) lo--;
  while (hi < points.length - 1 && near(points[hi + 1]!)) hi++;
  const spreadMs = points[hi]!.offset - points[lo]!.offset;
  const middle = evaluate(Math.round((points[lo]!.offset + points[hi]!.offset) / 2));

  const failure = (reason: AlignFailure): AlignResult => ({ ok: false, reason, support: best.support, overlap: best.overlap, spreadMs });
  if (best.overlap < o.minOverlap || best.support < o.minSupport || best.support < o.minShare * best.overlap) return failure("too_few_matches");
  if (spreadMs > o.maxSpreadMs) return failure("offset_uncertain");
  // A second place on the timeline that explains the samples about as well, away from the first.
  const rival = points.some((p, n) => (n < lo || n > hi) && Math.abs(p.offset - middle.offset) > spreadMs / 2 + 2 * o.reachMs && p.cost <= best.cost + 2 * o.toleranceBits);
  if (rival) return failure("offset_ambiguous");

  return {
    ok: true,
    offsetMs: middle.offset,
    // Half the indistinguishable run, but never less than the floor, plus the
    // spacing at which offsets were tried. On the tuning part the estimate was
    // up to 225 ms from the truth where the floor governed, so the floor of
    // 300 leaves 125 ms in hand. (An earlier figure of 525 ms came from
    // mistaking where trimmed copies start.)
    uncertaintyMs: Math.max(spreadMs / 2, o.floorMs) + o.stepMs,
    support: best.support,
    overlap: best.overlap,
    meanBits: best.bits / best.support,
  };
}
