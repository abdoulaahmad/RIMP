import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTrustPolicy, verifyEnvelope } from "../src/index.ts";

const demo = (path: string) => readFileSync(new URL(`../../../apps/demo/${path}`, import.meta.url), "utf8");

describe("the committed demo envelope", () => {
  it("verifies against the committed demo trust policy and matches the readable manifest", async () => {
    const policy = parseTrustPolicy(JSON.parse(demo("src/trust-policy.json")));
    expect(policy.ok).toBe(true);
    if (!policy.ok) return;
    const result = await verifyEnvelope(demo("public/trailer.rimp.jws").trim(), policy.policy);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;
    const readable = JSON.parse(demo("public/trailer.rimp.json"));
    expect(result.manifest).toEqual(readable);
  });
});
