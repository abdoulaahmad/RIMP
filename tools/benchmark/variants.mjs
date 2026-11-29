// Makes the benchmark's copies of each original, with FFmpeg (S8-3).
//   node tools/benchmark/variants.mjs
// Originals are in spike/clips/originals; copies go to spike/out/variants. Neither
// is committed. A copy that already exists is left alone, so this can be rerun.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ffmpegPath } from "../lib/video.mjs";

const root = new URL("../../spike/", import.meta.url);
const path = (p) => fileURLToPath(new URL(p.split("/").map(encodeURIComponent).join("/"), root));

// The shorter side becomes n pixels, whichever way up the recording is.
const scale = (n) => `scale='if(gt(iw,ih),-2,${n})':'if(gt(iw,ih),${n},-2)'`;

/** name -> { before: arguments ahead of the input, after: arguments following it, trimMs } */
export const VARIANTS = {
  "1080p": { after: ["-vf", scale(1080), "-crf", "28"] },
  "720p": { after: ["-vf", scale(720), "-crf", "28"] },
  "360p": { after: ["-vf", scale(360), "-crf", "30"] },
  crf28: { after: ["-crf", "28"] },
  crf34: { after: ["-crf", "34"] },
  fps15: { after: ["-r", "15", "-crf", "28"] },
  fps30: { after: ["-r", "30", "-crf", "28"] },
  "trim3.3": { before: ["-ss", "3.3"], after: ["-crf", "28"], trimMs: 3300 },
  "trim7.7": { before: ["-ss", "7.7"], after: ["-crf", "28"], trimMs: 7700 },
  "trim11.1-360p": { before: ["-ss", "11.1"], after: ["-vf", scale(360), "-crf", "30"], trimMs: 11100 },
  letterbox: { after: ["-vf", "pad=max(iw\\,ih):max(iw\\,ih):(ow-iw)/2:(oh-ih)/2:black", "-crf", "28"] },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(path("out/variants"), { recursive: true });
  for (const file of readdirSync(path("clips/originals")).filter((f) => /\.(mp4|mov|m4v|webm|mkv)$/i.test(f)).sort()) {
    const stem = file.replace(/\.[^.]+$/, "");
    for (const [name, v] of Object.entries(VARIANTS)) {
      const out = path(`out/variants/${stem}@${name}.mp4`);
      if (existsSync(out)) continue;
      console.log("making", `${stem}@${name}.mp4`);
      execFileSync(ffmpegPath(), ["-v", "error", "-y", ...(v.before ?? []), "-i", path(`clips/originals/${file}`), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", ...v.after, out], { stdio: "inherit" });
    }
  }
}
