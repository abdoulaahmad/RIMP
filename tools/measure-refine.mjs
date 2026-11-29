// Measures the guided second look and fine alignment on the spike's clips,
// outside the browser. Clips are not in Git.  Run: node tools/measure-refine.mjs
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";
import { BarDetector, describeFrame, lumaFrame } from "../packages/fingerprint/src/frame.ts";
import { hammingDistance } from "../packages/fingerprint/src/pdq.ts";
import { estimateOffset, rankOffsets } from "../packages/recovery/src/align.ts";
import { lookAtRest, refineOffset } from "../packages/recovery/src/refine.ts";
import { fingerprintFile } from "./lib/fingerprint.mjs";
import { ffmpegPath, probe } from "./lib/video.mjs";

const root = new URL("../spike/", import.meta.url);
const path = (p) => fileURLToPath(new URL(p.split("/").map(encodeURIComponent).join("/"), root));
const LANES = 3;
// Thresholds to try, as JSON: LOOK='{"referenceRestBits":16}' FINE='{"changeBits":48}'
const LOOK = JSON.parse(process.env.LOOK ?? "{}");
const FINE = JSON.parse(process.env.FINE ?? "{}");

/** The unguided second look, as the player's sampleAtRest takes it. */
async function blindRest(read, durationMs, enough, places = 24, want = 12) {
  const samples = [];
  let reads = 0;
  const order = Array.from({ length: places }, (_, i) => i).sort((a, b) => ((a * 7) % places) - ((b * 7) % places));
  for (const i of order) {
    if (samples.length >= want || enough([...samples].sort((a, b) => a.timeMs - b.timeMs))) break;
    const base = Math.floor(((i + 0.5) * durationMs) / places);
    for (const shift of [0, 400]) {
      const t = base + shift;
      if (t + 250 > durationMs - 50) continue;
      const first = await read(t);
      const later = await read(t + 250);
      reads += 2;
      if (first && later && first.quality >= 50 && hammingDistance(first.hash, later.hash) <= 8) {
        samples.push({ hash: first.hash, quality: first.quality, timeMs: t + 125 });
        break;
      }
    }
  }
  return { samples: samples.sort((a, b) => a.timeMs - b.timeMs), reads };
}

/** Every frame of a file, in order, with its presentation time. One decoding pass. */
async function* everyFrame(file, info) {
  const child = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "info", "-nostats", "-i", file, "-vf", "showinfo", "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "pipe"] });
  const times = [];
  let text = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    text += chunk;
    const lines = text.split("\n");
    text = lines.pop();
    for (const line of lines) {
      const m = /showinfo.*pts_time:\s*([\d.]+)/.exec(line);
      if (m) times.push(Math.round(Number(m[1]) * 1000));
    }
  });
  const size = info.width * info.height * 3;
  // Filled in place: joining chunks as they arrive copies each large frame many times over.
  const frame = new Uint8Array(size);
  let filled = 0;
  let n = 0;
  for await (const chunk of child.stdout) {
    let at = 0;
    while (at < chunk.length) {
      const take = Math.min(size - filled, chunk.length - at);
      frame.set(chunk.subarray(at, at + take), filled);
      filled += take;
      at += take;
      if (filled === size) {
        while (times.length <= n) await new Promise((r) => setTimeout(r, 1));
        yield { timeMs: times[n++], rgb: frame };
        filled = 0;
      }
    }
  }
}

/**
 * Describes every frame of a copy once, so that any number of reads cost
 * nothing. A read gives the frame shown at that time, as a browser does: the
 * last frame at or before it.
 */
