// Signs the demo trailer's manifest and writes the envelope and the demo's trust policy.
// Run: node tools/sign-trailer.mjs
//
// The private key is created on first run in keys/, which Git ignores. If it
// is lost, running this again makes a new key and rewrites both outputs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const KID = "demo-2026-11";
const root = new URL("../", import.meta.url);
const keyFile = new URL("keys/demo-private.jwk", root);
const manifestFile = new URL("apps/demo/public/trailer.rimp.json", root);
const envelopeFile = new URL("apps/demo/public/trailer.rimp.jws", root);
const policyFile = new URL("apps/demo/src/trust-policy.json", root);
const fingerprintFile = new URL("apps/demo/public/trailer.rfp", root);

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

let jwk;
if (existsSync(keyFile)) {
  jwk = JSON.parse(readFileSync(keyFile, "utf8"));
} else {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  mkdirSync(new URL("keys/", root), { recursive: true });
  writeFileSync(keyFile, JSON.stringify(jwk, null, 2) + "\n", { mode: 0o600 });
  console.log("created a new private key at keys/demo-private.jwk (not committed)");
}
const privateKey = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);

const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
const header = b64url(JSON.stringify({ alg: "EdDSA", kid: KID, typ: "rimp+jws" }));
// Bind the manifest to the trailer's fingerprint when there is one (tools/fingerprint-trailer.mjs).
let fingerprint;
if (existsSync(fingerprintFile)) {
  const block = readFileSync(fingerprintFile);
  fingerprint = {
    algorithm: "pdq-256",
    count: block.readUInt32LE(8),
    sha256: b64url(await crypto.subtle.digest("SHA-256", block)),
  };
}
const payload = b64url(JSON.stringify(fingerprint ? { manifest, fingerprint } : { manifest }));
const signature = await crypto.subtle.sign({ name: "Ed25519" }, privateKey, Buffer.from(`${header}.${payload}`));
writeFileSync(envelopeFile, `${header}.${payload}.${b64url(signature)}\n`);

const policy = {
  publishers: { [manifest.publisher]: { keys: [{ kid: KID, publicKey: jwk.x }], registries: [] } },
  allowedDomains: [],
  cacheLifetimeHours: 24,
};
writeFileSync(policyFile, JSON.stringify(policy, null, 2) + "\n");
console.log(`signed revision ${manifest.revision} for ${manifest.publisher} with key ${KID}${fingerprint ? `, bound to ${fingerprint.count} fingerprint records` : ""}`);
