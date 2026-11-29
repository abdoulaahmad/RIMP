import { describe, expect, it } from "vitest";
import {
  BarDetector,
  coverage,
  cropAndResample,
  describeFrame,
  hammingDistance,
  lumaFrame,
  parseFingerprint,
  serializeFingerprint,
  spreadTimes,
  unseenSpans,
  summarizeFingerprint,
  type Descriptor,
  type Frame,
} from "../src/index.ts";
import { drawPattern, drawScreen } from "./patterns.ts";

const picture = (w: number, h: number, pattern = "bars"): Frame => lumaFrame(drawPattern(pattern, w, h), w, h, 3);
const screen = (w: number, h: number): Frame => lumaFrame(drawScreen(w, h), w, h, 3);

/** Put a picture inside a black frame. */
function pad(inner: Frame, width: number, height: number, left: number, top: number, barLevel = 0): Frame {
  const luma = new Uint8Array(width * height).fill(barLevel);
  for (let y = 0; y < inner.height; y++) luma.set(inner.luma.subarray(y * inner.width, (y + 1) * inner.width), (top + y) * width + left);
  return { luma, width, height };
}

const detect = (...frames: Frame[]) => {
  const d = new BarDetector();
  frames.forEach((f) => d.add(f));
  return d.box()!;
};

describe("lumaFrame", () => {
  it("uses integer weights that sum to 256", () => {
    const f = lumaFrame(Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]), 3, 1);
    expect([...f.luma]).toEqual([255, 0, 77]);
  });
});

describe("black bars (FR-16)", () => {
  const inner = picture(640, 360);

  it("finds the picture exactly inside bars above and below", () => {
    expect(detect(pad(inner, 640, 640, 0, 140))).toEqual({ left: 0, top: 140, right: 640, bottom: 500 });
  });

  it("finds it inside bars at the sides, and with bars that are not quite black", () => {
    expect(detect(pad(inner, 1000, 360, 180, 0))).toEqual({ left: 180, top: 0, right: 820, bottom: 360 });
    expect(detect(pad(inner, 640, 640, 0, 140, 18))).toEqual({ left: 0, top: 140, right: 640, bottom: 500 });
  });

  it("gives the whole frame when there are no bars", () => {
    expect(detect(inner)).toEqual({ left: 0, top: 0, right: 640, bottom: 360 });
  });

  it("does not mistake a dark scene for a bar when another frame is bright there", () => {
    const dark = { ...inner, luma: new Uint8Array(inner.luma.length) };
    expect(detect(dark, inner)).toEqual({ left: 0, top: 0, right: 640, bottom: 360 });
    expect(detect(dark)).toEqual({ left: 0, top: 0, right: 640, bottom: 360 }); // nothing but black: leave it alone
  });

  it("ignores a dark sliver thinner than 1% of the frame", () => {
    expect(detect(pad(picture(636, 360), 640, 360, 4, 0))).toEqual({ left: 0, top: 0, right: 640, bottom: 360 });
  });

  it("hashes a padded copy the same as the plain picture", () => {
    const plain = describeFrame(inner);
    const padded = pad(inner, 640, 640, 0, 140);
    expect(hammingDistance(describeFrame(padded, detect(padded)).hash, plain.hash)).toBe(0);
    // Without bar removal the hash is far away, which is why the step exists.
    expect(hammingDistance(describeFrame(padded).hash, plain.hash)).toBeGreaterThan(31);
  });

  it("tolerates a box that is off by 0.25%, and suffers when it is off by more (the precision in the design)", () => {
    const big = screen(1280, 720);
    const padded = pad(big, 1280, 1280, 0, 280);
    const exact = describeFrame(big).hash;
    // The box is too tall by `px` rows of black at the top and bottom.
    const off = (px: number) => hammingDistance(describeFrame(padded, { left: 0, top: 280 - px, right: 1280, bottom: 1000 + px }).hash, exact);
    console.log("bar error, bits off:", { "0.25%": off(2), "1%": off(7), "3%": off(22), "10%": off(72) });
    expect(off(0)).toBe(0);
    expect(off(2)).toBeLessThanOrEqual(16); // 0.25%: well inside the match limit of 31
    expect(off(22)).toBeGreaterThan(31); // 3%: no longer a match
  });
});

describe("cropAndResample", () => {
  const flat = (w: number, h: number, v: number): Frame => ({ luma: new Uint8Array(w * h).fill(v), width: w, height: h });
  it("always produces a 256 x 256 picture", () => {
    expect(cropAndResample(picture(1080, 2424))).toHaveLength(256 * 256);
    expect(cropAndResample(picture(100, 80))).toHaveLength(256 * 256);
  });
  it("keeps a flat picture flat at any size, larger or smaller than the target", () => {
    for (const [w, h] of [[1000, 300], [256, 256], [100, 513], [7, 3]] as const) {
      const out = cropAndResample(flat(w, h, 7));
      expect(Math.min(...out)).toBeCloseTo(7, 4);
      expect(Math.max(...out)).toBeCloseTo(7, 4);
    }
  });
  it("averages by area: a half-black, half-white picture keeps its mean and its edge", () => {
    const f = flat(300, 10, 0);
    for (let y = 0; y < 10; y++) f.luma.fill(255, y * 300 + 150, (y + 1) * 300);
    const out = cropAndResample(f);
    expect(out[0]).toBe(0);
    expect(out[255]).toBe(255);
    expect(out.reduce((a, v) => a + v, 0) / out.length).toBeCloseTo(127.5, 3);
  });
  it("leaves a picture already at the target size unchanged", () => {
    const f = picture(256, 256);
    expect([...cropAndResample(f)]).toEqual([...f.luma]);
  });
  it("rejects a box outside the frame", () => {
    expect(() => cropAndResample(picture(10, 10), { left: 0, top: 0, right: 11, bottom: 10 })).toThrow(RangeError);
  });
});

