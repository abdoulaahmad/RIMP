/**
 * Two ways of looking at a received video again, both steered by a signed
 * fingerprint that has already been fetched and verified:
 *
 *   - lookAtRest: gather frames where the fingerprint says the picture is at
 *     rest, for a candidate the first look could not decide on.
 *   - refineOffset: after a match is accepted, narrow the offset by finding
 *     where the received video changes scene.
 *
 * Neither sends anything anywhere, and neither can turn a refusal into an
 * acceptance by itself: frames from lookAtRest go through the same acceptance
 * rule as any others, and refineOffset only narrows an offset already accepted.
 */
import { hammingDistance, type Descriptor } from "@rimp/fingerprint";

/** Describes the frame shown at a time in the received video; null when it cannot be read. */
export type FrameReader = (timeMs: number, lane: number) => Promise<Pick<Descriptor, "hash" | "quality"> | null>;

export interface LookOptions {
  durationMs: number;
  /** Reads that may proceed at once. */
  lanes?: number;
  /** Called as frames arrive; looking stops when it returns true. */
  enough?: (samples: readonly Descriptor[]) => boolean;
  /** Most places looked at per assumed offset. */
  maxPlaces?: number;
  /** Two frames of the received video 250 ms apart and this close, in bits, show a picture at rest. */
  restBits?: number;
  /** Two neighbouring reference records this close, in bits, mark a place worth looking at. */
  referenceRestBits?: number;
  windowMs?: number;
  minQuality?: number;
}

/**
 * Times in the received video at which the reference says the picture is at
 * rest, if the received video sits at `offsetMs`. Spread across the video.
 */
export function restPlaces(reference: readonly Descriptor[], offsetMs: number, durationMs: number, restBits = 8, windowMs = 250): number[] {
  const places: number[] = [];
  for (let i = 0; i + 1 < reference.length; i++) {
    const a = reference[i]!;
    const b = reference[i + 1]!;
    if (b.timeMs - a.timeMs > 600 || hammingDistance(a.hash, b.hash) > restBits) continue;
    // The window is centred on the stretch the reference shows to be still.
    const t = Math.round((a.timeMs + b.timeMs) / 2 - windowMs / 2 - offsetMs);
    if (t >= 0 && t + windowMs <= durationMs - 50) places.push(t);
  }
  // Taken in an order that covers the whole video early, so stopping early still spans it.
  const frac = (i: number) => (i * 0.6180339887) % 1;
  return places.map((t, i) => ({ t, key: frac(i) })).sort((x, y) => x.key - y.key).map((x) => x.t);
}

/** Frames at rest, sought where the reference says to seek them. */
export async function lookAtRest(
  read: FrameReader,
  reference: readonly Descriptor[],
  offsets: readonly number[],
  options: LookOptions,
): Promise<{ samples: Descriptor[]; reads: number }> {
  const restBits = options.restBits ?? 8;
  const windowMs = options.windowMs ?? 250;
  const minQuality = options.minQuality ?? 50;
  const lanes = Math.max(1, options.lanes ?? 1);
  const samples: Descriptor[] = [];
  let reads = 0;
  let done = false;

  for (const offset of offsets) {
    if (done) break;
    const places = restPlaces(reference, offset, options.durationMs, options.referenceRestBits ?? restBits, windowMs).slice(0, options.maxPlaces ?? 12);
    let next = 0;
    await Promise.all(
      Array.from({ length: lanes }, async (_, lane) => {
        while (!done && next < places.length) {
          const t = places[next++]!;
          if (samples.some((s) => Math.abs(s.timeMs - (t + windowMs / 2)) < 200)) continue; // already have this moment
          const first = await read(t, lane);
          const later = await read(t + windowMs, lane);
          reads += 2;
          if (!first || !later || first.quality < minQuality || hammingDistance(first.hash, later.hash) > restBits) continue;
          samples.push({ hash: first.hash, quality: first.quality, timeMs: t + windowMs / 2 });
          samples.sort((a, b) => a.timeMs - b.timeMs);
          if (!done && options.enough?.(samples)) done = true;
        }
      }),
    );
  }
  return { samples, reads };
}

export interface RefineOptions {
  durationMs: number;
  lanes?: number;
  /** Most scene changes examined. */
  maxChanges?: number;
  /** Two neighbouring reference records this far apart, in bits, mark a change of scene. */
  changeBits?: number;
  matchBits?: number;
  /** The change is located in the received video to within this. */
  resolutionMs?: number;
  /** Allowance for frame timing in both videos, added at each end. */
  slackMs?: number;
  /** Fewest agreeing changes for the result to stand. */
  minChanges?: number;
  /** For measurement: told of each change located, as reference times and received times. */
  trace?: (change: { beforeMs: number; afterMs: number; receivedLoMs: number; receivedHiMs: number }) => void;
}

