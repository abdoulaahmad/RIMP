import { describe, expect, it } from "vitest";
import { contentRect, mapRegion } from "../src/index.ts";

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
