// Measures the recovery decision on the spike's clips, outside the browser:
// twelve frames of each copy against its original's fingerprint, and against
// every other clip's. Clips are not in Git.  Run: node tools/measure-recovery.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BarDetector, describeFrame, lumaFrame } from "../packages/fingerprint/src/frame.ts";
import { estimateOffset } from "../packages/recovery/src/align.ts";
import { fingerprintFile } from "./lib/fingerprint.mjs";
import { frameAt, probe } from "./lib/video.mjs";

const root = new URL("../spike/", import.meta.url);
const path = (p) => fileURLToPath(new URL(p.split("/").map(encodeURIComponent).join("/"), root));

/** What the player does: twelve frames spread through the copy, bars found from those frames. */
function sample(file) {
  const info = probe(file);
  const detector = new BarDetector();
  const frames = [];
  for (let i = 0; i < 12; i++) {
    const timeMs = Math.floor(((i + 0.5) * info.durationMs) / 12);
    const rgb = frameAt(file, info, timeMs);
    if (!rgb) continue;
    const frame = lumaFrame(rgb, info.width, info.height, 3);
    detector.add(frame);
    frames.push({ timeMs, frame });
  }
  const box = detector.box();
  return frames.map(({ timeMs, frame }) => ({ timeMs, ...describeFrame(frame, box) })).filter((d) => d.quality >= 50);
}

const originals = {};
for (const f of readdirSync(path("clips/originals")).filter((f) => f.endsWith(".mp4")).sort()) {
  originals[f.replace(/\.mp4$/, "")] = (await fingerprintFile(path(`clips/originals/${f}`))).records;
  console.log("reference", f, originals[f.replace(/\.mp4$/, "")].length, "records");
}

const copies = [];
const pairs = path("out/platform-results.json");
if (existsSync(pairs)) for (const p of JSON.parse(readFileSync(pairs, "utf8"))) copies.push({ kind: "whatsapp", clip: p.by_duration, file: path(`clips/platform/${p.platform}/${p.file}`), trueOffset: 0 });
const TRIMS = { "trim3.3": 3300, "trim7.7-360p": 7700, "360p": 0, letterbox: 0, fps15: 0 };
for (const f of readdirSync(path("out/variants")).sort()) {
  const m = /^(.*)@(.+)\.mp4$/.exec(f);
  if (m && originals[m[1]] && m[2] in TRIMS) copies.push({ kind: m[2], clip: m[1], file: path(`out/variants/${f}`), trueOffset: TRIMS[m[2]] });
}

const rows = [];
let wrongAccepts = 0;
let crossChecks = 0;
for (const copy of copies) {
  const samples = sample(copy.file);
  const own = estimateOffset(samples, originals[copy.clip]);
  const row = { kind: copy.kind, clip: copy.clip, samples: samples.length, accepted: own.ok, support: own.support, overlap: own.overlap, reason: own.ok ? "" : own.reason };
  if (own.ok) Object.assign(row, { errorMs: Math.abs(own.offsetMs - copy.trueOffset), uncertaintyMs: own.uncertaintyMs, within: Math.abs(own.offsetMs - copy.trueOffset) <= own.uncertaintyMs });
  // The same samples against every other clip must never be accepted.
  for (const [name, reference] of Object.entries(originals)) {
    if (name === copy.clip) continue;
    crossChecks++;
    if (estimateOffset(samples, reference).ok) { wrongAccepts++; row.wronglyAccepted = [...(row.wronglyAccepted ?? []), name]; }
  }
  rows.push(row);
  console.log(JSON.stringify(row));
}
const summary = {};
for (const r of rows) {
  const s = (summary[r.kind] ??= { copies: 0, accepted: 0, offsetWithinUncertainty: 0, worstErrorMs: 0, supports: [] });
  s.copies++; s.supports.push(`${r.support}/${r.samples}`);
  if (r.accepted) { s.accepted++; if (r.within) s.offsetWithinUncertainty++; s.worstErrorMs = Math.max(s.worstErrorMs, r.errorMs); }
}
console.log(JSON.stringify({ summary, crossChecks, wrongAccepts }, null, 1));
writeFileSync(path("out/recovery-results.json"), JSON.stringify({ rows, summary, crossChecks, wrongAccepts }, null, 1));
