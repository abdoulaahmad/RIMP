import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serializeFingerprint } from "@rimp/fingerprint";
import { encodeBase64Url } from "@rimp/trust";
import { admin, migrate } from "../src/index.ts";
import { MEDIA, hashFor, makeKey, near, post, query, recordsFor, world, type World } from "./helpers.ts";

let w: World;
beforeEach(async () => {
  w = await world();
});
afterEach(() => w.db.close());

const errorCode = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;
const auth = () => ({ authorization: `Bearer ${w.token}` });

describe("migrations (S3-1)", () => {
  it("are safe to run twice", async () => {
    expect(await migrate(w.db)).toEqual([]);
    expect((await w.db.query("SELECT name FROM schema_migrations")).length).toBe(1);
  });
});

describe("POST /v1/media (FR-27, TC-14, ST-11)", () => {
  it("stores a valid registration", async () => {
    const r = await w.register();
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ mediaId: `urn:uuid:${MEDIA}`, revision: 1 });
    expect((await w.db.query("SELECT 1 FROM descriptors")).length).toBe(20);
  });

  it("401 without a token, with a malformed one, or with an unknown one", async () => {
    const body = await w.submission();
    expect((await w.call("/v1/media", post(body))).status).toBe(401);
    expect((await w.call("/v1/media", post(body, { authorization: "Bearer short" }))).status).toBe(401);
    expect((await w.call("/v1/media", post(body, { authorization: `Bearer rimp_${"x".repeat(43)}` }))).status).toBe(401);
    expect((await w.db.query("SELECT 1 FROM media")).length).toBe(0);
  });

  it("401 with a revoked token", async () => {
    expect(await admin.revokeToken(w.db, w.token)).toBe(true);
    expect((await w.register()).status).toBe(401);
  });

  it("403 when the token belongs to a different publisher than the manifest names (check 1)", async () => {
    const other = await makeKey();
    await admin.addPublisher(w.db, "other.test");
    await admin.addKey(w.db, "other.test", "k1", other.publicKey);
    await w.db.query("UPDATE publisher_keys SET valid_from = '2026-11-28T00:00:00Z' WHERE publisher_id = 'other.test'");
    const theirToken = await admin.issueToken(w.db, "other.test");
    // A manifest for example.org, correctly signed by example.org, sent with other.test's token.
    const r = await w.register({}, theirToken);
    expect(r.status).toBe(403);
    expect((await w.db.query("SELECT 1 FROM media")).length).toBe(0);
  });

  it("400 for a signature from a key the publisher has not registered (check 2)", async () => {
    const stranger = await makeKey();
    const r = await w.register({ signer: stranger });
    expect(r.status).toBe(400);
    expect(await errorCode(r)).toBe("envelope_bad_signature");
    expect(await errorCode(await w.register({ kid: "unknown" }))).toBe("envelope_unknown_key");
  });

  it("400 for a key that has been revoked or has passed its validity (check 2, ST-12)", async () => {
    await admin.revokeKey(w.db, "example.org", "k1");
    expect(await errorCode(await w.register())).toBe("envelope_unknown_key");
    await w.db.query("UPDATE publisher_keys SET revoked_at = NULL, valid_until = $1", ["2026-11-30T00:00:00Z"]);
    expect(await errorCode(await w.register())).toBe("envelope_unknown_key");
  });

  it("400 for an invalid or expired manifest (check 3)", async () => {
    expect(await errorCode(await w.register({ manifest: { revision: 0 } }))).toBe("envelope_invalid_manifest");
    expect(await errorCode(await w.register({ manifest: { expires: "2026-11-30T00:00:00Z" } }))).toBe("manifest_expired");
  });

  it("400 when the envelope is not bound to a fingerprint, or the block is not the signed one (check 4)", async () => {
    expect(await errorCode(await w.register({ bind: false }))).toBe("envelope_missing_fingerprint");
    const body = await w.submission();
    const swapped = { envelope: body.envelope, fingerprint: encodeBase64Url(serializeFingerprint(recordsFor(2))) };
    const r = await w.call("/v1/media", post(swapped, auth()));
    expect(r.status).toBe(400);
    expect(await errorCode(r)).toBe("fingerprint_mismatch");
    const garbage = await w.call("/v1/media", post({ envelope: body.envelope, fingerprint: "AAAA" }, auth()));
    expect(await errorCode(garbage)).toBe("invalid_fingerprint");
  });

  it("400 when a fingerprint record lies past the end of the video", async () => {
    expect(await errorCode(await w.register({ records: recordsFor(1, 60) }))).toBe("invalid_fingerprint"); // 30 s of records, 24 s video
  });

  it("accepts a higher revision and refuses an equal or lower one with 409 (check 5)", async () => {
    expect((await w.register()).status).toBe(201);
    expect((await w.register({ manifest: { revision: 3 } })).status).toBe(201);
    for (const revision of [3, 2, 1]) {
      const r = await w.register({ manifest: { revision } });
      expect(r.status).toBe(409);
      expect(await errorCode(r)).toBe("revision_not_higher");
    }
    expect((await w.db.query("SELECT 1 FROM manifests")).length).toBe(2);
    expect((await w.db.query("SELECT 1 FROM descriptors")).length).toBe(20); // stored once
  });

  it("409 when a new revision comes with a different fingerprint (check 5)", async () => {
    await w.register();
    const r = await w.register({ manifest: { revision: 2 }, records: recordsFor(2) });
    expect(r.status).toBe(409);
    expect(await errorCode(r)).toBe("fingerprint_changed");
  });

  it("403 when another publisher tries to add a revision to someone else's media ID (check 5)", async () => {
    await w.register();
    const other = await makeKey();
    await admin.addPublisher(w.db, "other.test");
    await admin.addKey(w.db, "other.test", "k1", other.publicKey);
    await w.db.query("UPDATE publisher_keys SET valid_from = '2026-11-28T00:00:00Z' WHERE publisher_id = 'other.test'");
    const theirToken = await admin.issueToken(w.db, "other.test");
    const r = await w.register({ manifest: { publisher: "other.test", revision: 2, interactions: [] }, signer: other }, theirToken);
    expect(r.status).toBe(403);
  });

  it("413 for an oversized envelope or fingerprint", async () => {
    const body = await w.submission();
    const big = await w.call("/v1/media", post({ envelope: "A".repeat(400_000), fingerprint: body.fingerprint }, auth()));
    expect(big.status).toBe(413);
    const huge = await w.call("/v1/media", post({ envelope: body.envelope, fingerprint: "A".repeat(1_500_000) }, auth()));
    expect(huge.status).toBe(413);
  });

  it("400 for a body that is not JSON", async () => {
    const r = await w.call("/v1/media", { method: "POST", headers: auth(), body: "{" });
    expect(r.status).toBe(400);
  });
});

