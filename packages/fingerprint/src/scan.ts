/**
 * Reading many frames quickly: a hidden copy of the video is played through
 * at high speed, in a few short stretches spread across it, and frames are
 * taken as they are presented.
 *
 * Seeking once per frame costs a decode from the previous keyframe every
 * time, about 160 ms per frame on a messaging-app copy however small the
 * picture. Playing through decodes each frame once.
 */
import type { Descriptor } from "./block.ts";
import { BarDetector, describeFrame, lumaFrame, type ContentBox, type Frame } from "./frame.ts";
import { hammingDistance } from "./pdq.ts";
import { DEFAULT_MIN_QUALITY, REST_BITS } from "./video.ts";

export interface ScanOptions {
  /** Stretches of the video to play through. */
  stretches?: number;
  /** Length of each stretch, in the video's own time. */
  stretchMs?: number;
  /** Take a frame about this often, in the video's own time. */
  everyMs?: number;
  /** Playback speed asked for. Browsers may give less. */
  rate?: number;
  minQuality?: number;
  /** Exactly these parts of the video, in milliseconds, instead of evenly spread stretches. */
  spans?: [number, number][];
  /** The content box, if already known from an earlier scan of the same video. */
  box?: ContentBox;
}

export interface ScannedFrame extends Descriptor {
  /** The next frame taken, a moment later, shows nearly the same picture. */
  atRest: boolean;
}

export interface ScanResult {
  frames: ScannedFrame[];
  box: ContentBox;
  width: number;
  height: number;
  durationMs: number;
  /** The parts of the video that were played through. */
  spans: [number, number][];
  timing: { framesRead: number; totalMs: number };
}

type FrameCallback = (now: number, metadata: { mediaTime: number }) => void;
type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (callback: FrameCallback) => number };

/**
 * The parts of a video not covered by `seen`, up to `budgetMs` of video in
 * all, for a second pass that looks where the first did not.
 */
export function unseenSpans(seen: readonly [number, number][], durationMs: number, budgetMs = 60_000): [number, number][] {
  const sorted = [...seen].sort((a, b) => a[0] - b[0]);
  const gaps: [number, number][] = [];
  let at = 0;
  for (const [from, to] of sorted) {
    if (from - at >= 250) gaps.push([at, from]);
    at = Math.max(at, to);
  }
  if (durationMs - at >= 250) gaps.push([at, durationMs]);
  const total = gaps.reduce((sum, [a, b]) => sum + (b - a), 0);
  if (total <= budgetMs) return gaps;
  // Too much to play through: keep the same share of each gap, from its middle.
  const share = budgetMs / total;
  return gaps.map(([a, b]) => {
    const keep = (b - a) * share;
    const middle = (a + b) / 2;
    return [Math.round(middle - keep / 2), Math.round(middle + keep / 2)] as [number, number];
  });
}

/** Whether this browser can report frames as a video plays. */
export function canScan(doc: Document = document): boolean {
  return "requestVideoFrameCallback" in doc.defaultView!.HTMLVideoElement.prototype;
}

const wait = (target: EventTarget, type: string, ms: number) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(() => reject(new Error(`timed out waiting for ${type}`))), ms);
    const finish = (then: () => void) => {
      clearTimeout(timer);
      target.removeEventListener(type, ok);
      target.removeEventListener("error", bad);
      then();
    };
    const ok = () => finish(resolve);
    const bad = () => finish(() => reject(new Error("the video could not be read")));
    target.addEventListener(type, ok);
    target.addEventListener("error", bad);
  });

