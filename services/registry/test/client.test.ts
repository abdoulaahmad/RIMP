import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRegistryClient, registryUpdateSource } from "@rimp/recovery";
import { ORIGIN, MEDIA, hashFor, recordsFor, world, type World } from "./helpers.ts";

// The player's registry client against the real registry code, in one process (S3-9).
let w: World;
const ID = `urn:uuid:${MEDIA}`;
const client = () => createRegistryClient(ORIGIN, { fetch: ((input: RequestInfo | URL, init?: RequestInit) => w.call(String(input).slice(ORIGIN.length), init)) as typeof fetch });
const revoke = (revision: number) => w.call(`/v1/manifests/${MEDIA}/${revision}/revoke`, { method: "POST", headers: { authorization: `Bearer ${w.token}` } });

beforeEach(async () => {
  w = await world();
  await w.register();
});
afterEach(() => w.db.close());

describe("registry client", () => {
  it("resolves descriptors to candidates and fetches back what was registered", async () => {
    const records = recordsFor(1);
    const c = client();
    const candidates = await c.resolve(records.slice(3, 9), ["example.org"]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ mediaId: ID, publisher: "example.org", latestRevision: 1 });
    expect(candidates[0]!.anchors.map((a) => a.refT - a.t)).toEqual([0, 0, 0, 0, 0, 0]);

    const body = await w.submission();
    expect((await c.envelope(ID, 1))!.envelope).toBe(body.envelope);
    expect((await c.fingerprint(ID))!.length).toBe(12 + 20 * 37);
    expect(await c.manifestState(ID)).toEqual({ latestRevision: 1, revokedRevisions: [] });
  });

  it("returns nothing for an unknown video, and null for unknown media", async () => {
    const c = client();
    expect(await c.resolve([{ timeMs: 0, hash: hashFor(424242) }], ["example.org"])).toEqual([]);
    const missing = "urn:uuid:99999999-0000-4000-8000-000000000000";
    expect(await c.manifestState(missing)).toBeNull();
    expect(await c.envelope(missing, 1)).toBeNull();
    expect(await c.fingerprint(missing)).toBeNull();
  });

  it("drops candidates from publishers that were not asked for, whatever the registry returns", async () => {
    const lying = createRegistryClient(ORIGIN, {
      fetch: (async () => Response.json({ candidates: [{ mediaId: ID, publisher: "evil.test", latestRevision: 1, anchors: [{ t: 0, refT: 0, distance: 0 }] }, "junk", { mediaId: "nope" }] })) as typeof fetch,
    });
    expect(await lying.resolve([{ timeMs: 0, hash: hashFor(1) }], ["example.org"])).toEqual([]);
  });

  it("refuses a registry address that is not https", () => {
    expect(() => createRegistryClient("http://registry.example.org")).toThrow();
    expect(() => createRegistryClient("http://localhost:8787")).not.toThrow();
  });
});

describe("newer revisions and revocation (FR-13)", () => {
  const ask = (revision: number) => registryUpdateSource([client()])({ mediaId: ID, publisher: "example.org", revision });

  it("reports nothing when the player already has the latest", async () => {
    expect(await ask(1)).toBeUndefined();
  });

  it("hands over the newest revision above the player's", async () => {
    await w.register({ manifest: { revision: 2 } });
    await w.register({ manifest: { revision: 5, interactions: [] } });
    const newest = await w.submission({ manifest: { revision: 5, interactions: [] } });
    const info = await ask(1);
    // Ed25519 signatures are deterministic, so the same payload gives the same envelope.
    expect(info).toEqual({ envelope: newest.envelope });
  });

  it("skips revoked newer revisions", async () => {
    await w.register({ manifest: { revision: 2 } });
    await w.register({ manifest: { revision: 3 } });
    await revoke(3);
    const second = await w.submission({ manifest: { revision: 2 } });
    expect(await ask(1)).toEqual({ envelope: second.envelope });
  });

  it("reports that the player's own revision is revoked, with a replacement when there is one", async () => {
    await revoke(1);
    expect(await ask(1)).toEqual({ revoked: true });
    await w.register({ manifest: { revision: 2 } });
    expect(await ask(1)).toMatchObject({ revoked: true, envelope: expect.any(String) });
  });

  it("moves on to the next registry when one fails, and gives up quietly when all do", async () => {
    const broken = createRegistryClient(ORIGIN, { fetch: (async () => { throw new Error("offline"); }) as typeof fetch });
    await revoke(1);
    const source = (clients: Parameters<typeof registryUpdateSource>[0]) => registryUpdateSource(clients)({ mediaId: ID, publisher: "example.org", revision: 1 });
    expect(await source([broken, client()])).toEqual({ revoked: true });
    expect(await source([broken])).toBeUndefined();
  });
});