async function reader(file, info, sampleTimes) {
  const pass = async (box, keep) => {
    const all = [];
    const kept = new Map();
    let previous = null;
    let pending = [...sampleTimes];
    for await (const f of everyFrame(file, info)) {
      const frame = lumaFrame(f.rgb, info.width, info.height, 3);
      if (keep) {
        while (pending.length && previous && f.timeMs > pending[0]) kept.set(pending.shift(), previous);
        previous = frame;
      }
      all.push({ timeMs: f.timeMs, ...describeFrame(frame, box) });
    }
    for (const t of pending) if (previous) kept.set(t, previous);
    return { all, kept };
  };
  // Kept between runs, so that thresholds can be tried without decoding again.
  const saved = path(`out/copy-cache/${createHash("sha1").update(file).digest("hex")}.json`);
  let all;
  if (existsSync(saved)) all = JSON.parse(readFileSync(saved, "utf8")).map((d) => ({ ...d, hash: new Uint8Array(Buffer.from(d.hash, "hex")) }));
  else {
    let kept;
    ({ all, kept } = await pass(null, true));
    const detector = new BarDetector();
    for (const f of kept.values()) detector.add(f);
    const box = detector.box();
    if (box && (box.left > 0 || box.top > 0 || box.right < info.width || box.bottom < info.height)) ({ all } = await pass(box, false));
    mkdirSync(path("out/copy-cache"), { recursive: true });
    writeFileSync(saved, JSON.stringify(all.map((d) => ({ timeMs: d.timeMs, quality: d.quality, hash: Buffer.from(d.hash).toString("hex") }))));
  }
  let reads = 0;
  const read = async (t) => {
    reads++;
    let lo = 0;
    let hi = all.length - 1;
    if (all.length === 0 || t < all[0].timeMs) return all[0] ?? null;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (all[mid].timeMs <= t) lo = mid;
      else hi = mid - 1;
    }
    return all[lo];
  };
  return { read, reads: () => reads, frames: all.length };
}

const originals = {};
const cacheFile = path("out/reference-cache.json");
const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
for (const f of readdirSync(path("clips/originals")).filter((f) => f.endsWith(".mp4")).sort()) {
  const name = f.replace(/\.mp4$/, "");
  cache[name] ??= (await fingerprintFile(path(`clips/originals/${f}`))).records.map((r) => ({ ...r, hash: Buffer.from(r.hash).toString("hex") }));
  originals[name] = cache[name].map((r) => ({ ...r, hash: new Uint8Array(Buffer.from(r.hash, "hex")) }));
}
writeFileSync(cacheFile, JSON.stringify(cache));

// A trimmed copy starts at the first frame at or after the trim point, and these
// recordings have gaps between frames of up to a second. The true offset is that
// frame's time, not the trim point.
const startsFile = path("out/trim-starts.json");
const starts = existsSync(startsFile) ? JSON.parse(readFileSync(startsFile, "utf8")) : {};
function trueTrim(clip, trimMs) {
  if (trimMs === 0) return 0;
  const key = `${clip}@${trimMs}`;
  if (!(key in starts)) {
    const out = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "info", "-nostats", "-i", path(`clips/originals/${clip}.mp4`), "-vf", "showinfo", "-an", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 28 });
    const times = [...out.stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Number(m[1]) * 1000);
    for (const t of [3300, 7700]) starts[`${clip}@${t}`] = Math.round(times.find((x) => x >= t - 0.5) ?? t);
    writeFileSync(startsFile, JSON.stringify(starts));
  }
  return starts[key];
}

const copies = [];
const pairs = path("out/platform-results.json");
if (existsSync(pairs)) for (const p of JSON.parse(readFileSync(pairs, "utf8"))) copies.push({ kind: "whatsapp", clip: p.by_duration, file: path(`clips/platform/${p.platform}/${p.file}`), trueOffset: 0 });
const TRIMS = { "trim3.3": 3300, "trim7.7-360p": 7700, "360p": 0, letterbox: 0, fps15: 0 };
for (const f of readdirSync(path("out/variants")).sort()) {
  const m = /^(.*)@(.+)\.mp4$/.exec(f);
  if (m && originals[m[1]] && m[2] in TRIMS) copies.push({ kind: m[2], clip: m[1], file: path(`out/variants/${f}`), trueOffset: trueTrim(m[1], TRIMS[m[2]]) });
}
const only = process.argv[2];

