/**
 * Reading frames from a video in the browser and turning them into descriptors.
 *
 * Frames are read from a second, hidden, muted video element on the same
 * source, so the element the viewer is watching is not disturbed (decision
 * D13). Reading pixels needs the media to be same-origin or served with CORS
 * headers.
 */
import { coverage, serializeFingerprint, type Coverage, type Descriptor } from "./block.ts";
import { BarDetector, describeFrame, lumaFrame, type ContentBox, type Frame } from "./frame.ts";
import { hammingDistance } from "./pdq.ts";

export const DEFAULT_INTERVAL_MS = 500;
export const DEFAULT_MIN_QUALITY = 50;
/**
 * Two neighbouring samples further apart than this, in bits, are treated as a
 * scene change. The value is a starting point, not a calibrated one: it is to
 * be set from the benchmark corpus.
 */
export const SCENE_CHANGE_BITS = 64;
const SEEK_TIMEOUT_MS = 10_000;

export interface FrameGrabber {
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  /**
   * The frame shown at a time on the video's own timeline. Calls may overlap;
   * each decoder handles its own in turn. `lane` picks a decoder, so that
   * reads close together in time can share one and stay cheap.
   */
  grab(timeMs: number, lane?: number): Promise<Frame>;
  /** How many reads can proceed at once. */
  readonly lanes: number;
  close(): void;
}

/**
 * Several hidden decoders on one source, so frames at different places can be
 * read at the same time. Reading a frame costs a seek, and a seek is slow
 * however small the picture; doing three at once is the cheap way to go faster.
 */
export async function openFramePool(src: string, doc: Document = document, size = 3): Promise<FrameGrabber> {
  const first = await openFrameGrabber(src, doc);
  const rest = await Promise.all(Array.from({ length: Math.max(0, size - 1) }, () => openFrameGrabber(src, doc))).catch(() => [] as FrameGrabber[]);
  const all = [first, ...rest];
  let turn = 0;
  return {
    width: first.width,
    height: first.height,
    durationMs: first.durationMs,
    lanes: all.length,
    grab: (timeMs, lane) => all[(lane ?? turn++) % all.length]!.grab(timeMs),
    close: () => all.forEach((g) => g.close()),
  };
}

function once(target: EventTarget, type: string, failType: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer);
      target.removeEventListener(type, ok);
      target.removeEventListener(failType, bad);
      fn();
    };
    const ok = () => done(resolve);
    const bad = () => done(() => reject(new Error(`the video could not be read (${failType})`)));
    const timer = setTimeout(() => done(() => reject(new Error(`timed out waiting for ${type}`))), timeoutMs);
    target.addEventListener(type, ok);
    target.addEventListener(failType, bad);
  });
}

export async function openFrameGrabber(src: string, doc: Document = document): Promise<FrameGrabber> {
  const video = doc.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  const loaded = once(video, "loadeddata", "error", 30_000);
  video.src = src;
  await loaded;

  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!(width > 0 && height > 0) || !Number.isFinite(video.duration)) throw new Error("the video has no readable picture");
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("no 2D canvas is available");

  // One read at a time per decoder: overlapping calls wait their turn.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const result = tail.then(work, work);
    tail = result.catch(() => {});
    return result;
  };

  return {
    width,
    height,
    durationMs: Math.round(video.duration * 1000),
    lanes: 1,
    grab: (timeMs) => inTurn(async () => {
      const target = timeMs / 1000;
      if (Math.abs(video.currentTime - target) > 1e-4 || video.seeking) {
        const seeked = once(video, "seeked", "error", SEEK_TIMEOUT_MS);
        video.currentTime = target;
        await seeked;
      }
      // "seeked" can arrive before the frame at the new position is ready to
      // draw; drawing then would copy the previous frame. Wait until the
      // element says it has data for the current position.
      if (video.readyState < 2) await once(video, "canplay", "error", SEEK_TIMEOUT_MS);
      // Drawn at the video's own size: no scaling is left to the browser.
      context.drawImage(video, 0, 0, width, height);
      return lumaFrame(context.getImageData(0, 0, width, height).data, width, height);
    }),
    close() {
      video.removeAttribute("src");
      video.load();
    },
  };
}

/** Times, spread evenly, at which to look for black bars or take a small sample. */
export function spreadTimes(durationMs: number, count: number): number[] {
  const n = Math.max(1, count);
  return Array.from({ length: n }, (_, i) => Math.floor(((i + 0.5) * durationMs) / n));
}

