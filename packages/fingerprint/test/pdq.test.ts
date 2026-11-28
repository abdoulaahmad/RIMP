import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hammingDistance, lumaFromRgb, pdqFromLuma, toHex } from "../src/pdq.ts";
import { drawPattern } from "./patterns.ts";

interface Vector { pattern: string; width: number; height: number; hash: string; quality: number }
const { vectors } = JSON.parse(readFileSync(new URL("./pdq-vectors.json", import.meta.url), "utf8")) as { vectors: Vector[] };
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));

const hash = (v: Vector) => pdqFromLuma(lumaFromRgb(drawPattern(v.pattern, v.width, v.height), v.width, v.height), v.height, v.width);

describe("PDQ against the reference implementation (FR-15, risk R4)", () => {
  // A featureless picture has no signal: its bits come from rounding noise and
  // it is discarded by the quality filter. Only its quality is compared.
  const meaningful = vectors.filter((v) => v.pattern !== "flat");

  it.each(meaningful.map((v) => [`${v.pattern} ${v.width}x${v.height}`, v] as const))("%s", (_name, v) => {
    const result = hash(v);
    expect(toHex(result.hash)).toBe(v.hash);
    expect(result.quality).toBe(v.quality);
  });

  it.each(vectors.filter((v) => v.pattern === "flat").map((v) => [`${v.width}x${v.height}`, v] as const))(
    "flat %s has quality 0",
    (_name, v) => expect(hash(v).quality).toBe(0),
  );
});

describe("hammingDistance", () => {
  it("counts differing bits", () => {
    expect(hammingDistance(fromHex("00ff"), fromHex("00ff"))).toBe(0);
    expect(hammingDistance(fromHex("00ff"), fromHex("ff00"))).toBe(16);
    expect(hammingDistance(fromHex("01"), fromHex("03"))).toBe(1);
  });
});
