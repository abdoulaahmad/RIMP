import { describe, expect, it } from "vitest";
import { encodeBase64Url, signEnvelope } from "@rimp/trust";
import type { Manifest } from "@rimp/spec";
import { TrustStore, normalizeRegistryUrl, peekUnverifiedEnvelope, type StorageLike } from "../src/trust-store.ts";

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

const VALID_PUBKEY = "O1JyNAgmKmb7xixR0CPQlDIMNrLxHHL420p-w48aM1M";

describe("TrustStore", () => {
  it("normalizes https and local http registries while rejecting plain remote http", () => {
    expect(normalizeRegistryUrl("https://rimp-registry.vercel.app/")).toBe("https://rimp-registry.vercel.app");
    expect(normalizeRegistryUrl("http://localhost:8787/")).toBe("http://localhost:8787");
    expect(normalizeRegistryUrl("http://example.org")).toBeNull();
    expect(normalizeRegistryUrl("not a url")).toBeNull();
  });

  it("persists 'always' trust across reloads while keeping 'session' trust in memory only", () => {
    const storage = memoryStorage();
    const store1 = new TrustStore(storage, "https://rimp-registry.vercel.app");

    expect(store1.trustPublisherKey("example.org", "k1", VALID_PUBKEY, "https://rimp-registry.vercel.app", "always")).toEqual({ ok: true });
    expect(store1.trustPublisherKey("temp.example", "k2", VALID_PUBKEY, "https://rimp-registry.vercel.app", "session")).toEqual({ ok: true });
    expect(store1.listPublishers().map((p) => [p.domain, p.scope])).toEqual([
      ["example.org", "always"],
      ["temp.example", "session"],
    ]);

    // Reloading from storage keeps only "always" publishers.
    const store2 = new TrustStore(storage, "https://rimp-registry.vercel.app");
    expect(store2.listPublishers().map((p) => [p.domain, p.scope])).toEqual([["example.org", "always"]]);
    expect(store2.toTrustPolicyJson().publishers["example.org"]?.keys[0]?.kid).toBe("k1");
  });

  it("imports RIMP Studio trust policy JSON snippets and rejects invalid keys", () => {
    const storage = memoryStorage();
    const store = new TrustStore(storage, "https://rimp-registry.vercel.app");

    const studioSnippet = JSON.stringify({
      publishers: {
        "creator.example": {
          keys: [{ kid: "studio-1", publicKey: VALID_PUBKEY }],
          registries: ["https://registry.creator.example"],
        },
      },
    });
    expect(store.importPolicyJson(studioSnippet)).toEqual({ ok: true, added: ["creator.example"] });
    expect(store.getDiscoveryRegistries()).toContain("https://registry.creator.example");

    const bad = store.importPolicyJson(JSON.stringify({ publishers: { "bad.example": { keys: [{ kid: "k", publicKey: "short" }] } } }));
    expect(bad.ok).toBe(false);
  });

  it("removes publishers cleanly from both persisted and session stores", () => {
    const storage = memoryStorage();
    const store = new TrustStore(storage);
    store.trustPublisherKey("example.org", "k1", VALID_PUBKEY, null, "always");
    store.removePublisher("example.org");
    expect(store.listPublishers()).toEqual([]);
    expect(new TrustStore(storage).listPublishers()).toEqual([]);
  });
});

describe("peekUnverifiedEnvelope", () => {
  it("reads header kid and publisher domain from a signed compact JWS", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    expect(encodeBase64Url(rawPub)).toHaveLength(43);

    const manifest: Manifest = {
      version: "0.2",
      mediaId: "urn:uuid:27301263-55e9-4646-abae-ee3b9e444cee",
      revision: 1,
      publisher: "example.org",
      reference: { width: 1280, height: 720, durationMs: 10000 },
      expires: "2099-01-01T00:00:00Z",
      interactions: [],
    };
    const jws = await signEnvelope({ manifest }, pair.privateKey, "demo-2026");
    expect(peekUnverifiedEnvelope(jws)).toEqual({
      publisher: "example.org",
      kid: "demo-2026",
      mediaId: manifest.mediaId,
      interactionCount: 0,
    });
    expect(peekUnverifiedEnvelope("not.a.valid.jws")).toBeNull();
  });
});
