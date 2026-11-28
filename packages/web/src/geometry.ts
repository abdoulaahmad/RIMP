import type { Region } from "@rimp/spec";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the picture sits inside a video element's box. A video element keeps
 * the picture's aspect ratio and centres it (object-fit: contain, the default),
 * leaving bars on two sides when the box has a different shape.
 */
export function contentRect(boxWidth: number, boxHeight: number, videoWidth: number, videoHeight: number): Rect {
  if (!(boxWidth > 0 && boxHeight > 0)) return { x: 0, y: 0, width: 0, height: 0 };
  if (!(videoWidth > 0 && videoHeight > 0)) return { x: 0, y: 0, width: boxWidth, height: boxHeight };
  const scale = Math.min(boxWidth / videoWidth, boxHeight / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return { x: (boxWidth - width) / 2, y: (boxHeight - height) / 2, width, height };
}

/** A region in fractions of the picture, as pixels inside the element's box. */
export function mapRegion(region: Region, content: Rect): Rect {
  return {
    x: content.x + region.x * content.width,
    y: content.y + region.y * content.height,
    width: region.w * content.width,
    height: region.h * content.height,
  };
}
