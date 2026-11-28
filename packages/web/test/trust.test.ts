// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { memoryRevisionStore } from "@rimp/trust";
import { makeKey, manifest, policyJson, signEnvelope, type TestKey } from "../../trust/test/helpers.ts";
import { attachRimp, type RimpOptions } from "../src/index.ts";

let video: HTMLVideoElement;
let key: TestKey;
let stranger: TestKey;
let policy: ReturnType<typeof policyJson>;

beforeEach(async () => {
  document.head.innerHTML = "";
  document.body.innerHTML = '<div id="wrap"><video controls></video></div>';
  video = document.querySelector("video")!;
  key ??= await makeKey();
  stranger ??= await makeKey();
  policy = policyJson({ "example.org": [{ kid: "k1", key }] });
});

const sign = (overrides: Record<string, unknown> = {}, signer = key) =>
  signEnvelope({ manifest: manifest(overrides) }, signer.privateKey, "k1");
const attach = (options: RimpOptions) =>
  attachRimp(video, { trustPolicy: policy, revisions: memoryRevisionStore(), ...options }).ready;
const untouched = () => expect(document.getElementById("wrap")!.children).toHaveLength(1);
const respond = (body: string) => (async () => new Response(body)) as unknown as typeof fetch;

describe("signed manifests (FR-9, FR-14)", () => {
  it("activates an envelope signed by a pinned key", async () => {
    const status = await attach({ envelope: await sign() });
    expect(status.state === "active" && status.signed).toBe(true);
    expect(document.querySelector(".rimp-overlay")).not.toBeNull();
  });

  it("fetches the envelope from the location the host gives (FR-2)", async () => {
    const status = await attach({ envelopeUrl: "/trailer.rimp.jws", fetch: respond((await sign()) + "\n") });
    expect(status.state).toBe("active");
  });

  it("activates nothing when the payload was changed after signing", async () => {
    const [header, , signature] = (await sign()).split(".");
    const [, payload] = (await sign({ revision: 7 }, stranger)).split(".");
    expect((await attach({ envelope: `${header}.${payload}.${signature}` })).state).toBe("inactive");
    untouched();
  });

  it("activates nothing for a publisher that is not pinned, however valid its signature", async () => {
    const theirs = await signEnvelope({ manifest: manifest({ publisher: "other.test" }) }, stranger.privateKey, "k1");
    expect(await attach({ envelope: theirs })).toEqual({ state: "inactive", reason: "the publisher is not in the trust policy" });
    untouched();
  });

  it("activates nothing when a stranger signs in a pinned publisher's name", async () => {
    expect((await attach({ envelope: await sign({}, stranger) })).state).toBe("inactive");
    untouched();
  });

  it("activates nothing without a trust policy", async () => {
    const status = await attachRimp(video, { envelope: await sign() }).ready;
    expect(status).toEqual({ state: "inactive", reason: "no trust policy was supplied" });
    untouched();
  });

  it("activates nothing with a faulty trust policy", async () => {
    const status = await attach({ envelope: await sign(), trustPolicy: { publishers: { "example.org": { keys: [{ kid: "k1", publicKey: "short" }] } } } });
    expect(status.state).toBe("inactive");
    untouched();
  });

  it("does not fall back to an unsigned manifest when an envelope is also given", async () => {
    const status = await attach({ envelope: "broken", manifest: manifest(), allowUnsigned: true });
    expect(status.state).toBe("inactive");
  });
});

