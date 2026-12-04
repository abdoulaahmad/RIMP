import { describe, expect, it } from "vitest";
import { serializeFingerprint, summarizeFingerprint, type Descriptor } from "@rimp/fingerprint";
import { encodeBase64Url, signEnvelope } from "@rimp/trust";
import type { Manifest } from "@rimp/spec";
import { createRegistryClient, discoverCandidates, formatKeyFingerprint, type PublisherKeyRecord, type RegistryClient } from "../src/index.ts";

async function makeKeyPair() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey: encodeBase64Url(raw) };
}

function makeHash(seed: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(32);
  let x = (seed * 2654435761) >>> 0;
  for (let i = 0; i < 32; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    bytes[i] = (x >>> 24) & 0xff;
  }
  return bytes;
}

function makeReference(count = 24, seedOffset = 1): Descriptor[] {
  return Array.from({ length: count }, (_, i) => ({
    timeMs: i * 500,
    quality: 90,
    hash: makeHash(i + seedOffset),
  }));
}

function makeManifest(publisher: string, mediaId: string, expires = "2099-01-01T00:00:00Z"): Manifest {
  return {
    version: "0.2",
    mediaId,
    revision: 1,
    publisher,
    reference: { width: 1280, height: 720, durationMs: 12000 },
    expires,
    interactions: [
      {
        id: "open",
        start: 1000,
        end: 6000,
        region: { x: 0.2, y: 0.5, w: 0.3, h: 0.15 },
        trigger: "paused",
        label: "Open docs",
        action: { type: "open_url", url: `https://${publisher}/docs` },
      },
    ],
  };
}

const MEDIA_ID = "urn:uuid:11111111-2222-4333-8444-555555555555";

describe("formatKeyFingerprint", () => {
  it("formats a 32-byte key into 8 colon-separated hex groups", async () => {
    const { publicKey } = await makeKeyPair();
    const fp = await formatKeyFingerprint(publicKey);
    expect(fp).toMatch(/^([0-9A-F]{4}:){7}[0-9A-F]{4}$/);
  });

  it("rejects non-32-byte keys", async () => {
    await expect(formatKeyFingerprint("AAAA")).rejects.toThrow(/32-byte/);
  });
});

describe("RegistryClient publisherKeys & optional resolve filter", () => {
  it("parses valid publisher keys and ignores malformed entries", async () => {
    const { publicKey } = await makeKeyPair();
    const mockFetch: typeof fetch = async (input) => {
      expect(String(input)).toBe("https://reg.example.test/v1/publishers/example.org/keys");
      return new Response(
        JSON.stringify({
          keys: [
            { kid: "k1", publicKey, validFrom: "2026-01-01T00:00:00Z", validUntil: null, revokedAt: null },
            { kid: "bad-len", publicKey: "AAAA", validFrom: null, validUntil: null, revokedAt: null },
            { kid: "revoked-k", publicKey, validFrom: null, validUntil: null, revokedAt: "2026-02-01T00:00:00Z" },
          ],
        }),
        { status: 200 },
      );
    };
    const client = createRegistryClient("https://reg.example.test", { fetch: mockFetch });
    const keys = await client.publisherKeys("example.org");
    expect(keys).toHaveLength(2);
    expect(keys![0]!.kid).toBe("k1");
    expect(keys![1]!.revokedAt).toBe("2026-02-01T00:00:00Z");
  });

  it("omits publishers in POST /v1/resolve when none are supplied and enforces them when supplied", async () => {
    const seenBodies: Record<string, unknown>[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      seenBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          candidates: [
            { mediaId: MEDIA_ID, publisher: "creator.example", latestRevision: 1, anchors: [{ t: 500, refT: 500, distance: 0 }] },
            { mediaId: MEDIA_ID, publisher: "other.example", latestRevision: 1, anchors: [{ t: 500, refT: 500, distance: 0 }] },
          ],
        }),
        { status: 200 },
      );
    };
    const client = createRegistryClient("https://reg.example.test", { fetch: mockFetch });
    const sample = [{ timeMs: 500, hash: makeHash(1) }];

    const unfiltered = await client.resolve(sample);
    expect(seenBodies[0]).not.toHaveProperty("publishers");
    expect(unfiltered.map((c) => c.publisher)).toEqual(["creator.example", "other.example"]);

    const filtered = await client.resolve(sample, ["creator.example"]);
    expect(seenBodies[1]!.publishers).toEqual(["creator.example"]);
    expect(filtered.map((c) => c.publisher)).toEqual(["creator.example"]);
  });
});

describe("discoverCandidates", () => {
  async function setupFixture(opts: { revokeKey?: boolean; tamperEnvelope?: boolean; wrongVideo?: boolean } = {}) {
    const key = await makeKeyPair();
    const ref = makeReference(24, 10);
    const block = serializeFingerprint(ref);
    const summary = await summarizeFingerprint(block);
    const manifest = makeManifest("creator.example", MEDIA_ID);
    let envelope = await signEnvelope({ manifest, fingerprint: summary }, key.privateKey, "main-2026");
    if (opts.tamperEnvelope) {
      envelope = envelope.slice(0, -4) + "AAAA";
    }
    const keys: PublisherKeyRecord[] = [
      { kid: "main-2026", publicKey: key.publicKey, validFrom: "2026-01-01T00:00:00Z", validUntil: null, revokedAt: opts.revokeKey ? "2026-06-01T00:00:00Z" : null },
    ];
    const client: RegistryClient = {
      baseUrl: "https://reg.example.test",
      resolve: async () => [{ mediaId: MEDIA_ID, publisher: "creator.example", latestRevision: 1, anchors: [{ t: 0, refT: 1500, distance: 0 }] }],
      manifestState: async () => ({ latestRevision: 1, revokedRevisions: [] }),
      envelope: async () => ({ envelope, revoked: false }),
      fingerprint: async () => block,
      publisherKeys: async () => keys,
    };
    // Trimmed copy starting 1500 ms into the original (12 frames matching ref[3..14]).
    const copySource = opts.wrongVideo ? makeReference(24, 999) : ref;
    const samples = copySource.slice(3, 15).map((d, i) => ({ timeMs: i * 500, hash: d.hash }));
    return { client, samples, key };
  }

  it("discovers a self-consistent, frame-aligned unpinned candidate", async () => {
    const { client, samples, key } = await setupFixture();
    const results = await discoverCandidates(samples, "https://reg.example.test", { clientFor: () => client });
    expect(results).toHaveLength(1);
    const hit = results[0]!;
    expect(hit.publisher).toBe("creator.example");
    expect(hit.kid).toBe("main-2026");
    expect(hit.publicKey).toBe(key.publicKey);
    expect(Math.abs(hit.offsetMs - 1500)).toBeLessThanOrEqual(hit.uncertaintyMs);
    expect(hit.support).toBe(12);
    expect(hit.keyFingerprint).toMatch(/^([0-9A-F]{4}:){7}[0-9A-F]{4}$/);
  });

  it("skips publishers already pinned by the viewer", async () => {
    const { client, samples } = await setupFixture();
    const results = await discoverCandidates(samples, "https://reg.example.test", {
      clientFor: () => client,
      excludePublishers: new Set(["creator.example"]),
    });
    expect(results).toEqual([]);
  });

  it("refuses revoked keys, tampered signatures, and non-matching frames", async () => {
    for (const bad of [{ revokeKey: true }, { tamperEnvelope: true }, { wrongVideo: true }]) {
      const { client, samples } = await setupFixture(bad);
      const results = await discoverCandidates(samples, "https://reg.example.test", { clientFor: () => client });
      expect(results).toEqual([]);
    }
  });
});
