// Registers the demo trailer's signed envelope and fingerprint with a registry.
//   RIMP_TOKEN=<publisher token> node tools/register-trailer.mjs [registry address]
// The address defaults to $RIMP_REGISTRY, then http://localhost:8787.
import { readFileSync } from "node:fs";

const registry = (process.argv[2] ?? process.env.RIMP_REGISTRY ?? "http://localhost:8787").replace(/\/+$/, "");
const token = process.env.RIMP_TOKEN;
if (!token) {
  console.error("Set RIMP_TOKEN to the publisher's registration token.");
  process.exit(2);
}
const file = (name) => readFileSync(new URL(`../apps/demo/public/${name}`, import.meta.url));
const response = await fetch(`${registry}/v1/media`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify({ envelope: file("trailer.rimp.jws").toString("utf8").trim(), fingerprint: file("trailer.rfp").toString("base64url") }),
});
console.log(response.status, await response.text());
process.exitCode = response.ok ? 0 : 1;
