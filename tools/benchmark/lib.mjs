// The benchmark: what the recovery method decides for every copy in the corpus,
// against its own reference and against every other. Runs outside a browser,
// on the same code the browser runs for everything after decoding.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";
import { BarDetector, describeFrame, lumaFrame } from "../../packages/fingerprint/src/frame.ts";
import { hammingDistance } from "../../packages/fingerprint/src/pdq.ts";
import { DEFAULT_ALIGN, estimateOffset, rankOffsets } from "../../packages/recovery/src/align.ts";
import { lookAtRest, refineOffset } from "../../packages/recovery/src/refine.ts";
import { fingerprintFile } from "../lib/fingerprint.mjs";
import { ffmpegPath, probe } from "../lib/video.mjs";
import { VARIANTS } from "./variants.mjs";

const spike = new URL("../../spike/", import.meta.url);
export const path = (p) => fileURLToPath(new URL(p.split("/").map(encodeURIComponent).join("/"), spike));
const corpusFile = fileURLToPath(new URL("../../benchmark/corpus.json", import.meta.url));
const sealLog = fileURLToPath(new URL("../../benchmark/held-out-runs.log", import.meta.url));
const VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i;

/** Every value the method's decisions rest on. The defaults are what the players use. */
export const DEFAULTS = {
  matchBits: DEFAULT_ALIGN.matchBits,
  minQuality: 50,
  minSupport: DEFAULT_ALIGN.minSupport,
  minShare: DEFAULT_ALIGN.minShare,
  floorMs: DEFAULT_ALIGN.floorMs,
  restBits: 8,
  changeBits: 48,
  slackMs: 100,
};

// ---------------------------------------------------------------- the corpus

export function readCorpus() {
  return existsSync(corpusFile) ? JSON.parse(readFileSync(corpusFile, "utf8")) : { rule: "", recordings: [] };
}
export function writeCorpus(corpus) {
  writeFileSync(corpusFile, JSON.stringify(corpus, null, 2) + "\n");
}
export const originalFiles = () => (existsSync(path("clips/originals")) ? readdirSync(path("clips/originals")).filter((f) => VIDEO.test(f)).sort() : []);

/** Recordings of one application are named <application>__<what>, and are each other's hard negatives. */
export const groupOf = (id) => (id.includes("__") ? id.split("__")[0].toLowerCase() : id.toLowerCase());

/**
 * The recordings of one part. The held-out part is sealed: it is read only
 * when asked for by name with `unseal`, and every such run is written down.
 */
export function recordingsOf(part, { unseal = false, note = "" } = {}) {
  const corpus = readCorpus();
  if (part === "held-out") {
    if (!unseal) throw new Error("The held-out part is sealed. It is for the final report only; pass --unseal to run on it, and the run will be logged.");
    appendFileSync(sealLog, `${new Date().toISOString()} held-out part read${note ? `: ${note}` : ""}\n`);
  } else if (part !== "tuning") throw new Error(`no such part: ${part}`);
  return corpus.recordings.filter((r) => r.part === part);
}

// ------------------------------------------------------------ reading frames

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

