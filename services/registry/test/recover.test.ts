import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRegistryClient, recover, type RegistryClient } from "@rimp/recovery";
import { parseTrustPolicy, type TrustPolicy } from "@rimp/trust";
import { ORIGIN, MEDIA, hashFor, makeKey, near, recordsFor, world, type World } from "./helpers.ts";

// The player's recovery procedure against the real registry code, in one process (S4-1 to S4-5).
let w: World;
let policy: TrustPolicy;
let requests: { url: string; body: string }[];
const ID = `urn:uuid:${MEDIA}`;
const OTHER = "urn:uuid:aaaaaaaa-0000-4000-8000-000000000000";

const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
  requests.push({ url: String(input), body: typeof init?.body === "string" ? init.body : "" });
  return w.call(String(input).slice(ORIGIN.length), init);
}) as typeof fetch;
const client = () => createRegistryClient(ORIGIN, { fetch: fetcher });

/** Twelve frames of a copy trimmed by `trimMs`, taken off the reference grid, with a little noise. */
const samplesOf = (seed: number, trimMs = 0, count = 40) => {
  const records = recordsFor(seed, count);
  const duration = count * 500 - trimMs;
  return Array.from({ length: 12 }, (_, i) => {
    const t = Math.floor(((i + 0.5) * duration) / 12);
    return { timeMs: t, hash: near(records[Math.min(count - 1, Math.round((t + trimMs) / 500))]!.hash, 3) };
  });
};
const policyFor = (keyB64: string, registries = [ORIGIN]) => {
  const r = parseTrustPolicy({ publishers: { "example.org": { keys: [{ kid: "k1", publicKey: keyB64 }], registries } } });
  if (!r.ok) throw new Error(r.message);
  return r.policy;
};

beforeEach(async () => {
  w = await world();
  requests = [];
  policy = policyFor(w.key.publicKey);
  await w.register({ records: recordsFor(1, 40) });
});
afterEach(() => w.db.close());

