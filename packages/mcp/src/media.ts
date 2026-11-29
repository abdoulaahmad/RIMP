/** Reading a video file with FFmpeg: its size and length, its frames, and still images of it. */
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { Region } from "@rimp/spec";

const run = promisify(execFile);

/** FFmpeg is taken from RIMP_FFMPEG or FFMPEG, or found on the PATH. */
export const ffmpegPath = (): string => process.env.RIMP_FFMPEG ?? process.env.FFMPEG ?? "ffmpeg";

export class MediaError extends Error {}

export interface VideoFile {
  width: number;
  height: number;
  durationMs: number;
}

async function ffmpeg(args: string[], maxBuffer = 1 << 26): Promise<{ stdout: Buffer; stderr: string }> {
  try {
    const out = await run(ffmpegPath(), args, { encoding: "buffer", maxBuffer });
    return { stdout: out.stdout, stderr: out.stderr.toString("utf8") };
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: Buffer; stderr?: Buffer };
    if (err.code === "ENOENT") throw new MediaError("FFmpeg was not found. Install it, or set RIMP_FFMPEG to its full path.");
    // FFmpeg exits with an error when asked only to describe a file; what it wrote is still wanted.
    return { stdout: err.stdout ?? Buffer.alloc(0), stderr: (err.stderr ?? Buffer.alloc(0)).toString("utf8") };
  }
}

/** Width, height and length, as FFmpeg describes the file. */
export async function probe(file: string): Promise<VideoFile> {
  const { stderr } = await ffmpeg(["-hide_banner", "-i", file]);
  const size = /Stream.*Video:.*?[, ](\d{2,5})x(\d{2,5})/.exec(stderr);
  const duration = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr);
  const rotate = /rotation of (-?\d+(?:\.\d+)?) degrees/.exec(stderr);
  if (!size || !duration) throw new MediaError("That file could not be read as a video.");
  let [width, height] = [Number(size[1]), Number(size[2])];
  if (rotate && Math.abs(Number(rotate[1])) % 180 === 90) [width, height] = [height, width];
  return { width, height, durationMs: Math.round((Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000) };
}

/**
 * The frame on screen at each sampling instant, from the start, at the
 * video's own size, as RGB. `round=up` gives the last frame at or before each
 * instant; FFmpeg's default would hand back one from up to half an interval later.
 * The array yielded is reused for the next frame.
 */
export async function* gridFrames(file: string, video: VideoFile, intervalMs: number): AsyncGenerator<{ timeMs: number; rgb: Uint8Array }> {
  const child = spawn(ffmpegPath(), ["-v", "error", "-i", file, "-vf", `fps=${1000 / intervalMs}:round=up`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "ignore"] });
  const failed = new Promise<never>((_, reject) => child.once("error", () => reject(new MediaError("FFmpeg was not found. Install it, or set RIMP_FFMPEG to its full path."))));
  failed.catch(() => {});
  const size = video.width * video.height * 3;
  const frame = new Uint8Array(size);
  let filled = 0;
  let n = 0;
  const chunks = child.stdout[Symbol.asyncIterator]();
  for (;;) {
    const next = await Promise.race([chunks.next(), failed]);
    if (next.done) break;
    const chunk = next.value as Buffer;
    let at = 0;
    while (at < chunk.length) {
      const take = Math.min(size - filled, chunk.length - at);
      frame.set(chunk.subarray(at, at + take), filled);
      filled += take;
      at += take;
      if (filled === size) {
        yield { timeMs: n++ * intervalMs, rgb: frame };
        filled = 0;
      }
    }
  }
}

/** Colours for drawn regions, in order; named so a result can say which is which. */
export const COLOURS = ["yellow", "cyan", "magenta", "lime", "orange", "red", "white", "blue"] as const;

export interface StillOptions {
  /** The longer side of the image, in pixels. */
  maxSide?: number;
  /** Lines every tenth of the width and height, to help read off positions. */
  grid?: boolean;
  /** Regions to outline, as fractions of the picture. */
  boxes?: Region[];
}

/** A JPEG of the frame at a time. */
export async function still(file: string, timeMs: number, options: StillOptions = {}): Promise<Buffer> {
  const side = Math.round(options.maxSide ?? 1024);
  const filters = [`scale='if(gt(iw,ih),min(${side},iw),-2)':'if(gt(iw,ih),-2,min(${side},ih))'`];
  if (options.grid) filters.push("drawgrid=w=iw/10:h=ih/10:t=1:color=white@0.6", "drawgrid=w=iw/2:h=ih/2:t=2:color=red@0.7");
  (options.boxes ?? []).forEach((b, i) => {
    const n = (v: number) => v.toFixed(5);
    filters.push(`drawbox=x=iw*${n(b.x)}:y=ih*${n(b.y)}:w=iw*${n(b.w)}:h=ih*${n(b.h)}:color=black@1:t=5`);
    filters.push(`drawbox=x=iw*${n(b.x)}:y=ih*${n(b.y)}:w=iw*${n(b.w)}:h=ih*${n(b.h)}:color=${COLOURS[i % COLOURS.length]}@1:t=3`);
  });
  const { stdout } = await ffmpeg(["-v", "error", "-ss", (Math.max(0, timeMs) / 1000).toFixed(3), "-i", file, "-frames:v", "1", "-vf", filters.join(","), "-q:v", "4", "-f", "image2pipe", "-c:v", "mjpeg", "-"]);
  if (stdout.length < 100) throw new MediaError("No frame could be read at that time.");
  return stdout;
}