describe("POST /v1/resolve (FR-28, TC-15)", () => {
  const resolve = async (body: unknown) => {
    const r = await w.call("/v1/resolve", post(body));
    return { status: r.status, body: (await r.json()) as { candidates: { mediaId: string; publisher: string; latestRevision: number; anchors: { t: number; refT: number; distance: number }[] }[] } };
  };

  beforeEach(async () => {
    await w.register();
  });

  it("returns the registered video for its own descriptors, with exact anchors", async () => {
    const records = recordsFor(1);
    const { status, body } = await resolve(query([4, 9, 15].map((n) => ({ t: n * 500, hash: records[n]!.hash }))));
    expect(status).toBe(200);
    expect(body.candidates).toEqual([
      {
        mediaId: `urn:uuid:${MEDIA}`,
        publisher: "example.org",
        latestRevision: 1,
        anchors: [
          { t: 2000, refT: 2000, distance: 0 },
          { t: 4500, refT: 4500, distance: 0 },
          { t: 7500, refT: 7500, distance: 0 },
        ],
      },
    ]);
  });

  it("matches hashes up to 31 bits away and reports the distance; 32 bits is not a match", async () => {
    const records = recordsFor(1);
    const close = await resolve(query([{ t: 100, hash: near(records[6]!.hash, 31) }]));
    expect(close.body.candidates[0]!.anchors).toEqual([{ t: 100, refT: 3000, distance: 31 }]);
    const far = await resolve(query([{ t: 100, hash: near(records[6]!.hash, 32) }]));
    expect(far.body.candidates).toEqual([]);
  });

  it("gives anchors that agree on the offset for a trimmed copy", async () => {
    const records = recordsFor(1);
    // The copy starts 3.5 s into the video: its frame at t matches the reference at t + 3500.
    const samples = [0, 2, 5, 9].map((n) => ({ t: n * 500, hash: near(records[n + 7]!.hash, 6) }));
    const { body } = await resolve(query(samples));
    expect(body.candidates[0]!.anchors.map((a) => a.refT - a.t)).toEqual([3500, 3500, 3500, 3500]);
  });

  it("returns nothing for an unrelated video", async () => {
    const { status, body } = await resolve(query(recordsFor(99).slice(0, 12).map((r) => ({ t: r.timeMs, hash: r.hash }))));
    expect(status).toBe(200);
    expect(body.candidates).toEqual([]);
  });

  it("searches only the publishers asked for", async () => {
    const mine = query([{ t: 0, hash: recordsFor(1)[0]!.hash }], ["example.org"]);
    expect((await resolve(mine)).body.candidates).toHaveLength(1);
    expect((await resolve({ ...mine, publishers: ["other.test"] })).body.candidates).toEqual([]);
    expect((await resolve({ ...mine, publishers: [] })).body.candidates).toEqual([]);
  });

  it("ranks candidates by how many samples matched, and caps how many are returned", async () => {
    // A second video sharing two frames with the first.
    const shared = recordsFor(1);
    const second = recordsFor(2).map((r, n) => (n < 2 ? { ...r, hash: shared[n]!.hash } : r));
    await w.register({ manifest: { mediaId: "urn:uuid:aaaaaaaa-0000-4000-8000-000000000000" }, records: second });
    const { body } = await resolve(query(shared.slice(0, 6).map((r) => ({ t: r.timeMs, hash: r.hash }))));
    expect(body.candidates.map((c) => [c.mediaId.slice(9, 17), new Set(c.anchors.map((a) => a.t)).size])).toEqual([
      ["3f6c1c1e", 6],
      ["aaaaaaaa", 2],
    ]);
  });

  it("caps the anchors returned for a video of one unchanging screen", async () => {
    const still = Array.from({ length: 40 }, (_, n) => ({ hash: near(hashFor(777), n % 3), timeMs: n * 500, quality: 90 }));
    await w.register({ manifest: { mediaId: "urn:uuid:bbbbbbbb-0000-4000-8000-000000000000" }, records: still });
    const { body } = await resolve(query(still.slice(0, 8).map((r) => ({ t: r.timeMs, hash: r.hash }))));
    const anchors = body.candidates[0]!.anchors;
    expect(anchors.length).toBe(64);
    // Every sample keeps its share: 8 anchors each, none crowded out.
    for (const t of still.slice(0, 8).map((r) => r.timeMs)) expect(anchors.filter((a) => a.t === t)).toHaveLength(8);
  });

  it("does not offer media whose only revision is revoked or expired, and reports the latest usable revision", async () => {
    const q = query([{ t: 0, hash: recordsFor(1)[0]!.hash }]);
    await w.register({ manifest: { revision: 2 } });
    expect((await resolve(q)).body.candidates[0]!.latestRevision).toBe(2);
    await w.call(`/v1/manifests/${MEDIA}/2/revoke`, { method: "POST", headers: auth() });
    expect((await resolve(q)).body.candidates[0]!.latestRevision).toBe(1);
    w.clock.now = new Date("2099-06-01T00:00:00Z");
    expect((await resolve(q)).body.candidates).toEqual([]);
  });

  it("ignores stored descriptors of low quality", async () => {
    const records = recordsFor(3).map((r, n) => (n === 0 ? { ...r, quality: 10 } : r));
    await w.register({ manifest: { mediaId: "urn:uuid:cccccccc-0000-4000-8000-000000000000" }, records });
    expect((await resolve(query([{ t: 0, hash: records[0]!.hash }]))).body.candidates).toEqual([]);
  });

  it.each([
    ["an unknown algorithm", { algorithm: "md5", descriptors: [] }, 400],
    ["no descriptors", { algorithm: "pdq-256", descriptors: [] }, 400],
    ["a short hash", { algorithm: "pdq-256", descriptors: [{ t: 0, hash: "AAAA" }] }, 400],
    ["a fractional time", { algorithm: "pdq-256", descriptors: [{ t: 0.5, hash: encodeBase64Url(hashFor(1)) }] }, 400],
    ["a bad publisher", { algorithm: "pdq-256", publishers: ["x' OR 1=1"], descriptors: [{ t: 0, hash: encodeBase64Url(hashFor(1)) }] }, 400],
  ])("%s gets %i-class refusal", async (_name, body, status) => {
    expect((await resolve(body)).status).toBe(status);
  });

  it("413 for more than 32 descriptors (FR-31, TC-17)", async () => {
    const many = (n: number) => query(Array.from({ length: n }, (_, i) => ({ t: i, hash: hashFor(i) })));
    expect((await resolve(many(32))).status).toBe(200);
    expect((await resolve(many(33))).status).toBe(413);
  });
});

