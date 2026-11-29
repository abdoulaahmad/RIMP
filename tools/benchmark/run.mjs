// Runs the benchmark on one part of the corpus and writes the results (S8-4, S8-5).
//   node tools/benchmark/run.mjs                      the tuning part, present values
//   node tools/benchmark/run.mjs --set matchBits=28   with a value changed
//   node tools/benchmark/run.mjs --part held-out --unseal --note "final report"
import { writeFileSync } from "node:fs";
import { DEFAULTS, loadPart, path, recordingsOf, run } from "./lib.mjs";

const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const partName = value("--part") ?? "tuning";
const thresholds = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] !== "--set") continue;
  const [key, v] = args[i + 1].split("=");
  if (!(key in DEFAULTS)) throw new Error(`no such value: ${key}. Known: ${Object.keys(DEFAULTS).join(", ")}`);
  thresholds[key] = Number(v);
}

const recordings = recordingsOf(partName, { unseal: args.includes("--unseal"), note: value("--note") ?? "" });
const part = await loadPart(recordings, (line) => console.error(line));
const result = await run(part, thresholds);
console.log(JSON.stringify(result.summary, null, 1));
const out = path(`out/benchmark-${partName}${Object.keys(thresholds).length ? "-trial" : ""}.json`);
writeFileSync(out, JSON.stringify({ part: partName, ...result }, null, 1));
console.error(`written to ${out}`);
