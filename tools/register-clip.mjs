// Fingerprints a video file, signs a one-interaction manifest for it with the
// demo key, and registers both. For trying recovery on a real recording.
//   RIMP_TOKEN=<token> node tools/register-clip.mjs <video file> [registry address]
// Prints { mediaId, durationMs, records } as JSON.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { serializeFingerprint, summarizeFingerprint } from "../packages/fingerprint/src/block.ts";
import { signEnvelope } from "../packages/trust/src/envelope.ts";
import { fingerprintFile } from "./lib/fingerprint.mjs";

const [file, registry = process.env.RIMP_REGISTRY ?? "http://localhost:8787"] = process.argv.slice(2);
const token = process.env.RIMP_TOKEN;
if (!file || !token) {
  console.error("usage: RIMP_TOKEN=<token> node tools/register-clip.mjs <video file> [registry address]");
  process.exit(2);
}
const jwk = JSON.parse(readFileSync(new URL("../keys/demo-private.jwk", import.meta.url), "utf8"));
const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);

const { info, records } = await fingerprintFile(file);
const block = serializeFingerprint(records);
// A stable media ID for a given file name, so registering twice is a repeat, not a second video.
const h = createHash("sha256").update(file).digest("hex");
const mediaId = `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
const manifest = {
  version: "0.2",
  mediaId,
  revision: 1,
  publisher: "example.org",
  reference: { width: info.width, height: info.height, durationMs: info.durationMs },
  expires: "2027-11-28T00:00:00Z",
  interactions: [
    { id: "whole-video", start: 0, end: info.durationMs, region: { x: 0.1, y: 0.4, w: 0.8, h: 0.2 }, trigger: "paused", label: "Recovered", action: { type: "show_info", title: "Recovered", body: "This recording was recognised." } },
  ],
};
const envelope = await signEnvelope({ manifest, fingerprint: await summarizeFingerprint(block) }, key, "demo-2026-11");
const response = await fetch(`${registry.replace(/\/+$/, "")}/v1/media`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify({ envelope, fingerprint: Buffer.from(block).toString("base64url") }),
});
if (!response.ok && response.status !== 409) {
  console.error(response.status, await response.text());
  process.exit(1);
}
console.log(JSON.stringify({ mediaId, durationMs: info.durationMs, records: records.length, status: response.status }));
