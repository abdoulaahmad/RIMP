// Makes a throwaway key pair for the studio's browser tests, and the list of
// publishers the test registry starts with. Written to apps/studio/.e2e, which
// is not committed. Kept between runs so a registry left running still matches.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const dir = new URL("../.e2e/", import.meta.url);
const keyFile = new URL("private-key.jwk", dir);
if (!existsSync(keyFile)) {
  mkdirSync(dir, { recursive: true });
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  writeFileSync(keyFile, JSON.stringify(jwk, null, 2) + "\n", { mode: 0o600 });
  // The demo's test page pins a publisher called example.org with a key called demo-2026-11.
  writeFileSync(new URL("seed.json", dir), JSON.stringify([{ domain: "example.org", kid: "demo-2026-11", publicKey: jwk.x, token: "rimp_studio_test_token_only_000000000" }]));
}