const rows = [];
for (const copy of copies) {
  if (only && !`${copy.kind} ${copy.clip}`.includes(only)) continue;
  const info = probe(copy.file);
  // First look, as the player takes it.
  const times = Array.from({ length: 12 }, (_, i) => Math.floor(((i + 0.5) * info.durationMs) / 12));
  const r = await reader(copy.file, info, times);
  const first = (await Promise.all(times.map(async (t) => ({ ...(await r.read(t)), timeMs: t })))).filter((d) => d.hash && d.quality >= 50);

  const row = { kind: copy.kind, clip: copy.clip, trueOffset: copy.trueOffset, wrong: [] };
  let accepted = null;
  for (const [name, reference] of Object.entries(originals)) {
    const own = name === copy.clip;
    let result = estimateOffset(first, reference);
    let look = "first";
    let reads;
    if (!result.ok && result.reason !== "no_match") {
      const offsets = rankOffsets(first, reference, 2).map((o) => o.offsetMs);
      const decided = (s) => estimateOffset(s, reference).ok;
      const guided = await lookAtRest(r.read, reference, offsets, { durationMs: info.durationMs, lanes: LANES, enough: decided, ...LOOK });
      reads = guided.reads;
      let samples = guided.samples;
      const byGuide = decided(samples);
      if (!byGuide) {
        // As the player does: not decided that way, so look all through the video.
        const found = samples;
        const merged = (more) => [...found, ...more.filter((d) => found.every((f) => Math.abs(f.timeMs - d.timeMs) >= 200))].sort((a, b) => a.timeMs - b.timeMs);
        const rest = await blindRest(r.read, info.durationMs, (more) => decided(merged(more)));
        reads += rest.reads;
        samples = merged(rest.samples);
      }
      const retry = estimateOffset(samples, reference);
      if (own) row.guided = { reads, guidedReads: guided.reads, byGuide, samples: samples.length, accepted: retry.ok, support: retry.support, reason: retry.ok ? "" : retry.reason, firstReason: result.reason };
      if (retry.ok) { result = retry; look = "second"; }
    }
    if (own) {
      row.accepted = result.ok;
      row.look = result.ok ? look : "";
      if (result.ok) { accepted = result; row.coarseErrorMs = Math.abs(result.offsetMs - copy.trueOffset); row.coarseUncertaintyMs = result.uncertaintyMs; }
      else row.reason = result.reason;
    } else if (result.ok) row.wrong.push(`${name} (${look})`);
  }
  if (accepted) {
    const before = r.reads();
    const fine = await refineOffset(r.read, originals[copy.clip], accepted, { durationMs: info.durationMs, lanes: LANES, ...FINE, ...(only ? { trace: (c) => console.log("change", JSON.stringify(c), "offset in", [c.beforeMs - c.receivedHiMs, c.afterMs - c.receivedLoMs]) } : {}) });
    row.fine = fine ? { errorMs: Math.abs(fine.offsetMs - copy.trueOffset), uncertaintyMs: fine.uncertaintyMs, changes: fine.changes, reads: r.reads() - before, within: Math.abs(fine.offsetMs - copy.trueOffset) <= fine.uncertaintyMs } : null;
  }
  rows.push(row);
  console.log(JSON.stringify(row));
}

const acceptedRows = rows.filter((r) => r.accepted);
const fine = rows.filter((r) => r.fine);
const summary = {
  copies: rows.length,
  accepted: acceptedRows.length,
  byFirstLook: acceptedRows.filter((r) => r.look === "first").length,
  bySecondLook: acceptedRows.filter((r) => r.look === "second").length,
  wrongAccepts: rows.reduce((n, r) => n + r.wrong.length, 0),
  secondLookReads: rows.filter((r) => r.guided).map((r) => r.guided.reads),
  decidedByGuide: rows.filter((r) => r.guided?.byGuide).length,
  notRefined: acceptedRows.filter((r) => !r.fine).length,
  refined: fine.length,
  refinedBeyondUncertainty: fine.filter((r) => !r.fine.within).length,
  refinedUncertaintyMs: fine.map((r) => r.fine.uncertaintyMs).sort((a, b) => a - b),
  refinedWorstErrorMs: Math.max(0, ...fine.map((r) => r.fine.errorMs)),
  coarseWorstErrorMs: Math.max(0, ...acceptedRows.map((r) => r.coarseErrorMs)),
};
console.log(JSON.stringify(summary, null, 1));
if (!only && !process.env.LOOK && !process.env.FINE) writeFileSync(path("out/refine-results.json"), JSON.stringify({ rows, summary }, null, 1));