export interface Refined {
  offsetMs: number;
  uncertaintyMs: number;
  /** Scene changes that were located and agreed. */
  changes: number;
  reads: number;
}

/**
 * Narrows an accepted offset. Between two neighbouring reference records that
 * differ sharply, the picture changed at some moment after the first and no
 * later than the second. Finding that moment in the received video bounds the
 * offset to an interval as wide as the gap between the two records. Several
 * changes, falling at different points between records, bound it more tightly:
 * the offset must lie in all the intervals at once.
 *
 * Returns null when fewer than two changes can be located, when they
 * contradict one another or the accepted offset, or when nothing is gained.
 */
export async function refineOffset(
  read: FrameReader,
  reference: readonly Descriptor[],
  coarse: { offsetMs: number; uncertaintyMs: number },
  options: RefineOptions,
): Promise<Refined | null> {
  const changeBits = options.changeBits ?? 48;
  const matchBits = options.matchBits ?? 31;
  const resolutionMs = options.resolutionMs ?? 40;
  const slackMs = options.slackMs ?? 100;
  const lanes = Math.max(1, options.lanes ?? 1);
  const last = options.durationMs - 50;

  // Changes after which the picture holds still for a moment, so the frame after the change can be recognised.
  const changes: { before: Descriptor; after: Descriptor; settled: boolean }[] = [];
  for (let i = 0; i + 2 < reference.length; i++) {
    const before = reference[i]!;
    const after = reference[i + 1]!;
    const next = reference[i + 2]!;
    if (after.timeMs - before.timeMs > 600 || next.timeMs - after.timeMs > 600) continue;
    if (hammingDistance(before.hash, after.hash) < changeBits || hammingDistance(after.hash, next.hash) > matchBits) continue;
    const lo = before.timeMs - coarse.offsetMs - coarse.uncertaintyMs;
    const hi = after.timeMs - coarse.offsetMs + coarse.uncertaintyMs;
    if (lo < 0 || hi > last) continue;
    const settled = i > 0 && hammingDistance(reference[i - 1]!.hash, before.hash) <= matchBits;
    changes.push({ before, after, settled });
  }
  // Those with a still picture on both sides first; then spread through the video.
  changes.sort((a, b) => Number(b.settled) - Number(a.settled));
  const chosen = changes.slice(0, options.maxChanges ?? 6);

  let reads = 0;
  const intervals: [number, number][] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: lanes }, async (_, lane) => {
      while (next < chosen.length) {
        const { before, after } = chosen[next++]!;
        const isAfter = async (t: number): Promise<boolean | null> => {
          reads++;
          const d = await read(t, lane);
          return d ? hammingDistance(d.hash, after.hash) <= matchBits : null;
        };
        let lo = before.timeMs - coarse.offsetMs - coarse.uncertaintyMs;
        let hi = after.timeMs - coarse.offsetMs + coarse.uncertaintyMs;
        // The far end must already show the new scene, and the near end must not.
        if ((await isAfter(hi)) !== true || (await isAfter(lo)) !== false) continue;
        let readable = true;
        while (hi - lo > resolutionMs) {
          const mid = Math.round((lo + hi) / 2);
          const seen = await isAfter(mid);
          if (seen === null) {
            readable = false;
            break;
          }
          if (seen) hi = mid;
          else lo = mid;
        }
        if (!readable) continue;
        // Changed in the reference in (before, after]; in the received video in (lo, hi].
        options.trace?.({ beforeMs: before.timeMs, afterMs: after.timeMs, receivedLoMs: lo, receivedHiMs: hi });
        intervals.push([before.timeMs - hi - slackMs, after.timeMs - lo + slackMs]);
      }
    }),
  );

  if (intervals.length < (options.minChanges ?? 2)) return null;
  let from = coarse.offsetMs - coarse.uncertaintyMs;
  let to = coarse.offsetMs + coarse.uncertaintyMs;
  for (const [a, b] of intervals) {
    from = Math.max(from, a);
    to = Math.min(to, b);
  }
  if (from > to) return null; // the changes contradict one another: keep what was accepted
  const uncertaintyMs = Math.ceil((to - from) / 2);
  if (uncertaintyMs >= coarse.uncertaintyMs) return null;
  return { offsetMs: Math.round((from + to) / 2), uncertaintyMs, changes: intervals.length, reads };
}