describe("recover (FR-20 to FR-22, FR-24)", () => {
  it("finds, verifies and aligns the manifest of a trimmed copy", async () => {
    const r = await recover(samplesOf(1, 3300), policy, { fetch: fetcher });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.mediaId).toBe(ID);
    expect(r.manifest.interactions.map((i) => i.id)).toEqual(["docs"]);
    expect(Math.abs(r.offsetMs - 3300)).toBeLessThanOrEqual(r.uncertaintyMs);
    expect(r.support).toBe(12);
    expect(r.candidates).toEqual([{ registry: ORIGIN, mediaId: ID, outcome: "accepted", support: 12 }]);
    expect(r).toMatchObject({ look: "first", samples: 12 });
  });

  it("contacts only the listed registry and sends only descriptors (NFR-6, ST-10)", async () => {
    await recover(samplesOf(1), policy, { fetch: fetcher });
    expect(requests.length).toBe(3); // resolve, envelope, fingerprint
    expect(requests.every((q) => q.url.startsWith(`${ORIGIN}/v1/`))).toBe(true);
    const sent = JSON.parse(requests[0]!.body) as { algorithm: string; publishers: string[]; descriptors: Record<string, unknown>[] };
    expect(Object.keys(sent).sort()).toEqual(["algorithm", "descriptors", "publishers"]);
    expect(sent.publishers).toEqual(["example.org"]);
    expect(sent.descriptors).toHaveLength(12);
    expect(sent.descriptors.every((d) => Object.keys(d).sort().join() === "hash,t" && String(d.hash).length === 43)).toBe(true);
    expect(requests.slice(1).every((q) => q.body === "")).toBe(true);
  });

  it("finds nothing for a video nobody registered", async () => {
    expect(await recover(samplesOf(77), policy, { fetch: fetcher })).toEqual({ ok: false, reason: "not_found", candidates: [] });
  });

  it("makes no request when the policy lists no registry, or when consent is declined (FR-26)", async () => {
    expect(await recover(samplesOf(1), policyFor(w.key.publicKey, []), { fetch: fetcher })).toMatchObject({ ok: false, reason: "no_registry" });
    expect(await recover(samplesOf(1), policy, { fetch: fetcher, consent: async () => false })).toMatchObject({ ok: false, reason: "consent_declined" });
    expect(requests).toEqual([]);
    const asked: string[] = [];
    const r = await recover(samplesOf(1), policy, { fetch: fetcher, consent: async (url) => (asked.push(url), true) });
    expect(r.ok).toBe(true);
    expect(asked).toEqual([ORIGIN]);
  });

  it("is not fooled by a registry that offers a genuine envelope for a different video (ST-2)", async () => {
    // The viewer's video is unregistered (seed 55). The registry claims it is the registered one.
    const real = client();
    const lying: RegistryClient = { ...real, resolve: async () => [{ mediaId: ID, publisher: "example.org", latestRevision: 1, anchors: [{ t: 0, refT: 0, distance: 0 }] }] };
    const r = await recover(samplesOf(55), policy, { clientFor: () => lying });
    expect(r).toMatchObject({ ok: false, reason: "not_verified" });
    expect(r.candidates[0]).toMatchObject({ outcome: "no_match" });
  });

  it("refuses a fingerprint block that is not the one the publisher signed", async () => {
    const real = client();
    const other = await w.submission({ records: recordsFor(1, 40).map((r, n) => (n === 0 ? { ...r, quality: 91 } : r)) });
    const swapped: RegistryClient = { ...real, fingerprint: async () => Uint8Array.from(Buffer.from(other.fingerprint, "base64url")) };
    const r = await recover(samplesOf(1), policy, { clientFor: () => swapped });
    expect(r).toMatchObject({ ok: false, reason: "not_verified" });
    expect(r.candidates[0]).toMatchObject({ outcome: "fingerprint_mismatch" });
  });

  it("refuses an envelope that is forged, or signed for other media than the registry claimed", async () => {
    const real = client();
    const stranger = await makeKey();
    const forged = await w.submission({ signer: stranger });
    const elsewhere = await w.submission({ manifest: { mediaId: OTHER } });
    for (const [envelope, outcome] of [[forged.envelope, "envelope_rejected"], [elsewhere.envelope, "wrong_media"]] as const) {
      const bad: RegistryClient = { ...real, envelope: async () => ({ envelope, revoked: false }) };
      const r = await recover(samplesOf(1), policy, { clientFor: () => bad });
      expect(r).toMatchObject({ ok: false, reason: "not_verified" });
      expect(r.candidates[0]).toMatchObject({ outcome });
    }
  });

  it("never considers a publisher the host has not pinned, even if the registry holds its video", async () => {
    const mine = await makeKey();
    const r = await recover(samplesOf(1), policyFor(mine.publicKey), { fetch: fetcher });
    // The registry does offer the candidate; its envelope fails against the host's pinned key.
    expect(r).toMatchObject({ ok: false, reason: "not_verified" });
    expect(r.candidates[0]).toMatchObject({ outcome: "envelope_rejected" });
  });

  it("treats a registry that is down, slow or talking nonsense as having nothing to say", async () => {
    const down = (async () => { throw new Error("offline"); }) as typeof fetch;
    expect(await recover(samplesOf(1), policy, { fetch: down })).toMatchObject({ ok: false, reason: "not_found" });
    const nonsense = (async () => new Response("<html>")) as typeof fetch;
    expect(await recover(samplesOf(1), policy, { fetch: nonsense })).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("refuses when two registered videos both fit", async () => {
    // A second video that is a re-upload of the first under another media ID.
    await w.register({ manifest: { mediaId: OTHER }, records: recordsFor(1, 40) });
    const r = await recover(samplesOf(1), policy, { fetch: fetcher });
    expect(r).toMatchObject({ ok: false, reason: "ambiguous" });
    expect(r.candidates.map((c) => c.outcome)).toEqual(["accepted", "accepted"]);
  });

  it("prefers the video that fits clearly better", async () => {
    // A second video sharing only three frames with the first.
    const first = recordsFor(1, 40);
    const second = recordsFor(2, 40).map((r, n) => (n < 3 ? { ...r, hash: first[n]!.hash } : r));
    await w.register({ manifest: { mediaId: OTHER }, records: second });
    const r = await recover(samplesOf(1), policy, { fetch: fetcher });
    expect(r.ok && r.manifest.mediaId).toBe(ID);
  });

  it("does not use a revision the registry reports as revoked", async () => {
    await w.call(`/v1/manifests/${MEDIA}/1/revoke`, { method: "POST", headers: { authorization: `Bearer ${w.token}` } });
    expect(await recover(samplesOf(1), policy, { fetch: fetcher })).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("takes a second, more careful look when the first matches only partly, without asking the registry again", async () => {
    // Half the first frames were caught in motion and match nothing.
    const blurred = samplesOf(1, 3300).map((s, i) => (i % 2 ? { ...s, hash: hashFor(90000 + i) } : s));
    const without = await recover(blurred, policy, { fetch: fetcher });
    expect(without).toMatchObject({ ok: false, reason: "not_verified" });
    expect(without.candidates[0]).toMatchObject({ outcome: "too_few_matches", support: 6 });

    requests = [];
    let looks = 0;
    const r = await recover(blurred, policy, { fetch: fetcher, secondLook: async () => (looks++, samplesOf(1, 3300)) });
    expect(r).toMatchObject({ ok: true, look: "second", support: 12, samples: 12 });
    expect(looks).toBe(1);
    expect(requests.length).toBe(3); // the same three requests as before; the second look sent nothing
  });

  it("does not take a second look for a video that matches nothing, and survives a second look that fails", async () => {
    let looks = 0;
    const lying: RegistryClient = { ...client(), resolve: async () => [{ mediaId: ID, publisher: "example.org", latestRevision: 1, anchors: [{ t: 0, refT: 0, distance: 0 }] }] };
    await recover(samplesOf(55), policy, { clientFor: () => lying, secondLook: async () => (looks++, samplesOf(1)) });
    expect(looks).toBe(0);
    const blurred = samplesOf(1).map((s, i) => (i % 2 ? { ...s, hash: hashFor(90000 + i) } : s));
    const r = await recover(blurred, policy, { fetch: fetcher, secondLook: async () => { throw new Error("cannot read frames"); } });
    expect(r).toMatchObject({ ok: false, reason: "not_verified" });
  });

  it("needs at least six samples", async () => {
    expect(await recover(samplesOf(1).slice(0, 5), policy, { fetch: fetcher })).toMatchObject({ ok: false, reason: "too_few_samples" });
    expect(hashFor(1)).toHaveLength(32);
  });
});
