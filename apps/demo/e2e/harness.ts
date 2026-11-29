// Test harness, served only by the development server. It lets a browser test
// sign envelopes with a throwaway key and attach the player with any policy.
import { attachRimp, type RimpStatus } from "@rimp/web";
import { encodeBase64Url, signEnvelope } from "@rimp/trust";
import { fingerprintVideo, openFrameGrabber, sampleVideo, toHex } from "@rimp/fingerprint";
import { createRegistryClient } from "@rimp/recovery";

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

/** Fingerprint a whole video in this browser, as a publishing tool would. */
async function fingerprint(src: string, sceneChangeBits?: number) {
  const grabber = await openFrameGrabber(src);
  try {
    const r = await fingerprintVideo(grabber, sceneChangeBits === undefined ? {} : { sceneChangeBits });
    return {
      width: grabber.width,
      height: grabber.height,
      durationMs: grabber.durationMs,
      blockHex: toHex(r.block),
      coverage: r.coverage,
      discarded: r.discarded,
      box: r.box,
      sceneChanges: r.sceneChanges,
      timing: r.timing,
    };
  } finally {
    grabber.close();
  }
}

/** Describe a few frames, as the player will for recovery. */
async function sample(src: string, count: number) {
  const grabber = await openFrameGrabber(src);
  try {
    const r = await sampleVideo(grabber, count);
    return { descriptors: r.descriptors.map((d) => ({ timeMs: d.timeMs, quality: d.quality, hashHex: toHex(d.hash) })), box: r.box, timing: r.timing };
  } finally {
    grabber.close();
  }
}

/** Sample a video and ask a registry what it is, as the player will for recovery. Only descriptors leave the page. */
async function resolve(src: string, registry: string, publishers: string[]) {
  const grabber = await openFrameGrabber(src);
  try {
    const sampled = await sampleVideo(grabber, 12);
    const started = performance.now();
    const candidates = await createRegistryClient(registry).resolve(sampled.descriptors, publishers);
    return { samples: sampled.descriptors.length, candidates, sampleMs: sampled.timing.totalMs, resolveMs: performance.now() - started };
  } finally {
    grabber.close();
  }
}

/** Attach the player to a video with no manifest, with recovery on, trusting the demo publisher and one registry. */
async function recoverInto(src: string, registry: string, publicKey: string, consent?: "accept" | "decline", method?: "scan" | "seek", decoders?: number) {
  const video = document.querySelector<HTMLVideoElement>("#v")!;
  await new Promise<void>((done) => {
    video.addEventListener("loadedmetadata", () => done(), { once: true });
    video.src = src;
  });
  const asked: string[] = [];
  const trustPolicy = { publishers: { "example.org": { keys: [{ kid: "demo-2026-11", publicKey }], registries: [registry] } } };
  const player = attachRimp(video, {
    trustPolicy,
    recover: { ...(consent ? { consent: async (r: string) => (asked.push(r), consent === "accept") } : {}), ...(method ? { method } : {}), ...(decoders ? { decoders } : {}) },
  });
  const status = await player.ready;
  // The status once the offset has been narrowed, which happens after hotspots are in place.
  const refined = await player.refined;
  return { status, asked, refined };
}

Object.assign(window, { run, fingerprint, sample, resolve, recoverInto });
document.body.dataset.ready = "true";
