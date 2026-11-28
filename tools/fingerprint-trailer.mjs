// Fingerprints the demo trailer and writes the block next to it.
// Run: node tools/fingerprint-trailer.mjs   (then node tools/sign-trailer.mjs)
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { coverage, serializeFingerprint } from "../packages/fingerprint/src/block.ts";
import { fingerprintFile } from "./lib/fingerprint.mjs";

const trailer = fileURLToPath(new URL("../apps/demo/public/trailer.mp4", import.meta.url));
const { info, box, all, records } = await fingerprintFile(trailer);
const block = serializeFingerprint(records);
writeFileSync(new URL("../apps/demo/public/trailer.rfp", import.meta.url), block);
console.log(`${records.length} records (${all.length - records.length} discarded for low quality), ${block.length} bytes`);
console.log("box", box, "coverage", coverage(records, info.durationMs, 500));
console.log("quality", Math.min(...all.map((r) => r.quality)), "to", Math.max(...all.map((r) => r.quality)));
