// Asks a registry what a video file is, the way the player will: describe a
// dozen frames and send only those descriptors.
//   node tools/resolve-file.mjs <video file> [registry address] [publisher ...]
import { createRegistryClient } from "../packages/recovery/src/client.ts";
import { fingerprintFile } from "./lib/fingerprint.mjs";

const [file, registry = process.env.RIMP_REGISTRY ?? "http://localhost:8787", ...publishers] = process.argv.slice(2);
if (!file) {
  console.error("usage: node tools/resolve-file.mjs <video file> [registry address] [publisher ...]");
  process.exit(2);
}
const { records } = await fingerprintFile(file);
const step = Math.max(1, Math.floor(records.length / 12));
const samples = records.filter((_, n) => n % step === Math.floor(step / 2)).slice(0, 12);
const started = performance.now();
const candidates = await createRegistryClient(registry).resolve(samples, publishers.length ? publishers : ["example.org"]);
const ms = Math.round(performance.now() - started);
console.log(`${samples.length} descriptors sent; registry answered in ${ms} ms with ${candidates.length} candidate(s)`);
for (const c of candidates) {
  const votes = new Map();
  for (const a of c.anchors) {
    const offset = Math.round((a.refT - a.t) / 500) * 500;
    votes.set(offset, (votes.get(offset) ?? new Set()).add(a.t));
  }
  const ranked = [...votes.entries()].map(([offset, set]) => [offset, set.size]).sort((a, b) => b[1] - a[1]).slice(0, 3);
  console.log(`  ${c.mediaId} by ${c.publisher}, revision ${c.latestRevision}, ${c.anchors.length} anchors; offsets with most samples: ${ranked.map(([o, n]) => `${o} ms (${n})`).join(", ")}`);
}
