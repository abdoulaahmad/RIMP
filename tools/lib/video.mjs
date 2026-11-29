// Decoding video to raw frames with FFmpeg, for tools that run outside a browser.
// FFmpeg is taken from $FFMPEG, or from the spike's Python environment.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

let cached;
export function ffmpegPath() {
  if (cached) return cached;
  if (process.env.FFMPEG) return (cached = process.env.FFMPEG);
  const python = fileURLToPath(new URL("../../spike/.venv/bin/python", import.meta.url));
  if (existsSync(python)) {
    cached = execFileSync(python, ["-I", "-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"], { encoding: "utf8" }).trim();
    return cached;
  }
  return (cached = "ffmpeg");
}

/** Width, height and duration, read from FFmpeg's description of the file. */
export function probe(file) {
  let text = "";
  try {
    execFileSync(ffmpegPath(), ["-hide_banner", "-i", file], { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
  } catch (e) {
    text = String(e.stderr ?? "");
  }
  const size = /Stream.*Video:.*?[, ](\d{2,5})x(\d{2,5})/.exec(text);
  const duration = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  const rotate = /rotation of (-?\d+(?:\.\d+)?) degrees/.exec(text);
  if (!size || !duration) throw new Error(`cannot read ${file}`);
  let [width, height] = [Number(size[1]), Number(size[2])];
  if (rotate && Math.abs(Number(rotate[1])) % 180 === 90) [width, height] = [height, width];
  return { width, height, durationMs: Math.round((Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000) };
}

/** Yields { timeMs, rgb } for frames sampled at a fixed rate from the start, at the video's own size. */
export async function* frames(file, { width, height }, intervalMs = 500) {
  // round=up gives, for each sampling instant, the frame on screen at that instant
  // (the last one at or before it). FFmpeg's default rounds to the nearest instant,
  // which hands back a frame from up to half an interval later.
  const args = ["-v", "error", "-i", file, "-vf", `fps=${1000 / intervalMs}:round=up`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"];
  const child = spawn(ffmpegPath(), args, { stdio: ["ignore", "pipe", "inherit"] });
  const size = width * height * 3;
  let buffer = Buffer.alloc(0);
  let n = 0;
  for await (const chunk of child.stdout) {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    while (buffer.length >= size) {
      yield { timeMs: n++ * intervalMs, rgb: new Uint8Array(buffer.buffer, buffer.byteOffset, size).slice() };
      buffer = buffer.subarray(size);
    }
  }
}

/** One frame, the one shown at a given time, at the video's own size. */
export function frameAt(file, { width, height }, timeMs) {
  const out = execFileSync(
    ffmpegPath(),
    ["-v", "error", "-ss", (timeMs / 1000).toFixed(3), "-i", file, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
    { maxBuffer: width * height * 3 + 1024 },
  );
  return out.length === width * height * 3 ? new Uint8Array(out.buffer, out.byteOffset, out.length) : null;
}