describe("database round trips (S4-12)", () => {
  it("a resolve request costs two statements once its rate window exists", async () => {
    await w.register();
    const body = post(query(recordsFor(1).slice(0, 12).map((r) => ({ t: r.timeMs, hash: r.hash }))));
    await w.call("/v1/resolve", body); // opens the rate window
    let statements = 0;
    const original = w.db.query;
    w.db.query = ((sql: string, params?: unknown[]) => (statements++, original(sql, params))) as typeof original;
    const r = await w.call("/v1/resolve", body);
    w.db.query = original;
    expect(((await r.json()) as { candidates: unknown[] }).candidates).toHaveLength(1);
    expect(statements).toBe(2); // the rate counter, and the search
  });
});

describe("GET endpoints (FR-29, FR-30, TC-16)", () => {
  it("serve the envelope and fingerprint exactly as registered", async () => {
    const body = await w.submission();
    await w.call("/v1/media", post(body, auth()));
    const revision = await w.call(`/v1/manifests/${MEDIA}/1`);
    expect(await revision.json()).toEqual({ envelope: body.envelope, revoked: false });
    const block = await w.call(`/v1/media/${MEDIA}/fingerprint`);
    expect(block.headers.get("content-type")).toBe("application/octet-stream");
    expect(block.headers.get("cache-control")).toContain("immutable");
    expect(encodeBase64Url(new Uint8Array(await block.arrayBuffer()))).toBe(body.fingerprint);
  });

  it("report the latest revision and revocations, and accept the URN form of a media ID", async () => {
    await w.register();
    await w.register({ manifest: { revision: 2 } });
    await w.call(`/v1/manifests/${MEDIA}/1/revoke`, { method: "POST", headers: auth() });
    const state = await w.call(`/v1/manifests/${encodeURIComponent(`urn:uuid:${MEDIA}`)}`);
    expect(await state.json()).toEqual({ mediaId: `urn:uuid:${MEDIA}`, latestRevision: 2, revokedRevisions: [1] });
    expect(await (await w.call(`/v1/manifests/${MEDIA}/1`)).json()).toMatchObject({ revoked: true });
  });

  it("list a publisher's keys with validity and revocation", async () => {
    const keys = async () => ((await (await w.call("/v1/publishers/example.org/keys")).json()) as { keys: Record<string, unknown>[] }).keys;
    expect(await keys()).toEqual([{ kid: "k1", publicKey: w.key.publicKey, validFrom: expect.any(String), validUntil: null, revokedAt: null }]);
    await w.call("/v1/publishers/example.org/keys/k1/revoke", { method: "POST", headers: auth() });
    expect((await keys())[0]!.revokedAt).toBe("2026-12-01T12:00:00.000Z");
  });

  it.each([
    [`/v1/manifests/${MEDIA}`, 404],
    [`/v1/manifests/${MEDIA}/1`, 404],
    [`/v1/media/${MEDIA}/fingerprint`, 404],
    ["/v1/publishers/nobody.test/keys", 404],
    ["/v1/manifests/not-a-uuid", 400],
    ["/v1/nothing", 404],
    ["/", 404],
  ])("%s -> %i", async (path, status) => expect((await w.call(path)).status).toBe(status));

  it("405 for the wrong method", async () => {
    const r = await w.call("/v1/resolve");
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("POST");
  });
});