describe("revisions and expiry (FR-12, FR-13)", () => {
  it("refuses a lower revision after a higher one was accepted", async () => {
    const revisions = memoryRevisionStore();
    expect((await attach({ envelope: await sign({ revision: 2 }), revisions })).state).toBe("active");
    document.body.innerHTML = '<div id="wrap"><video controls></video></div>';
    video = document.querySelector("video")!;
    const status = await attach({ envelope: await sign({ revision: 1 }), revisions });
    expect(status).toEqual({ state: "inactive", reason: "a newer revision of this manifest has already been accepted" });
    untouched();
  });

  it("a higher revision with no interactions withdraws the earlier ones", async () => {
    const revisions = memoryRevisionStore();
    await attach({ envelope: await sign({ revision: 1 }), revisions });
    const status = await attach({ envelope: await sign({ revision: 2, interactions: [] }), revisions });
    expect(status.state === "active" && status.manifest.interactions).toEqual([]);
    expect((await attach({ envelope: await sign({ revision: 1 }), revisions })).state).toBe("inactive");
  });

  it("refuses a signed manifest that has expired", async () => {
    const status = await attach({ envelope: await sign({ expires: "2020-01-01T00:00:00Z" }) });
    expect(status).toEqual({ state: "inactive", reason: "the manifest has expired" });
  });

  it("stops when the registry reports a revocation", async () => {
    const status = await attach({ envelope: await sign(), updates: async () => ({ revoked: true }) });
    expect(status).toEqual({ state: "inactive", reason: "the manifest has been revoked" });
    untouched();
  });

  it("moves to a newer signed revision when one is reported", async () => {
    const newer = await sign({ revision: 3, interactions: [] });
    const status = await attach({ envelope: await sign(), updates: async () => ({ envelope: newer }) });
    expect(status.state === "active" && status.manifest.revision).toBe(3);
  });

  it("ignores a reported revision that is forged, older, or for another video", async () => {
    const cases = [
      await sign({ revision: 3 }, stranger),
      await sign({ revision: 1 }),
      await sign({ revision: 3, mediaId: "urn:uuid:aaaaaaaa-0000-4000-8000-000000000000" }),
      "not an envelope",
    ];
    for (const envelope of cases) {
      const status = await attach({ envelope: await sign(), updates: async () => ({ envelope }) });
      expect(status.state === "active" && status.manifest.revision).toBe(1);
    }
  });

  it("prefers a valid newer revision over a revocation of the one in hand", async () => {
    const newer = await sign({ revision: 2 });
    const status = await attach({ envelope: await sign(), updates: async () => ({ envelope: newer, revoked: true }) });
    expect(status.state === "active" && status.manifest.revision).toBe(2);
    const forged = await sign({ revision: 2 }, stranger);
    const refused = await attach({ envelope: await sign(), updates: async () => ({ envelope: forged, revoked: true }) });
    expect(refused).toEqual({ state: "inactive", reason: "the manifest has been revoked" });
  });

  it("asks only the registries the trust policy lists for the publisher, and nothing else (NFR-6, ST-10)", async () => {
    const asked: string[] = [];
    const newer = await sign({ revision: 4, interactions: [] });
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      if (url.endsWith("/v1/manifests/3f6c1c1e-0000-4000-8000-000000000000")) return Response.json({ mediaId: "x", latestRevision: 4, revokedRevisions: [] });
      if (url.endsWith("/4")) return Response.json({ envelope: newer, revoked: false });
      return new Response("", { status: 404 });
    }) as typeof fetch;
    const withRegistry = { ...policy, publishers: { "example.org": { ...policy.publishers["example.org"]!, registries: ["https://registry.example.org"] } } };
    const status = await attach({ envelope: await sign(), trustPolicy: withRegistry, fetch: fetcher });
    expect(status.state === "active" && status.manifest.revision).toBe(4);
    expect(asked.length).toBe(2);
    expect(asked.every((u) => u.startsWith("https://registry.example.org/v1/manifests/"))).toBe(true);
  });

  it("makes no request at all when the policy lists no registry", async () => {
    let calls = 0;
    const fetcher = (async () => { calls++; return new Response("", { status: 404 }); }) as typeof fetch;
    expect((await attach({ envelope: await sign(), fetch: fetcher })).state).toBe("active");
    expect(calls).toBe(0);
  });

  it("carries on with the manifest in hand when the update check fails", async () => {
    const status = await attach({ envelope: await sign(), updates: async () => { throw new Error("offline"); } });
    expect(status.state).toBe("active");
  });
});
