import { describe, expect, it } from "vitest";
import type { Manifest } from "@rimp/spec";
import {
  acceptRevision,
  createActionPolicy,
  isAllowedLink,
  isOwnDomain,
  memoryRevisionStore,
  parseTrustPolicy,
  revisionKey,
  sanitizeClipboardText,
} from "../src/index.ts";

const KEY = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";
const policy = (over: object = {}) => ({
  publishers: { "example.org": { keys: [{ kid: "k1", publicKey: KEY }], registries: ["https://registry.example.org"] } },
  ...over,
});

describe("parseTrustPolicy", () => {
  it("reads a valid policy and applies defaults", () => {
    const r = parseTrustPolicy(policy());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.policy.publishers.get("example.org")!.keys[0]!.publicKey).toHaveLength(32);
    expect(r.policy.allowedDomains).toEqual([]);
    expect(r.policy.cacheLifetimeHours).toBe(24);
  });
  it.each([
    ["nothing", undefined],
    ["no publishers", {}],
    ["an upper-case domain", { publishers: { "Example.org": { keys: [] } } }],
    ["a short key", policy({ publishers: { "example.org": { keys: [{ kid: "k1", publicKey: "AAAA" }] } } })],
    ["a key without a kid", policy({ publishers: { "example.org": { keys: [{ publicKey: KEY }] } } })],
    ["a repeated kid", policy({ publishers: { "example.org": { keys: [{ kid: "k1", publicKey: KEY }, { kid: "k1", publicKey: KEY }] } } })],
    ["an http registry", policy({ publishers: { "example.org": { keys: [], registries: ["http://registry.example.org"] } } })],
    ["a bad allowed domain", policy({ allowedDomains: ["https://x.test"] })],
  ])("refuses a policy with %s", (_name, value) => expect(parseTrustPolicy(value).ok).toBe(false));
});

describe("link rule (FR-10)", () => {
  it.each([
    ["https://example.org/download", true],
    ["https://docs.example.org/a?b=c#d", true],
    ["https://a.b.example.org/", true],
    ["https://EXAMPLE.org/", true], // hosts are case-insensitive
    ["https://example.org:8443/", true],
    ["https://example.org.evil.test/", false],
    ["https://notexample.org/", false],
    ["https://evil.test/example.org", false],
    ["https://evil.test/?u=https://example.org", false],
    ["https://example.org@evil.test/", false],
    ["https://example.org./", false],
    ["http://example.org/", false],
    ["javascript:alert(1)", false],
    ["data:text/html,hi", false],
    ["//example.org/", false],
    ["not a url", false],
  ])("%s -> %s", (url, expected) => expect(isAllowedLink(url, "example.org", [])).toBe(expected));

  it("allows a listed domain by exact match only", () => {
    expect(isAllowedLink("https://github.com/x", "example.org", ["github.com"])).toBe(true);
    expect(isAllowedLink("https://gist.github.com/x", "example.org", ["github.com"])).toBe(false);
  });
  it("knows a subdomain from a look-alike", () => {
    expect(isOwnDomain("docs.example.org", "example.org")).toBe(true);
    expect(isOwnDomain("docsexample.org", "example.org")).toBe(false);
  });
});

describe("clipboard rule (FR-11)", () => {
  it("leaves ordinary text alone, including tabs and inner newlines", () => {
    expect(sanitizeClipboardText("npm install x\n\tnpm test")).toBe("npm install x\n\tnpm test");
    expect(sanitizeClipboardText("قرآن — 日本語 — émoji 👩‍💻")).toBe("قرآن — 日本語 — émoji 👩‍💻");
  });
  it("removes control characters", () => {
    expect(sanitizeClipboardText("ls\u0007 \u001b[2K\u0000 -la\u007f\u0085")).toBe("ls [2K -la");
  });
  it("removes bidirectional overrides, isolates and marks", () => {
    expect(sanitizeClipboardText("safe\u202e\u2066gpj.exe\u2069\u202c\u200f\u061c")).toBe("safegpj.exe");
  });
  it("never ends in a line break, so a pasted command does not run by itself", () => {
    expect(sanitizeClipboardText("rm -rf ~\n")).toBe("rm -rf ~");
    expect(sanitizeClipboardText("a\r\nb\r\n\r\n")).toBe("a\nb");
    expect(sanitizeClipboardText("a\u2028")).toBe("a");
  });
  it("is stable when applied twice", () => {
    const once = sanitizeClipboardText("a\u202e\r\n\r");
    expect(sanitizeClipboardText(once)).toBe(once);
  });
});

describe("createActionPolicy", () => {
  const manifest = { publisher: "example.org" } as Manifest;
  const rules = createActionPolicy({ allowedDomains: ["github.com"] });
  it("blocks a link off the publisher's domain and passes one on it", () => {
    expect(rules({ type: "open_url", url: "https://evil.test/" }, manifest).allowed).toBe(false);
    expect(rules({ type: "open_url", url: "https://docs.example.org/" }, manifest)).toEqual({ allowed: true });
    expect(rules({ type: "open_url", url: "https://github.com/x" }, manifest)).toEqual({ allowed: true });
  });
  it("replaces copied text with its safe form", () => {
    expect(rules({ type: "copy_text", text: "ls\u202e\n" }, manifest)).toEqual({ allowed: true, action: { type: "copy_text", text: "ls" } });
  });
  it("blocks text that is empty once cleaned", () => {
    expect(rules({ type: "copy_text", text: "\u202e\n" }, manifest).allowed).toBe(false);
  });
  it("passes information panels and seeks", () => {
    expect(rules({ type: "seek", to: 0 }, manifest)).toEqual({ allowed: true });
    expect(rules({ type: "show_info", title: "t", body: "b" }, manifest)).toEqual({ allowed: true });
  });
});

describe("revision memory (FR-12)", () => {
  const key = revisionKey("example.org", "urn:uuid:3f6c1c1e-0000-4000-8000-000000000000");
  it("accepts the first revision seen, equal and higher ones, and refuses lower ones", async () => {
    const store = memoryRevisionStore();
    expect(await acceptRevision(store, key, 2)).toBe(true);
    expect(await acceptRevision(store, key, 2)).toBe(true);
    expect(await acceptRevision(store, key, 1)).toBe(false);
    expect(await acceptRevision(store, key, 5)).toBe(true);
    expect(await acceptRevision(store, key, 4)).toBe(false);
    expect(await store.get(key)).toBe(5);
  });
  it("keeps publishers and media apart", async () => {
    const store = memoryRevisionStore();
    await acceptRevision(store, key, 9);
    expect(await acceptRevision(store, revisionKey("other.test", "urn:uuid:3f6c1c1e-0000-4000-8000-000000000000"), 1)).toBe(true);
  });
});
