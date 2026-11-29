import { describe, expect, it } from "vitest";
import { validateManifest } from "@rimp/core";
import {
  addInteraction,
  buildManifest,
  check,
  draftFromManifest,
  fileStem,
  formatSeconds,
  inTimeOrder,
  manifestInEnvelope,
  moveRegion,
  newDraft,
  normalizeRegion,
  parseSeconds,
  regionFromCorners,
  resizeRegion,
  setLabel,
  slug,
  trustPolicyEntry,
  uniqueId,
  type Draft,
} from "../src/index.ts";

const video = { width: 1280, height: 720, durationMs: 24000 };
const NOW = Date.parse("2026-11-29T12:00:00Z");

function draftWithOne(): Draft {
  const d = newDraft(new Date(NOW));
  d.publisher = "example.org";
  const i = addInteraction(d, { x: 0.36, y: 0.6, w: 0.28, h: 0.12 }, 1000, video.durationMs);
  setLabel(d, i, "Read the docs");
  i.end = 8000;
  i.url = "https://example.org/docs";
  return d;
}

describe("a new draft", () => {
  it("has a fresh media ID, revision 1 and a year to run", () => {
    const d = newDraft(new Date(NOW));
    expect(d.mediaId).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(d.revision).toBe(1);
    expect(d.expires).toBe("2027-11-29");
    expect(newDraft().mediaId).not.toBe(d.mediaId);
  });
});

describe("building and checking", () => {
  it("turns a draft into a manifest the player's validator accepts", () => {
    const d = draftWithOne();
    const result = check(d, video, NOW);
    expect(result.ok).toBe(true);
    const direct = validateManifest(buildManifest(d, video));
    expect(direct.ok && direct.manifest.interactions[0]).toMatchObject({ id: "read-the-docs", start: 1000, end: 8000, trigger: "paused", action: { type: "open_url", url: "https://example.org/docs" } });
    expect(direct.ok && direct.manifest.reference).toEqual(video);
    expect(direct.ok && direct.manifest.expires).toBe("2027-11-29T00:00:00Z");
  });

  it("writes each kind of action with only its own fields", () => {
    const d = draftWithOne();
    const i = d.interactions[0]!;
    Object.assign(i, { text: "npm i rimp", title: "About", body: "Hello", to: 16000 });
    const action = () => (buildManifest(d, video) as { interactions: { action: unknown }[] }).interactions[0]!.action;
    i.type = "copy_text";
    expect(action()).toEqual({ type: "copy_text", text: "npm i rimp" });
    i.type = "show_info";
    expect(action()).toEqual({ type: "show_info", title: "About", body: "Hello" });
    i.type = "seek";
    expect(action()).toEqual({ type: "seek", to: 16000 });
    expect(check(d, video, NOW).ok).toBe(true);
  });

  it("names the interaction and the field at fault", () => {
    const d = draftWithOne();
    const second = addInteraction(d, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 9000, video.durationMs);
    second.url = "http://example.org/"; // not https
    const result = check(d, video, NOW);
    expect(result).toMatchObject({ ok: false, fault: { key: second.key, field: "action.url" } });

    second.url = "https://example.org/";
    second.label = "  ";
    expect(check(d, video, NOW)).toMatchObject({ ok: false, fault: { key: second.key, field: "label" } });

    second.label = "Second";
    second.end = second.start; // an empty interval
    expect(check(d, video, NOW)).toMatchObject({ ok: false, fault: { key: second.key } });

    second.end = 30000;
    expect(check(d, video, NOW)).toMatchObject({ ok: false, fault: { key: second.key, field: "end" } });
  });

  it("names faults in the manifest's own settings", () => {
    const d = draftWithOne();
    expect(check(d, null, NOW)).toMatchObject({ ok: false, fault: { key: null, field: "video" } });
    d.publisher = "";
    expect(check(d, video, NOW)).toMatchObject({ ok: false, fault: { key: null, field: "publisher" } });
    d.publisher = "Not A Domain";
    expect(check(d, video, NOW)).toMatchObject({ ok: false, fault: { key: null, field: "publisher" } });
    d.publisher = "example.org";
    d.expires = "2026-01-01";
    expect(check(d, video, NOW)).toMatchObject({ ok: false, fault: { key: null, field: "expires" } });
    d.expires = "2027-01-01";
    d.revision = 0;
    expect(check(d, video, NOW)).toMatchObject({ ok: false, fault: { key: null, field: "revision" } });
  });

  it("refuses two interactions with one ID", () => {
    const d = draftWithOne();
    const second = addInteraction(d, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 9000, video.durationMs);
    second.url = "https://example.org/";
    second.id = d.interactions[0]!.id;
    expect(check(d, video, NOW).ok).toBe(false);
  });

  it("accepts an upper-case publisher by lower-casing it", () => {
    const d = draftWithOne();
    d.publisher = " Example.ORG ";
    const result = check(d, video, NOW);
    expect(result.ok && result.manifest.publisher).toBe("example.org");
  });
});

describe("IDs", () => {
  it("makes an ID from a label", () => {
    expect(slug("Read the Docs!")).toBe("read-the-docs");
    expect(slug("  ")).toBe("interaction");
    expect(slug("Über cool")).toBe("uber-cool");
  });
  it("keeps IDs unique", () => {
    expect(uniqueId("a", [])).toBe("a");
    expect(uniqueId("a", ["a", "a-2"])).toBe("a-3");
  });
  it("follows the label until the author types an ID", () => {
    const d = draftWithOne();
    const i = d.interactions[0]!;
    setLabel(d, i, "Open site");
    expect(i.id).toBe("open-site");
    i.id = "mine";
    i.idFollowsLabel = false;
    setLabel(d, i, "Changed");
    expect(i.id).toBe("mine");
    const other = addInteraction(d, { x: 0, y: 0, w: 0.1, h: 0.1 }, 0, video.durationMs);
    setLabel(d, other, "mine");
    expect(other.id).toBe("mine-2");
  });
});

