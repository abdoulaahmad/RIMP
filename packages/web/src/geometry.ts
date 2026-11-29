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

/** A box in pixels of a frame: left and top inside, right and bottom outside. */
export interface FrameBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where the reference frame lies inside a received frame.
 *
 * Regions are fractions of the reference frame, black margins and all. A
 * black border found in a received frame may have been added by the copy, or
 * may belong to the original, which is common: a phone recording set on a
 * black background, a terminal with nothing below it. The two are told apart
 * by shape:
 *
 *   - The received frame has the reference's shape: nothing was added, and
 *     the reference frame is the whole received frame.
 *   - It has another shape: the copy was padded. If the visible picture lies
 *     within a centred frame of the reference's shape, that frame is it.
 *   - Otherwise (padding off centre, or a cropped copy) the visible picture
 *     is the best that can be said, and is right only when the original had
 *     no black margins of its own.
 */
export function referenceFrameBox(frameWidth: number, frameHeight: number, visible: FrameBox, referenceWidth: number, referenceHeight: number): FrameBox {
  const whole = { left: 0, top: 0, right: frameWidth, bottom: frameHeight };
  if (!(frameWidth > 0 && frameHeight > 0 && referenceWidth > 0 && referenceHeight > 0)) return visible;
  const shape = referenceWidth / referenceHeight;
  // Encoders round sizes to even numbers, so shapes that differ by a pixel or two are the same shape.
  const slack = Math.max(2 / frameWidth, 2 / frameHeight) * Math.max(shape, 1 / shape) + 0.005;
  if (Math.abs(frameWidth / frameHeight / shape - 1) <= slack) return whole;
  const scale = Math.min(frameWidth / referenceWidth, frameHeight / referenceHeight);
  const width = referenceWidth * scale;
  const height = referenceHeight * scale;
  const centred = { left: (frameWidth - width) / 2, top: (frameHeight - height) / 2, right: (frameWidth + width) / 2, bottom: (frameHeight + height) / 2 };
  const within = visible.left >= centred.left - 2 && visible.top >= centred.top - 2 && visible.right <= centred.right + 2 && visible.bottom <= centred.bottom + 2;
  return within ? centred : visible;
}
