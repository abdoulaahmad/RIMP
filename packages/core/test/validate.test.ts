import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Fixture } from "@rimp/spec";
import { parseManifest, validateManifest } from "../src/index.ts";

const dir = (name: string) => new URL(`../../spec/fixtures/${name}/`, import.meta.url);
const load = (name: string) =>
  readdirSync(dir(name))
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f, JSON.parse(readFileSync(new URL(f, dir(name)), "utf8")) as Fixture] as const);

const run = (f: Fixture) => (f.text !== undefined ? parseManifest(f.text) : parseManifest(JSON.stringify(f.manifest)));

describe("conformance fixtures (FR-3, NFR-8)", () => {
  it.each(load("valid"))("valid/%s", (_file, fixture) => {
    const result = run(fixture);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok || !fixture.expect.accepted) return;
    expect(result.manifest.interactions.map((i) => i.id)).toEqual(fixture.expect.interactions);
    expect(result.skipped.map((s) => s.id)).toEqual(fixture.expect.skipped);
  });

  it.each(load("invalid"))("invalid/%s", (_file, fixture) => {
    const result = run(fixture);
    expect(result.ok).toBe(false);
    if (result.ok || fixture.expect.accepted) return;
    expect(result.error.code).toBe(fixture.expect.code);
  });
});

describe("validateManifest", () => {
  const good = () => load("valid").find(([f]) => f === "unknown-minor-and-fields.json")![1].manifest;

  it("drops unknown fields from the result", () => {
    const result = validateManifest(good());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.manifest).sort()).toEqual(
      ["expires", "interactions", "mediaId", "publisher", "reference", "revision", "version"],
    );
    expect(result.manifest.interactions[0]).not.toHaveProperty("style");
    expect(result.manifest.interactions[0]!.action).toEqual({ type: "open_url", url: "https://example.org/download" });
  });

  it("reports where the problem is", () => {
    const m = good() as { interactions: { region: { w: number } }[] };
    m.interactions[0]!.region.w = 2;
    const result = validateManifest(m);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.path).toBe("interactions[0].region.w");
  });

  it("says why an interaction was skipped", () => {
    const result = validateManifest(load("valid").find(([f]) => f === "unknown-action-skipped.json")![1].manifest);
    expect(result.ok && result.skipped).toEqual([{ id: "buy", reason: "unknown_action" }]);
  });

  it.each([null, undefined, 5, "text", []])("rejects %j without throwing", (value) => {
    expect(validateManifest(value).ok).toBe(false);
  });
});

describe("parser limits (NFR-8)", () => {
  it("does not count brackets inside strings as nesting", () => {
    const m = load("valid").find(([f]) => f === "minimal.json")![1].manifest as { interactions: { label: string }[] };
    m.interactions[0]!.label = '[[[[[[[[[[ "{{{{{{{{{{';
    expect(parseManifest(JSON.stringify(m)).ok).toBe(true);
  });

  it("counts size in bytes, not characters", () => {
    const m = load("valid").find(([f]) => f === "minimal.json")![1].manifest as Record<string, unknown>;
    m.padding = "é".repeat(140 * 1024); // 140 K characters, 280 KB
    const result = parseManifest(JSON.stringify(m));
    expect(!result.ok && result.error.code).toBe("too_large");
  });

  it("accepts 200 interactions", () => {
    const m = load("valid").find(([f]) => f === "minimal.json")![1].manifest as { interactions: { id: string }[] };
    const first = m.interactions[0]!;
    m.interactions = Array.from({ length: 200 }, (_, n) => ({ ...first, id: `i${n}` }));
    const result = parseManifest(JSON.stringify(m));
    expect(result.ok && result.manifest.interactions.length).toBe(200);
  });
});
