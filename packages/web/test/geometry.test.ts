import { describe, expect, it } from "vitest";
import { contentRect, mapRegion, referenceFrameBox } from "../src/index.ts";

describe("contentRect (FR-4)", () => {
  it("fills the box when the shapes match", () => {
    expect(contentRect(640, 360, 1920, 1080)).toEqual({ x: 0, y: 0, width: 640, height: 360 });
  });
  it("leaves bars at the sides for a narrow picture in a wide box", () => {
    expect(contentRect(800, 400, 400, 400)).toEqual({ x: 200, y: 0, width: 400, height: 400 });
  });
  it("leaves bars above and below for a wide picture in a tall box", () => {
    expect(contentRect(400, 800, 1600, 900)).toEqual({ x: 0, y: 287.5, width: 400, height: 225 });
  });
  it("uses the whole box until the picture size is known", () => {
    expect(contentRect(640, 360, 0, 0)).toEqual({ x: 0, y: 0, width: 640, height: 360 });
  });
  it("is empty for an element with no size", () => {
    expect(contentRect(0, 0, 1920, 1080)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe("mapRegion", () => {
  it("places a region inside the picture, not the box", () => {
    const content = contentRect(800, 400, 400, 400);
    expect(mapRegion({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, content)).toEqual({ x: 300, y: 200, width: 200, height: 100 });
  });
});

describe("referenceFrameBox (FR-23)", () => {
  const whole = (w: number, h: number) => ({ left: 0, top: 0, right: w, bottom: h });

  it("is the whole frame when the copy has the reference's shape, whatever black the original has", () => {
    // A 360 x 640 recording whose picture stops short of the top and bottom: its own margins, not a copy's.
    expect(referenceFrameBox(360, 640, { left: 0, top: 38, right: 360, bottom: 552 }, 360, 640)).toEqual(whole(360, 640));
    // The same, shrunk, with sizes rounded to even numbers.
    expect(referenceFrameBox(202, 360, { left: 0, top: 21, right: 202, bottom: 310 }, 360, 640)).toEqual(whole(202, 360));
    expect(referenceFrameBox(426, 240, whole(426, 240), 1280, 720)).toEqual(whole(426, 240));
  });

  it("is the centred frame of the reference's shape when the copy was padded", () => {
    // 1280 x 720 padded to a square: bars above and below.
    expect(referenceFrameBox(640, 640, { left: 0, top: 140, right: 640, bottom: 500 }, 1280, 720)).toEqual({ left: 0, top: 140, right: 640, bottom: 500 });
    // The original has margins of its own as well: the visible picture is smaller than the frame it sits in.
    expect(referenceFrameBox(640, 640, { left: 140, top: 38, right: 500, bottom: 552 }, 360, 640)).toEqual({ left: 140, top: 0, right: 500, bottom: 640 });
  });

  it("falls back to the visible picture when the padding is off centre", () => {
    const visible = { left: 0, top: 0, right: 640, bottom: 360 };
    expect(referenceFrameBox(640, 640, visible, 1280, 720)).toEqual(visible);
  });

  it("returns the visible picture when sizes are unknown", () => {
    const visible = { left: 1, top: 2, right: 3, bottom: 4 };
    expect(referenceFrameBox(0, 0, visible, 1280, 720)).toEqual(visible);
    expect(referenceFrameBox(640, 360, visible, 0, 0)).toEqual(visible);
  });
});