describe("resolution independence (FR-15)", () => {
  it("hashes the same screen at four sizes within a few bits", () => {
    const sizes: [number, number][] = [[1920, 1080], [1280, 720], [640, 360], [286, 161]];
    const hashes = sizes.map(([w, h]) => describeFrame(screen(w, h)));
    const distances = hashes.slice(1).map((d) => hammingDistance(hashes[0]!.hash, d.hash));
    console.log("distance from 1920x1080 at 1280, 640, 286 wide:", distances, "quality:", hashes.map((d) => d.quality));
    for (const d of distances) expect(d).toBeLessThanOrEqual(16);
    expect(hashes[0]!.quality).toBeGreaterThanOrEqual(50);
  });

  it("keeps different screens far apart", () => {
    const a = describeFrame(screen(1280, 720)).hash;
    const b = describeFrame(picture(1280, 720, "bars")).hash;
    expect(hammingDistance(a, b)).toBeGreaterThan(80);
  });
});

describe("fingerprint block (FR-18)", () => {
  const records: Descriptor[] = [0, 500, 730, 1000].map((timeMs, n) => ({
    hash: Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n) & 0xff),
    timeMs,
    quality: 60 + n,
  }));

  it("has the documented layout", () => {
    const block = serializeFingerprint(records);
    expect(block.length).toBe(12 + 4 * 37);
    expect(new TextDecoder().decode(block.subarray(0, 4))).toBe("RFP1");
    expect([...block.subarray(4, 12)]).toEqual([1, 0, 0, 0, 4, 0, 0, 0]);
    expect([...block.subarray(12 + 37 + 32, 12 + 37 + 37)]).toEqual([0xf4, 0x01, 0, 0, 61]); // 500 ms, quality 61
  });

  it("round-trips", () => {
    const parsed = parseFingerprint(serializeFingerprint(records))!;
    expect(parsed.map((r) => [r.timeMs, r.quality, [...r.hash]])).toEqual(records.map((r) => [r.timeMs, r.quality, [...r.hash]]));
    expect(parseFingerprint(serializeFingerprint([]))).toEqual([]);
  });

  it("refuses records out of order or out of range", () => {
    expect(() => serializeFingerprint([records[1]!, records[0]!])).toThrow();
    expect(() => serializeFingerprint([{ ...records[0]!, quality: 101 }])).toThrow();
    expect(() => serializeFingerprint([{ ...records[0]!, hash: new Uint8Array(31) }])).toThrow();
  });

  it("refuses malformed blocks", () => {
    const good = serializeFingerprint(records);
    const change = (at: number, value: number) => {
      const copy = good.slice();
      copy[at] = value;
      return copy;
    };
    expect(parseFingerprint(good.subarray(0, good.length - 1))).toBeNull();
    expect(parseFingerprint(change(0, 0x58))).toBeNull(); // magic
    expect(parseFingerprint(change(4, 2))).toBeNull(); // algorithm
    expect(parseFingerprint(change(5, 1))).toBeNull(); // reserved
    expect(parseFingerprint(change(8, 5))).toBeNull(); // count does not match length
    expect(parseFingerprint(change(12 + 36, 200))).toBeNull(); // quality
    expect(parseFingerprint(new Uint8Array(3))).toBeNull();
  });

  it("summarises with a SHA-256 digest that changes with any byte", async () => {
    const block = serializeFingerprint(records);
    const summary = await summarizeFingerprint(block);
    expect(summary.algorithm).toBe("pdq-256");
    expect(summary.count).toBe(4);
    expect(summary.sha256).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const other = block.slice();
    other[20]! ^= 1;
    expect((await summarizeFingerprint(other)).sha256).not.toBe(summary.sha256);
  });
});

describe("coverage (FR-17)", () => {
  const at = (timeMs: number): Descriptor => ({ hash: new Uint8Array(32), timeMs, quality: 80 });
  it("reports the share of the grid with no usable descriptor", () => {
    expect(coverage([at(0), at(500), at(1500)], 2000, 500)).toEqual({ slots: 4, usable: 3, uncovered: 0.25 });
  });
  it("does not count scene-change samples that are off the grid", () => {
    expect(coverage([at(0), at(730)], 1000, 500)).toEqual({ slots: 2, usable: 1, uncovered: 0.5 });
  });
});

describe("unseenSpans", () => {
  it("returns the gaps between the parts already seen", () => {
    expect(unseenSpans([[1000, 2500], [5000, 6500]], 9000)).toEqual([[0, 1000], [2500, 5000], [6500, 9000]]);
    expect(unseenSpans([[0, 9000]], 9000)).toEqual([]);
  });
  it("keeps to a budget by taking the middle of each gap", () => {
    const spans = unseenSpans([[40_000, 41_000]], 100_000, 9900);
    expect(spans).toEqual([[18_000, 22_000], [67_550, 73_450]]);
    expect(spans.reduce((sum, [a, b]) => sum + b - a, 0)).toBe(9900);
  });
});

describe("spreadTimes", () => {
  it("spreads samples through the middle of equal parts", () => {
    expect(spreadTimes(12000, 4)).toEqual([1500, 4500, 7500, 10500]);
  });
});