describe("revocation (FR-32)", () => {
  it("requires the owning publisher's token", async () => {
    await w.register();
    expect((await w.call(`/v1/manifests/${MEDIA}/1/revoke`, { method: "POST" })).status).toBe(401);
    await admin.addPublisher(w.db, "other.test");
    const theirs = await admin.issueToken(w.db, "other.test");
    expect((await w.call(`/v1/manifests/${MEDIA}/1/revoke`, { method: "POST", headers: { authorization: `Bearer ${theirs}` } })).status).toBe(403);
    expect((await w.call("/v1/publishers/example.org/keys/k1/revoke", { method: "POST", headers: { authorization: `Bearer ${theirs}` } })).status).toBe(403);
    expect((await w.call(`/v1/manifests/${MEDIA}/9/revoke`, { method: "POST", headers: auth() })).status).toBe(404);
  });

  it("a revoked key can no longer register (ST-12)", async () => {
    expect((await w.call("/v1/publishers/example.org/keys/k1/revoke", { method: "POST", headers: auth() })).status).toBe(200);
    expect((await w.register()).status).toBe(400);
  });
});

describe("request rate (FR-31, TC-17)", () => {
  it("refuses the 61st resolve request in a minute with 429 and Retry-After, per client", async () => {
    const body = post(query([{ t: 0, hash: hashFor(1) }]));
    for (let i = 0; i < 60; i++) expect((await w.call("/v1/resolve", body)).status).toBe(200);
    w.clock.now = new Date("2026-12-01T12:00:40Z");
    const refused = await w.call("/v1/resolve", body);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("20");
    // Another client is unaffected, and so is this one in the next minute.
    expect((await w.call("/v1/resolve", { ...body, address: "198.51.100.9" })).status).toBe(200);
    w.clock.now = new Date("2026-12-01T12:01:00Z");
    expect((await w.call("/v1/resolve", body)).status).toBe(200);
  });

  it("limits registration per token as well as per address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await w.register({ manifest: { revision: i + 1 } }, w.token)).status);
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
    // From a different address the same token is still over its limit.
    const body = await w.submission({ manifest: { revision: 50 } });
    expect((await w.call("/v1/media", { ...post(body, auth()), address: "198.51.100.9" })).status).toBe(429);
  });

  it("stores no client address, only a salted hash, and clears old windows (NFR-6)", async () => {
    await w.call("/v1/resolve", post(query([{ t: 0, hash: hashFor(1) }])));
    const rows = await w.db.query<{ bucket: string }>("SELECT bucket FROM rate_limits");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => !r.bucket.includes("203.0.113.7") && /^(resolve|read|write):[A-Za-z0-9_-]{22}$/.test(r.bucket))).toBe(true);
    w.clock.now = new Date("2026-12-01T13:00:00Z");
    await w.call("/v1/resolve", post(query([{ t: 0, hash: hashFor(1) }])));
    expect((await w.db.query("SELECT 1 FROM rate_limits")).length).toBe(1);
  });
});

