import { encodeBase64Url, parseTrustPolicy, signEnvelope, type TrustPolicy } from "../src/index.ts";

export interface TestKey {
  privateKey: CryptoKey;
  /** Base64url raw public key. */
  publicKey: string;
}

export async function makeKey(): Promise<TestKey> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey: encodeBase64Url(raw) };
}

export const policyJson = (keys: Record<string, { kid: string; key: TestKey }[]>, allowedDomains: string[] = []) => ({
  publishers: Object.fromEntries(
    Object.entries(keys).map(([domain, list]) => [
      domain,
      { keys: list.map(({ kid, key }) => ({ kid, publicKey: key.publicKey })), registries: [] },
    ]),
  ),
  allowedDomains,
});

export function policyFor(keys: Record<string, { kid: string; key: TestKey }[]>, allowedDomains: string[] = []): TrustPolicy {
  const result = parseTrustPolicy(policyJson(keys, allowedDomains));
  if (!result.ok) throw new Error(result.message);
  return result.policy;
}

export const manifest = (overrides: Record<string, unknown> = {}) => ({
  version: "0.2",
  mediaId: "urn:uuid:3f6c1c1e-0000-4000-8000-000000000000",
  revision: 1,
  publisher: "example.org",
  reference: { width: 1280, height: 720, durationMs: 24000 },
  expires: "2099-01-01T00:00:00Z",
  interactions: [
    { id: "docs", start: 2000, end: 8000, region: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 }, trigger: "paused", label: "Read the docs", action: { type: "open_url", url: "https://docs.example.org/start" } },
  ],
  ...overrides,
});

export { signEnvelope };