export interface FingerprintOptions {
  intervalMs?: number;
  minQuality?: number;
  /** Add a sample just after each detected scene change (FR-19). Default true. */
  sceneChanges?: boolean;
  /** Overrides SCENE_CHANGE_BITS. */
  sceneChangeBits?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface FingerprintResult {
  block: Uint8Array<ArrayBuffer>;
  records: Descriptor[];
  coverage: Coverage;
  /** Records dropped for low quality. */
  discarded: number;
  box: ContentBox;
  sceneChanges: number[];
  /** Frames read, and the time it took, for judging speed (risk R12). */
  timing: { frames: number; totalMs: number };
}

/** Fingerprint a whole video on the reference grid. Used by publishing tools. */
export async function fingerprintVideo(grabber: FrameGrabber, options: FingerprintOptions = {}): Promise<FingerprintResult> {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const minQuality = options.minQuality ?? DEFAULT_MIN_QUALITY;
  const sceneChangeBits = options.sceneChangeBits ?? SCENE_CHANGE_BITS;
  const started = performance.now();
  let frames = 0;
  const grab = async (t: number) => {
    frames++;
    return grabber.grab(t);
  };

  // Pass 1: find black bars from a spread of frames.
  const detector = new BarDetector();
  for (const t of spreadTimes(grabber.durationMs, 8)) detector.add(await grab(t));
  const box = detector.box()!;

  // Pass 2: the grid.
  const times: number[] = [];
  for (let t = 0; t < grabber.durationMs; t += intervalMs) times.push(t);
  const grid: Descriptor[] = [];
  for (const [n, t] of times.entries()) {
    const d = describeFrame(await grab(t), box);
    grid.push({ hash: d.hash, timeMs: t, quality: d.quality });
    options.onProgress?.(n + 1, times.length);
  }

  // Pass 3: where two neighbours differ sharply, find the change between them
  // by halving the gap, and keep the first frame after it.
  const extra: Descriptor[] = [];
  const sceneChanges: number[] = [];
  if (options.sceneChanges !== false) {
    for (let n = 1; n < grid.length; n++) {
      const before = grid[n - 1]!;
      const after = grid[n]!;
      if (hammingDistance(before.hash, after.hash) <= sceneChangeBits) continue;
      let lo = before.timeMs;
      let hi = after.timeMs;
      let found: Descriptor = after;
      while (hi - lo > 40) {
        const mid = Math.round((lo + hi) / 2);
        const d = describeFrame(await grab(mid), box);
        if (hammingDistance(d.hash, before.hash) <= hammingDistance(d.hash, after.hash)) lo = mid;
        else {
          hi = mid;
          found = { hash: d.hash, timeMs: mid, quality: d.quality };
        }
      }
      sceneChanges.push(hi);
      if (found.timeMs !== after.timeMs) extra.push(found);
    }
  }

  const all = [...grid, ...extra].sort((a, b) => a.timeMs - b.timeMs);
  const records = all.filter((r) => r.quality >= minQuality);
  return {
    block: serializeFingerprint(records),
    records,
    coverage: coverage(records, grabber.durationMs, intervalMs),
    discarded: all.length - records.length,
    box,
    sceneChanges,
    timing: { frames, totalMs: performance.now() - started },
  };
}

export interface SampleResult {
  descriptors: Descriptor[];
  box: ContentBox;
  timing: { frames: number; totalMs: number };
}

/** Two frames this far apart or closer, in bits, are taken to show a picture at rest. */
export const REST_BITS = 8;
const REST_WINDOW_MS = 250;

/**
 * A second, more careful sample: only frames at rest, where the picture a
 * quarter of a second later is nearly the same. A frame caught while the
 * picture scrolls matches nothing, even at exactly the right instant, because
 * a copy's frames do not line up with the original's to the frame.
 *
 * Costs two frame reads per place looked at, so it is used only when the
 * first sample was not enough.
 */
export async function sampleAtRest(
  grabber: FrameGrabber,
  box: ContentBox | null,
  options: { places?: number; want?: number; minQuality?: number; enough?: (descriptors: readonly Descriptor[]) => boolean } = {},
): Promise<SampleResult> {
  const started = performance.now();
  const places = options.places ?? 24;
  const want = options.want ?? 12;
  const minQuality = options.minQuality ?? DEFAULT_MIN_QUALITY;
  const descriptors: Descriptor[] = [];
  let frames = 0;
  let done = false;
  // One place at a time per decoder; the two reads of a pair share a decoder, since they are close in time.
  const look = async (i: number, lane: number) => {
    const base = Math.floor(((i + 0.5) * grabber.durationMs) / places);
    for (const shift of [0, 400]) {
      const t = base + shift;
      if (t + REST_WINDOW_MS > grabber.durationMs - 50) continue;
      const first = describeFrame(await grabber.grab(t, lane), box);
      const later = describeFrame(await grabber.grab(t + REST_WINDOW_MS, lane), box);
      frames += 2;
      if (first.quality >= minQuality && hammingDistance(first.hash, later.hash) <= REST_BITS) {
        // Timed at the middle of the stretch seen to be still.
        descriptors.push({ hash: first.hash, quality: first.quality, timeMs: t + REST_WINDOW_MS / 2 });
        // The caller may already have what it needs; every further place costs two reads.
        if (options.enough?.([...descriptors].sort((a, b) => a.timeMs - b.timeMs))) done = true;
        return;
      }
    }
  };
  // Places are taken in an order that spreads them across the video, so stopping early still covers it.
  const order = Array.from({ length: places }, (_, i) => i).sort((a, b) => ((a * 7) % places) - ((b * 7) % places));
  let next = 0;
  await Promise.all(
    Array.from({ length: grabber.lanes }, async (_, lane) => {
      while (!done && next < order.length && descriptors.length < want) await look(order[next++]!, lane);
    }),
  );
  descriptors.sort((a, b) => a.timeMs - b.timeMs);
  return { descriptors, box: box ?? { left: 0, top: 0, right: grabber.width, bottom: grabber.height }, timing: { frames, totalMs: performance.now() - started } };
}

/** Describe a handful of frames from a received video. Used by the player for recovery. */
export async function sampleVideo(grabber: FrameGrabber, count = 12, minQuality = DEFAULT_MIN_QUALITY): Promise<SampleResult> {
  const started = performance.now();
  const detector = new BarDetector();
  // All at once: a grabber with several decoders reads them side by side.
  const frames = await Promise.all(spreadTimes(grabber.durationMs, count).map(async (timeMs) => ({ timeMs, frame: await grabber.grab(timeMs) })));
  for (const { frame } of frames) detector.add(frame);
  const box = detector.box()!;
  const descriptors = frames
    .map(({ timeMs, frame }) => ({ timeMs, ...describeFrame(frame, box) }))
    .filter((d) => d.quality >= minQuality);
  return { descriptors, box, timing: { frames: frames.length, totalMs: performance.now() - started } };
}