describe("cross-origin rules (S3-8)", () => {
  it("lets any origin call player endpoints, including the preflight", async () => {
    const preflight = await w.call("/v1/resolve", { method: "OPTIONS", headers: { origin: "https://anywhere.test", "access-control-request-method": "POST" } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-methods")).toBe("POST");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("content-type");
    const actual = await w.call("/v1/resolve", { ...post(query([{ t: 0, hash: hashFor(1) }])), headers: { origin: "https://anywhere.test", "content-type": "application/json" } });
    expect(actual.headers.get("access-control-allow-origin")).toBe("*");
    expect((await w.call(`/v1/manifests/${MEDIA}`)).headers.get("access-control-allow-origin")).toBe("*"); // on errors too
  });

  it("lets only the studio's origin call registration from a browser", async () => {
    const from = (origin: string) => w.call("/v1/media", { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } });
    expect((await from("https://studio.test")).headers.get("access-control-allow-origin")).toBe("https://studio.test");
    const other = await from("https://anywhere.test");
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    expect(other.headers.get("vary")).toBe("Origin");
  });

  it("never allows credentials", async () => {
    for (const path of ["/v1/resolve", "/v1/media"]) {
      const r = await w.call(path, { method: "OPTIONS", headers: { origin: "https://studio.test" } });
      expect(r.headers.get("access-control-allow-credentials")).toBeNull();
    }
  });
});

describe("failures", () => {
  it("answers 500 without leaking the cause when the database fails", async () => {
    await w.db.query("DROP TABLE descriptors");
    const r = await w.call("/v1/resolve", post(query([{ t: 0, hash: hashFor(1) }])));
    expect(r.status).toBe(500);
    expect(await r.text()).not.toMatch(/descriptors|relation|SELECT/i);
  });
});