const hex = (d) => ({ ...d, hash: Buffer.from(d.hash).toString("hex") });
const unhex = (d) => ({ ...d, hash: new Uint8Array(Buffer.from(d.hash, "hex")) });
function cached(dir, key, make) {
  const file = path(`out/${dir}/${createHash("sha1").update(key).digest("hex")}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  return make().then((value) => {
    mkdirSync(path(`out/${dir}`), { recursive: true });
    writeFileSync(file, JSON.stringify(value));
    return value;
  });
}

/**
 * Every frame of a copy, described once and kept, so thresholds can be tried
 * without decoding again. Black bars are found from the twelve frames a player
 * would look at first.
 */
export async function framesOf(file) {
  const info = probe(file);
  const sampleTimes = Array.from({ length: 12 }, (_, i) => Math.floor(((i + 0.5) * info.durationMs) / 12));
  const all = await cached("copy-cache", file, async () => {
    const pass = async (box, keep) => {
      const out = [];
      const kept = [];
      let previous = null;
      const pending = [...sampleTimes];
      for await (const f of everyFrame(file, info)) {
        const frame = lumaFrame(f.rgb, info.width, info.height, 3);
        if (keep) {
          while (pending.length && previous && f.timeMs > pending[0]) {
            pending.shift();
            kept.push(previous);
          }
          previous = frame;
        }
        out.push({ timeMs: f.timeMs, ...describeFrame(frame, box) });
      }
      if (keep && previous) for (let i = 0; i < pending.length; i++) kept.push(previous);
      return { out, kept };
    };
    let { out, kept } = await pass(null, true);
    const detector = new BarDetector();
    for (const f of kept) detector.add(f);
    const box = detector.box();
    if (box && (box.left > 0 || box.top > 0 || box.right < info.width || box.bottom < info.height)) ({ out } = await pass(box, false));
    return out.map(hex);
  });
  return { info, sampleTimes, frames: all.map(unhex) };
}

/** A copy as a player reads it: the frame shown at a time is the last one at or before it. */
export function readerOf(frames) {
  let reads = 0;
  const at = (t) => {
    if (frames.length === 0) return null;
    let lo = 0;
    let hi = frames.length - 1;
    if (t < frames[0].timeMs) return frames[0];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (frames[mid].timeMs <= t) lo = mid;
      else hi = mid - 1;
    }
    return frames[lo];
  };
  return { at, read: async (t) => (reads++, at(t)), reads: () => reads };
}

/** A reference fingerprint: every grid record with its quality, so the quality floor can be tried. */
export async function referenceOf(id, file) {
  const all = await cached("reference-cache", `v2:${file}`, async () => (await fingerprintFile(path(`clips/originals/${file}`))).all.map(hex));
  return all.map(unhex);
}

/** When each original's frames are shown, for finding where a trimmed copy truly starts. */
async function frameTimes(file) {
  return cached("frame-times", file, async () => {
    const out = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "info", "-nostats", "-i", path(`clips/originals/${file}`), "-vf", "showinfo", "-an", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 28 });
    return [...out.stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Math.round(Number(m[1]) * 1000));
  });
}

/**
 * Every copy of a recording: its variants and its platform copies. A trimmed
 * copy starts at the first frame at or after the trim point; these recordings
 * have gaps between frames of up to a second, so that frame's time is the
 * true offset, not the trim point.
 */
export async function copiesOf(recording) {
  const copies = [];
  const times = await frameTimes(recording.file);
  for (const [name, v] of Object.entries(VARIANTS)) {
    const file = path(`out/variants/${recording.id}@${name}.mp4`);
    if (!existsSync(file)) continue;
    const trueOffset = v.trimMs ? (times.find((t) => t >= v.trimMs) ?? v.trimMs) : 0;
    copies.push({ recording: recording.id, kind: name, file, trueOffset });
  }
  for (const [platform, name] of Object.entries(recording.platformCopies ?? {})) {
    const file = path(`clips/platform/${platform}/${name}`);
    if (existsSync(file)) copies.push({ recording: recording.id, kind: `platform:${platform}`, file, trueOffset: 0 });
  }
  return copies;
}

// ------------------------------------------------------- one copy, one answer

/** The unguided second look, as the player's sampleAtRest takes it. */
async function blindRest(read, durationMs, t, enough, places = 24, want = 12) {
  const samples = [];
  const order = Array.from({ length: places }, (_, i) => i).sort((a, b) => ((a * 7) % places) - ((b * 7) % places));
  for (const i of order) {
    if (samples.length >= want || enough([...samples].sort((a, b) => a.timeMs - b.timeMs))) break;
    const base = Math.floor(((i + 0.5) * durationMs) / places);
    for (const shift of [0, 400]) {
      const at = base + shift;
      if (at + 250 > durationMs - 50) continue;
      const first = await read(at);
      const later = await read(at + 250);
      if (first && later && first.quality >= t.minQuality && hammingDistance(first.hash, later.hash) <= t.restBits) {
        samples.push({ hash: first.hash, quality: first.quality, timeMs: at + 125 });
        break;
      }
    }
  }
  return samples.sort((a, b) => a.timeMs - b.timeMs);
}

/**
 * What a player would decide about one copy against one reference: accept or
 * refuse, on which look, at what offset, and how many frames it read.
 */
export async function decide(copy, referenceAll, t) {
  const reference = referenceAll.filter((r) => r.quality >= t.minQuality);
  const align = { matchBits: t.matchBits, minSupport: t.minSupport, minShare: t.minShare, floorMs: t.floorMs };
  const reader = readerOf(copy.frames);
  const durationMs = copy.info.durationMs;
  const first = copy.sampleTimes.map((time) => ({ ...reader.at(time), timeMs: time })).filter((d) => d.hash && d.quality >= t.minQuality);
  let result = estimateOffset(first, reference, align);
  let look = "first";
  let guided = false;
  if (!result.ok && result.reason !== "no_match") {
    const decided = (s) => estimateOffset(s, reference, align).ok;
    const offsets = rankOffsets(first, reference, 2, 1000, align).map((o) => o.offsetMs);
    const byGuide = await lookAtRest(reader.read, reference, offsets, { durationMs, lanes: 3, enough: decided, restBits: t.restBits, minQuality: t.minQuality });
    let samples = byGuide.samples;
    guided = decided(samples);
    if (!guided) {
      const found = samples;
      const merged = (more) => [...found, ...more.filter((d) => found.every((f) => Math.abs(f.timeMs - d.timeMs) >= 200))].sort((a, b) => a.timeMs - b.timeMs);
      samples = merged(await blindRest(reader.read, durationMs, t, (more) => decided(merged(more))));
    }
    const retry = estimateOffset(samples, reference, align);
    if (retry.ok) {
      result = retry;
      look = "second";
    }
  }
  const out = { accepted: result.ok, look: result.ok ? look : "", guided: result.ok && look === "second" && guided, reason: result.ok ? "" : result.reason, readsToDecide: 12 + reader.reads() };
  if (result.ok) {
    out.offsetMs = result.offsetMs;
    out.uncertaintyMs = result.uncertaintyMs;
    const before = reader.reads();
    const fine = await refineOffset(reader.read, reference, result, { durationMs, lanes: 3, changeBits: t.changeBits, matchBits: t.matchBits, slackMs: t.slackMs });
    if (fine) out.fine = { offsetMs: fine.offsetMs, uncertaintyMs: fine.uncertaintyMs, changes: fine.changes, reads: reader.reads() - before };
  }
  return out;
}

// --------------------------------------------------------- a part, summarised

/** Loads a part once: references and every copy's frames. Slow the first time, quick after. */
export async function loadPart(recordings, log = () => {}) {
  const references = {};
  const copies = [];
  for (const r of recordings) {
    log(`reference ${r.id}`);
    references[r.id] = await referenceOf(r.id, r.file);
    for (const copy of await copiesOf(r)) {
      log(`  frames ${r.id}@${copy.kind}`);
      copies.push({ ...copy, ...(await framesOf(copy.file)) });
    }
  }
  // Where each trimmed copy truly starts, for the browser tests of real recordings.
  const startsFile = path("out/trim-starts.json");
  const starts = existsSync(startsFile) ? JSON.parse(readFileSync(startsFile, "utf8")) : {};
  for (const copy of copies) {
    const trimMs = VARIANTS[copy.kind]?.trimMs;
    if (trimMs) starts[`${copy.recording}@${trimMs}`] = copy.trueOffset;
  }
  writeFileSync(startsFile, JSON.stringify(starts));
  return { recordings, references, copies };
}

const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] : null);

/** Runs every copy against every reference of the part, and counts. */
export async function run(part, thresholds = {}) {
  const t = { ...DEFAULTS, ...thresholds };
  const rows = [];
  for (const copy of part.copies) {
    const own = await decide(copy, part.references[copy.recording], t);
    const row = { recording: copy.recording, kind: copy.kind, trueOffset: copy.trueOffset, ...own, wrong: [] };
    if (own.accepted) {
      row.errorMs = Math.abs(own.offsetMs - copy.trueOffset);
      if (own.fine) row.fine.errorMs = Math.abs(own.fine.offsetMs - copy.trueOffset);
    }
    for (const other of part.recordings) {
      if (other.id === copy.recording) continue;
      const cross = await decide(copy, part.references[other.id], t);
      if (cross.accepted) row.wrong.push({ as: other.id, sameGroup: groupOf(other.id) === groupOf(copy.recording), look: cross.look });
    }
    rows.push(row);
  }
  return { thresholds: t, rows, summary: summarise(part, rows) };
}

export function summarise(part, rows) {
  const accepted = rows.filter((r) => r.accepted);
  const fine = accepted.filter((r) => r.fine);
  const negatives = rows.length * (part.recordings.length - 1);
  const hard = rows.reduce((n, r) => n + part.recordings.filter((o) => o.id !== r.recording && groupOf(o.id) === groupOf(r.recording)).length, 0);
  const wrong = rows.flatMap((r) => r.wrong.map((w) => ({ copy: `${r.recording}@${r.kind}`, ...w })));
  const by = (key) => {
    const out = {};
    for (const r of rows) {
      const s = (out[r[key]] ??= { copies: 0, accepted: 0 });
      s.copies++;
      if (r.accepted) s.accepted++;
    }
    return out;
  };
  return {
    recordings: part.recordings.length,
    copies: rows.length,
    accepted: accepted.length,
    acceptedShare: rows.length ? accepted.length / rows.length : null,
    byFirstLook: accepted.filter((r) => r.look === "first").length,
    bySecondLook: accepted.filter((r) => r.look === "second").length,
    refused: rows.filter((r) => !r.accepted).map((r) => `${r.recording}@${r.kind}: ${r.reason}`),
    negativeTrials: negatives,
    wrongAccepts: wrong.length,
    hardNegativeTrials: hard,
    hardWrongAccepts: wrong.filter((w) => w.sameGroup).length,
    wrong,
    coarse: {
      worstErrorMs: Math.max(0, ...accepted.map((r) => r.errorMs)),
      medianErrorMs: median(accepted.map((r) => r.errorMs)),
      beyondUncertainty: accepted.filter((r) => r.errorMs > r.uncertaintyMs).length,
    },
    fine: {
      narrowed: fine.length,
      worstErrorMs: Math.max(0, ...fine.map((r) => r.fine.errorMs)),
      medianUncertaintyMs: median(fine.map((r) => r.fine.uncertaintyMs)),
      worstUncertaintyMs: Math.max(0, ...fine.map((r) => r.fine.uncertaintyMs)),
      beyondUncertainty: fine.filter((r) => r.fine.errorMs > r.fine.uncertaintyMs).length,
      smallestMarginMs: fine.length ? Math.min(...fine.map((r) => r.fine.uncertaintyMs - r.fine.errorMs)) : null,
      within250: accepted.filter((r) => r.fine && r.fine.uncertaintyMs <= 250).length,
    },
    readsToDecide: { median: median(rows.map((r) => r.readsToDecide)), worst: Math.max(0, ...rows.map((r) => r.readsToDecide)) },
    byRecording: by("recording"),
    byKind: by("kind"),
  };
}

/** How much of a recording is at rest: the share of neighbouring reference records that are nearly the same. */
export function motionOf(reference) {
  let still = 0;
  let pairs = 0;
  for (let i = 1; i < reference.length; i++) {
    pairs++;
    if (hammingDistance(reference[i - 1].hash, reference[i].hash) <= 8) still++;
  }
  const share = pairs ? still / pairs : 0;
  return { stillShare: Math.round(share * 100) / 100, motion: share >= 0.4 ? "still" : share <= 0.12 ? "scrolling" : "mixed" };
}
