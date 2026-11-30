// A fingerprint made by one decoder, recovered by another (S8-9, risk R5).
//   node tools/benchmark/cross-browser.mjs
//
// For a few recordings of the tuning part: each browser engine fingerprints
// the original and takes twelve frames of the WhatsApp copy. Then every
// reference (FFmpeg's and each engine's) is tried against every engine's
// frames. Needs the recordings, and Playwright's Firefox and WebKit.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "@playwright/test";
import { parseFingerprint } from "../../packages/fingerprint/src/block.ts";
import { hammingDistance } from "../../packages/fingerprint/src/pdq.ts";
import { estimateOffset } from "../../packages/recovery/src/align.ts";
import { path, recordingsOf, referenceOf } from "./lib.mjs";

const PORT = 5193;
const WANTED = (process.argv[2] ?? "pdfutil,random,youtube__viewing,YouTube__scroll,screen-20261128-170437-1795881824812").split(",");
const ENGINES = { chrome: () => chromium.launch({ channel: "chrome" }), firefox: () => firefox.launch(), webkit: () => webkit.launch() };
const bytes = (hex) => Uint8Array.from(hex.match(/../g).map((b) => parseInt(b, 16)));

const recordings = recordingsOf("tuning").filter((r) => WANTED.includes(r.id) && Object.keys(r.platformCopies).length > 0);
const demo = fileURLToPath(new URL("../../apps/demo/", import.meta.url));
const server = spawn("npx", ["vite", "--port", String(PORT), "--strictPort", "--bypass-lock"], { cwd: demo, stdio: "ignore" });
try {
  for (let i = 0; ; i++) {
    if (await fetch(`http://localhost:${PORT}/e2e/harness.html`).then((r) => r.ok, () => false)) break;
    if (i > 60) throw new Error("the demo's development server did not start");
    await sleep(500);
  }

  const references = {}; // recording -> maker -> records
  const samples = {}; // recording -> engine -> frames
  for (const r of recordings) {
    references[r.id] = { ffmpeg: (await referenceOf(r.id, r.file)).filter((d) => d.quality >= 50) };
    samples[r.id] = {};
  }
  for (const [engine, launch] of Object.entries(ENGINES)) {
    const browser = await launch();
    try {
      for (const r of recordings) {
        const page = await browser.newPage();
        await page.goto(`http://localhost:${PORT}/e2e/harness.html`);
        await page.locator("body[data-ready]").waitFor();
        const original = `/@fs${encodeURI(path(`clips/originals/${r.file}`))}`;
        const [platform, name] = Object.entries(r.platformCopies)[0];
        const copy = `/@fs${encodeURI(path(`clips/platform/${platform}/${name}`))}`;
        // 257 bits can never be exceeded, so no samples are added at scene changes: the grid alone, as FFmpeg's reference has.
        const made = await page.evaluate((src) => globalThis.fingerprint(src, 257), original);
        references[r.id][engine] = parseFingerprint(bytes(made.blockHex));
        const taken = await page.evaluate((src) => globalThis.sample(src, 12), copy);
        samples[r.id][engine] = taken.descriptors.map((d) => ({ timeMs: d.timeMs, hash: bytes(d.hashHex) }));
        console.error(`${engine} ${r.id}: reference ${references[r.id][engine].length} records in ${Math.round(made.timing.totalMs / 100) / 10} s, ${taken.descriptors.length} frames of the copy`);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }

  const rows = [];
  for (const r of recordings) {
    const makers = Object.keys(references[r.id]);
    // How far apart two decoders' references are, record by record at the same times.
    const apart = {};
    for (const a of makers) {
      for (const b of makers) {
        if (a >= b) continue;
        const other = new Map(references[r.id][b].map((d) => [d.timeMs, d.hash]));
        const d = references[r.id][a].filter((x) => other.has(x.timeMs)).map((x) => hammingDistance(x.hash, other.get(x.timeMs)));
        apart[`${a} vs ${b}`] = { meanBits: Math.round((d.reduce((s, x) => s + x, 0) / d.length) * 10) / 10, worstBits: Math.max(...d), over31: d.filter((x) => x > 31).length, compared: d.length };
      }
    }
    for (const maker of makers) {
      for (const engine of Object.keys(samples[r.id])) {
        const result = estimateOffset(samples[r.id][engine], references[r.id][maker]);
        rows.push({ recording: r.id, reference: maker, player: engine, accepted: result.ok, support: result.support, frames: samples[r.id][engine].length, offsetMs: result.ok ? result.offsetMs : null, reason: result.ok ? "" : result.reason });
      }
    }
    console.log(JSON.stringify({ recording: r.id, apart }));
  }
  for (const row of rows) console.log(JSON.stringify(row));
  const cross = rows.filter((x) => x.reference !== x.player);
  const summary = { recordings: recordings.length, trials: rows.length, accepted: rows.filter((x) => x.accepted).length, crossTrials: cross.length, crossAccepted: cross.filter((x) => x.accepted).length, sameTrials: rows.length - cross.length, sameAccepted: rows.filter((x) => x.reference === x.player && x.accepted).length };
  console.log(JSON.stringify(summary));
  writeFileSync(path("out/benchmark-cross-browser.json"), JSON.stringify({ rows, summary }, null, 1));
} finally {
  server.kill();
}
