// Measures the TypeScript fingerprint on the spike's clips: each WhatsApp copy
// and each generated variant against its original. Clips are not in Git.
// Run: node tools/measure-clips.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hammingDistance } from "../packages/fingerprint/src/pdq.ts";
import { fingerprintFile } from "./lib/fingerprint.mjs";

const root = new URL("../spike/", import.meta.url);
const path = (p) => fileURLToPath(new URL(p.split("/").map(encodeURIComponent).join("/"), root));
const MATCH = 31;

const originals = {};
for (const f of readdirSync(path("clips/originals")).filter((f) => f.endsWith(".mp4")).sort()) {
  const t0 = performance.now();
  originals[f.replace(/\.mp4$/, "")] = await fingerprintFile(path(`clips/originals/${f}`));
  console.log("original", f, originals[f.replace(/\.mp4$/, "")].all.length, "frames", Math.round(performance.now() - t0), "ms");
}

function compare(copy, original, trimMs = 0) {
  const byTime = new Map(original.all.map((r) => [r.timeMs, r]));
  const distances = [];
  for (const r of copy.all) {
    if (r.quality < 50) continue;
    const ref = byTime.get(Math.round((r.timeMs + trimMs) / 500) * 500);
    if (ref && ref.quality >= 50) distances.push(hammingDistance(r.hash, ref.hash));
  }
  distances.sort((a, b) => a - b);
  return {
    frames: distances.length,
    matching: distances.filter((d) => d <= MATCH).length / distances.length,
    median: distances[Math.floor(distances.length / 2)],
    worst: distances.at(-1),
  };
}

const rows = [];
// WhatsApp copies, paired with originals by duration in the spike run.
const pairsFile = path("out/platform-results.json");
const copies = process.env.ORIGINALS_ONLY !== "1";
if (copies && existsSync(pairsFile)) {
  for (const p of JSON.parse(readFileSync(pairsFile, "utf8"))) {
    const copy = await fingerprintFile(path(`clips/platform/${p.platform}/${p.file}`));
    rows.push({ kind: "whatsapp", clip: p.by_duration, size: `${copy.info.width}x${copy.info.height}`, ...compare(copy, originals[p.by_duration]) });
    console.log(rows.at(-1));
  }
}
// Generated variants that keep the timeline.
for (const f of readdirSync(path("out/variants")).sort()) {
  const m = /^(.*)@(crf34|720p|360p|letterbox)\.mp4$/.exec(f);
  if (!copies || !m || !originals[m[1]]) continue;
  const copy = await fingerprintFile(path(`out/variants/${f}`));
  rows.push({ kind: m[2], clip: m[1], size: `${copy.info.width}x${copy.info.height}`, bars: copy.box && (copy.box.left > 0 || copy.box.top > 0), ...compare(copy, originals[m[1]]) });
  console.log(rows.at(-1));
}

// Different clips must stay apart.
let closest = 256;
let crossMatches = 0;
let crossPairs = 0;
const confusable = [];
const names = Object.keys(originals);
for (const a of names) for (const b of names) {
  if (a >= b) continue;
  let matches = 0;
  for (const ra of originals[a].records) for (const rb of originals[b].records) {
    const d = hammingDistance(ra.hash, rb.hash);
    crossPairs++;
    if (d <= MATCH) matches++;
    if (d < closest) closest = d;
  }
  crossMatches += matches;
  if (matches) confusable.push({ a, b, matchingFramePairs: matches });
}
console.log("clip pairs with any matching frames:", confusable);
const summary = {};
for (const r of rows) {
  const s = (summary[r.kind] ??= { copies: 0, matching: 0, worst: 0, medians: [] });
  s.copies++; s.matching += r.matching; s.worst = Math.max(s.worst, r.worst); s.medians.push(r.median);
}
for (const s of Object.values(summary)) s.matching = +(s.matching / s.copies).toFixed(4);
console.log(JSON.stringify({ summary, crossClip: { framePairs: crossPairs, matching: crossMatches, closest } }, null, 1));
if (copies) writeFileSync(path("out/ts-fingerprint-results.json"), JSON.stringify({ rows, summary, crossClip: { crossPairs, crossMatches, closest } }, null, 1));
