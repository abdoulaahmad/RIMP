// Tries a range of values for each threshold, one at a time, on the tuning
// part only, and prints what each costs or gains (S8-6).
//   node tools/benchmark/sweep.mjs [name ...]
import { writeFileSync } from "node:fs";
import { DEFAULTS, loadPart, path, recordingsOf, run } from "./lib.mjs";

const RANGES = {
  matchBits: [22, 25, 28, 31, 34, 37, 40, 44],
  minQuality: [30, 40, 50, 60, 70],
  minSupport: [4, 5, 6, 7, 8],
  minShare: [0.4, 0.5, 0.6, 0.7, 0.8],
  restBits: [4, 6, 8, 12, 16],
  changeBits: [40, 48, 56, 64, 80, 96],
  slackMs: [25, 50, 75, 100, 125, 150],
  floorMs: [150, 200, 250, 300, 400, 500],
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(RANGES);
// The tuning part, always. This tool has no way to read the held-out part.
const part = await loadPart(recordingsOf("tuning"), (line) => console.error(line));
const table = [];
for (const name of names) {
  for (const v of RANGES[name]) {
    const s = (await run(part, { [name]: v })).summary;
    const row = {
      name,
      value: v,
      present: v === DEFAULTS[name],
      accepted: s.accepted,
      copies: s.copies,
      wrong: s.wrongAccepts,
      hardWrong: s.hardWrongAccepts,
      coarseBeyond: s.coarse.beyondUncertainty,
      coarseWorstMs: s.coarse.worstErrorMs,
      narrowed: s.fine.narrowed,
      fineBeyond: s.fine.beyondUncertainty,
      fineMarginMs: s.fine.smallestMarginMs,
      fineMedianMs: s.fine.medianUncertaintyMs,
      within250: s.fine.within250,
      medianReads: s.readsToDecide.median,
      worstReads: s.readsToDecide.worst,
    };
    table.push(row);
    console.log(JSON.stringify(row));
  }
}
writeFileSync(path("out/benchmark-sweep.json"), JSON.stringify(table, null, 1));