describe("a new interaction", () => {
  it("starts at the current time and stays inside the video", () => {
    const d = newDraft();
    const a = addInteraction(d, { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 5000.4, video.durationMs);
    expect([a.start, a.end]).toEqual([5000, 8000]);
    const b = addInteraction(d, { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 23500, video.durationMs);
    expect([b.start, b.end]).toEqual([23500, 24000]);
    const c = addInteraction(d, { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 24000, video.durationMs);
    expect(c.start).toBeLessThan(c.end);
    expect(inTimeOrder(d.interactions).map((i) => i.start)).toEqual([5000, 23500, 23999]);
  });
});

describe("regions", () => {
  it("are made from two corners in any order and kept inside the picture", () => {
    expect(regionFromCorners(0.5, 0.6, 0.2, 0.1)).toEqual({ x: 0.2, y: 0.1, w: 0.3, h: 0.5 });
    expect(regionFromCorners(-0.2, -0.1, 1.4, 0.5)).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
  });
  it("move without leaving the picture or changing size", () => {
    const r = { x: 0.7, y: 0.1, w: 0.2, h: 0.2 };
    expect(moveRegion(r, 0.5, -0.5)).toEqual({ x: 0.8, y: 0, w: 0.2, h: 0.2 });
    expect(moveRegion(r, -0.1, 0.1)).toEqual({ x: 0.6, y: 0.2, w: 0.2, h: 0.2 });
  });
  it("resize by the dragged edges only, never thinner than the minimum", () => {
    const r = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    expect(resizeRegion(r, { right: true, bottom: true }, 0.9, 0.7)).toEqual({ x: 0.2, y: 0.2, w: 0.7, h: 0.5 });
    expect(resizeRegion(r, { left: true, top: true }, 0.1, 0.3)).toEqual({ x: 0.1, y: 0.3, w: 0.5, h: 0.3 });
    expect(resizeRegion(r, { right: true }, 0, 0.9)).toEqual({ x: 0.2, y: 0.2, w: 0.01, h: 0.4 });
    expect(resizeRegion(r, { right: true, bottom: true }, 2, 2)).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 });
  });
  it("always normalise to something the validator accepts", () => {
    for (const r of [{ x: 0.99999, y: 0.99999, w: 0.5, h: 0.5 }, { x: -1, y: 2, w: 0, h: 0 }, { x: 0.33333333, y: 0.66666666, w: 0.33333333, h: 0.33333334 }]) {
      const n = normalizeRegion(r);
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.w).toBeGreaterThan(0);
      expect(n.h).toBeGreaterThan(0);
      expect(n.x + n.w).toBeLessThanOrEqual(1);
      expect(n.y + n.h).toBeLessThanOrEqual(1);
    }
  });
});

describe("times", () => {
  it("are shown in seconds and stored in milliseconds", () => {
    expect(formatSeconds(8000)).toBe("8");
    expect(formatSeconds(1250)).toBe("1.25");
    expect(formatSeconds(0)).toBe("0");
    expect(formatSeconds(10)).toBe("0.01");
    expect(parseSeconds("1.25")).toBe(1250);
    expect(parseSeconds(" 8 ")).toBe(8000);
    expect(parseSeconds(".5")).toBe(500);
    expect(parseSeconds("1.0004")).toBe(1000);
    expect(parseSeconds("abc")).toBeNull();
    expect(parseSeconds("-1")).toBeNull();
    expect(parseSeconds("")).toBeNull();
  });
});

describe("opening earlier work", () => {
  it("round-trips a manifest through a draft", () => {
    const d = draftWithOne();
    const second = addInteraction(d, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 9000, video.durationMs);
    Object.assign(second, { type: "show_info", title: "About", body: "Hello" });
    const manifest = buildManifest(d, video);
    const back = draftFromManifest(manifest);
    expect(back).not.toBeNull();
    expect(buildManifest(back!, video)).toEqual(manifest);
    expect(back!.interactions.every((i) => !i.idFollowsLabel)).toBe(true);
  });
  it("refuses what is not a manifest", () => {
    expect(draftFromManifest({ hello: 1 })).toBeNull();
    expect(draftFromManifest(null)).toBeNull();
  });
  it("reads the manifest out of an envelope", () => {
    const manifest = buildManifest(draftWithOne(), video);
    const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    expect(manifestInEnvelope(`${part({ alg: "EdDSA" })}.${part({ manifest })}.c2ln\n`)).toEqual(manifest);
    expect(manifestInEnvelope("not an envelope")).toBeNull();
    expect(manifestInEnvelope("a.!!!.c")).toBeNull();
  });
});

describe("what a host is given", () => {
  it("is a trust policy entry the policy parser's shape", () => {
    expect(JSON.parse(trustPolicyEntry("example.org", "k1", "abc", "https://r.example"))).toEqual({ publishers: { "example.org": { keys: [{ kid: "k1", publicKey: "abc" }], registries: ["https://r.example"] } } });
    expect(JSON.parse(trustPolicyEntry("example.org", "k1", "abc", "")).publishers["example.org"].registries).toEqual([]);
  });
  it("names files after the video", () => {
    expect(fileStem("My Trailer (final).mp4")).toBe("my-trailer-final");
  });
});
