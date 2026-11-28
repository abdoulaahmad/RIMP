// Test harness, served only by the development server. It lets a browser test
// sign envelopes with a throwaway key and attach the player with any policy.
import { attachRimp, type RimpStatus } from "@rimp/web";
import { encodeBase64Url, signEnvelope } from "@rimp/trust";

export interface Scenario {
  /** Private key that signs the envelope. */
  signer: JsonWebKey;
  /** Public key the page pins (base64url), or null for no trust policy at all. */
  pinned: string | null;
  revision?: number;
  publisher?: string;
  /** Change the payload after signing. */
  tamper?: boolean;
  interactions?: boolean;
}

async function run(s: Scenario): Promise<RimpStatus> {
  const publisher = s.publisher ?? "example.org";
  const manifest = {
    version: "0.2",
    mediaId: "urn:uuid:11111111-2222-4333-8444-555555555555",
    revision: s.revision ?? 1,
    publisher,
    reference: { width: 1280, height: 720, durationMs: 24000 },
    expires: "2099-01-01T00:00:00Z",
    interactions:
      s.interactions === false
        ? []
        : [{ id: "a", start: 0, end: 24000, region: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 }, trigger: "paused", label: "Test action", action: { type: "seek", to: 0 } }],
  };
  const key = await crypto.subtle.importKey("jwk", s.signer, { name: "Ed25519" }, false, ["sign"]);
  let envelope = await signEnvelope({ manifest }, key, "k1");
  if (s.tamper) {
    const [header, , signature] = envelope.split(".");
    const changed = encodeBase64Url(new TextEncoder().encode(JSON.stringify({ manifest: { ...manifest, revision: 99 } })));
    envelope = `${header}.${changed}.${signature}`;
  }
  const trustPolicy =
    s.pinned === null ? undefined : { publishers: { "example.org": { keys: [{ kid: "k1", publicKey: s.pinned }], registries: [] } } };
  const video = document.querySelector<HTMLVideoElement>("#v")!;
  return attachRimp(video, { ...(trustPolicy ? { trustPolicy } : {}), envelope }).ready;
}

(window as unknown as { run: typeof run }).run = run;
document.body.dataset.ready = "true";
