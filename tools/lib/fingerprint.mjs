// Fingerprint a video file outside the browser, with the same code the browser uses
// for everything after decoding.
import { BarDetector, describeFrame, lumaFrame } from "../../packages/fingerprint/src/frame.ts";
import { frames, probe } from "./video.mjs";

export async function fingerprintFile(file, { intervalMs = 500, minQuality = 50, removeBars = true } = {}) {
  const info = probe(file);
  // Pass 1: bars, from every fourth sample.
  const detector = new BarDetector();
  if (removeBars) {
    for await (const f of frames(file, info, intervalMs * 4)) detector.add(lumaFrame(f.rgb, info.width, info.height, 3));
  }
  const box = removeBars ? detector.box() : null;
  const all = [];
  for await (const f of frames(file, info, intervalMs)) {
    if (f.timeMs >= info.durationMs) break;
    const d = describeFrame(lumaFrame(f.rgb, info.width, info.height, 3), box);
    all.push({ hash: d.hash, timeMs: f.timeMs, quality: d.quality });
  }
  return { info, box, all, records: all.filter((r) => r.quality >= minQuality) };
}
