import { readdirSync, readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { manifestSchema, type Fixture } from "../src/index.ts";

const dir = (name: string) => new URL(`../fixtures/${name}/`, import.meta.url);
const load = (name: string) =>
  readdirSync(dir(name))
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f, JSON.parse(readFileSync(new URL(f, dir(name)), "utf8")) as Fixture] as const);

const validate = new Ajv2020({ allErrors: true }).compile(manifestSchema);

describe("manifest schema (FR-3, NFR-11)", () => {
  it("compiles", () => expect(typeof validate).toBe("function"));

  it.each(load("valid"))("accepts valid/%s", (_file, fixture) => {
    expect(fixture.expect.accepted).toBe(true);
    expect(validate(fixture.manifest), JSON.stringify(validate.errors)).toBe(true);
  });

  it("has fixtures with a description and an expectation", () => {
    const all = [...load("valid"), ...load("invalid")];
    expect(all.length).toBeGreaterThan(40);
    for (const [file, f] of all) {
      expect(f.description, file).toBeTruthy();
      expect(typeof f.expect.accepted, file).toBe("boolean");
      expect("manifest" in f || "text" in f, file).toBe(true);
    }
  });

  // The schema cannot express rules that relate two fields, so it is allowed
  // to accept some invalid fixtures. It must never reject a valid one, and it
  // must reject the purely structural failures listed here.
  it.each(["url-http", "label-too-long", "missing-expires", "revision-zero", "region-string", "unknown-major"])(
    "rejects invalid/%s",
    (name) => {
      const fixture = load("invalid").find(([f]) => f === `${name}.json`)![1];
      expect(validate(fixture.manifest)).toBe(false);
    },
  );
});