export async function scanVideo(src: string, doc: Document = document, options: ScanOptions = {}): Promise<ScanResult> {
  const stretches = options.stretches ?? 8;
  const stretchMs = options.stretchMs ?? 1500;
  const everyMs = options.everyMs ?? 250;
  const rate = options.rate ?? 8;
  const minQuality = options.minQuality ?? DEFAULT_MIN_QUALITY;
  const started = performance.now();

  const video = doc.createElement("video") as FrameVideo;
  if (!video.requestVideoFrameCallback) throw new Error("this browser cannot report frames as a video plays");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";
  // In the page, but not visible: some browsers only present frames for an element that is attached.
  Object.assign(video.style, { position: "fixed", left: "0", top: "0", width: "2px", height: "2px", opacity: "0", pointerEvents: "none" });
  video.setAttribute("aria-hidden", "true");
  doc.body.append(video);

  try {
    const loaded = wait(video, "loadeddata", 30_000);
    video.src = src;
    await loaded;
    const width = video.videoWidth;
    const height = video.videoHeight;
    const durationMs = Math.round(video.duration * 1000);
    if (!(width > 0 && height > 0) || !Number.isFinite(durationMs)) throw new Error("the video has no readable picture");
    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2D canvas is available");

    // Where to look: the whole video if it is short, otherwise stretches spread across it.
    const spans: [number, number][] = [];
    if (options.spans) spans.push(...options.spans.filter(([a, b]) => b > a));
    else if (durationMs <= stretches * stretchMs) spans.push([0, durationMs]);
    else {
      for (let i = 0; i < stretches; i++) {
        const middle = ((i + 0.5) * durationMs) / stretches;
        spans.push([Math.max(0, middle - stretchMs / 2), Math.min(durationMs, middle + stretchMs / 2)]);
      }
    }

    // Black bars are found from the first few frames, which are held until then.
    const detector = new BarDetector();
    const held: { timeMs: number; frame: Frame; span: number }[] = [];
    let box: ContentBox | null = options.box ?? null;
    const taken: { timeMs: number; hash: Uint8Array; quality: number; span: number }[] = [];
    let framesRead = 0;
    const describe = (timeMs: number, frame: Frame, span: number) => {
      const d = describeFrame(frame, box);
      taken.push({ timeMs, hash: d.hash, quality: d.quality, span });
    };
    const settleBox = () => {
      if (box) return;
      box = detector.box() ?? { left: 0, top: 0, right: width, bottom: height };
      for (const h of held.splice(0)) describe(h.timeMs, h.frame, h.span);
    };

    video.playbackRate = rate;
    for (const [n, [from, to]] of spans.entries()) {
      if (Math.abs(video.currentTime * 1000 - from) > 1) {
        const seeked = wait(video, "seeked", 10_000);
        video.currentTime = from / 1000;
        await seeked;
      }
      let next = from;
      await new Promise<void>((resolve, reject) => {
        // Generous: the stretch at normal speed, and some more.
        const guard = setTimeout(() => finish(), (to - from) * 1.5 + 4000);
        let done = false;
        const finish = (error?: unknown) => {
          if (done) return;
          done = true;
          clearTimeout(guard);
          video.removeEventListener("ended", onEnded);
          video.pause();
          if (error) reject(error instanceof Error ? error : new Error(String(error)));
          else resolve();
        };
        const onEnded = () => finish();
        const onFrame: FrameCallback = (_now, metadata) => {
          if (done) return;
          const timeMs = Math.round(metadata.mediaTime * 1000);
          try {
            if (timeMs >= next) {
              context.drawImage(video, 0, 0, width, height);
              const frame = lumaFrame(context.getImageData(0, 0, width, height).data, width, height);
              framesRead++;
              detector.add(frame);
              if (box) describe(timeMs, frame, n);
              else {
                held.push({ timeMs, frame, span: n });
                if (held.length >= 6) settleBox();
              }
              next = timeMs + everyMs;
            }
          } catch (e) {
            return finish(e);
          }
          if (timeMs >= to - 1) finish();
          else video.requestVideoFrameCallback!(onFrame);
        };
        video.addEventListener("ended", onEnded);
        video.requestVideoFrameCallback!(onFrame);
        video.play().catch(finish);
      });
      if (n === 0) settleBox();
    }
    settleBox();

    // A frame is at rest when the next one taken, shortly after in the same stretch, is nearly the same.
    const frames: ScannedFrame[] = [];
    for (let i = 0; i < taken.length; i++) {
      const a = taken[i]!;
      const b = taken[i + 1];
      if (a.quality < minQuality) continue;
      const near = b !== undefined && b.span === a.span && b.timeMs - a.timeMs <= 3 * everyMs;
      const atRest = near && hammingDistance(a.hash, b!.hash) <= REST_BITS;
      frames.push({ hash: a.hash, quality: a.quality, timeMs: a.timeMs, atRest });
    }
    return { frames, box: box!, width, height, durationMs, spans, timing: { framesRead, totalMs: performance.now() - started } };
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
  }
}
