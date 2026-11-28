/**
 * From a decoded frame to the picture PDQ is run on.
 *
 * Every step up to the hash uses integer arithmetic or a plain average, so
 * two implementations given the same pixels produce the same input for PDQ.
 * Browsers' own image scaling is never used, because browsers scale differently.
 */
import { pdqFromLuma, type PdqResult } from "./pdq.ts";

export interface Frame {
  /** One luminance byte per pixel, row by row. */
  luma: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
}

/** The part of a frame that holds picture, in pixels. `right` and `bottom` are exclusive. */
export interface ContentBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Rows and columns whose brightest pixel is at or below this are treated as black bar. */
export const BAR_LUMA = 24;
/** A bar thinner than this share of the frame is treated as picture. */
export const MIN_BAR_SHARE = 0.01;
/** Every frame is resampled to a square of this size before hashing. */
export const WORK_SIZE = 256;

/** Luminance from RGBA (4 bytes per pixel) or RGB (3): (77 R + 150 G + 29 B + 128) >> 8. */
export function lumaFrame(pixels: Uint8ClampedArray | Uint8Array, width: number, height: number, bytesPerPixel: 3 | 4 = 4): Frame {
  const luma = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += bytesPerPixel) {
    luma[i] = (77 * pixels[p]! + 150 * pixels[p + 1]! + 29 * pixels[p + 2]! + 128) >> 8;
  }
  return { luma, width, height };
}

/**
 * Finds black bars from several frames of one video. A single frame is not
 * enough: a dark scene looks like one large bar. A row or column counts as
 * picture if it is bright in any frame seen.
 */
export class BarDetector {
  private rows: Uint8Array | null = null;
  private cols: Uint8Array | null = null;

  add(frame: Frame): void {
    const { luma, width, height } = frame;
    if (!this.rows || !this.cols || this.rows.length !== height || this.cols.length !== width) {
      this.rows = new Uint8Array(height);
      this.cols = new Uint8Array(width);
    }
    const rows = this.rows;
    const cols = this.cols;
    for (let y = 0, i = 0; y < height; y++) {
      let peak = rows[y]!;
      for (let x = 0; x < width; x++, i++) {
        const v = luma[i]!;
        if (v > peak) peak = v;
        if (v > cols[x]!) cols[x] = v;
      }
      rows[y] = peak;
    }
  }

  /** The content box, or the whole frame when no bars (or nothing but black) were seen. */
  box(): ContentBox | null {
    if (!this.rows || !this.cols) return null;
    const full = { left: 0, top: 0, right: this.cols.length, bottom: this.rows.length };
    const span = (peaks: Uint8Array): [number, number] | null => {
      let first = 0;
      while (first < peaks.length && peaks[first]! <= BAR_LUMA) first++;
      if (first === peaks.length) return null;
      let last = peaks.length - 1;
      while (peaks[last]! <= BAR_LUMA) last--;
      // Ignore slivers: a dark edge a few pixels wide is usually part of the picture.
      if (first < peaks.length * MIN_BAR_SHARE) first = 0;
      if (peaks.length - 1 - last < peaks.length * MIN_BAR_SHARE) last = peaks.length - 1;
      return [first, last + 1];
    };
    const y = span(this.rows);
    const x = span(this.cols);
    if (!x || !y) return full;
    return { left: x[0], top: y[0], right: x[1], bottom: y[1] };
  }
}

/**
 * Cut the content box out of a frame at full resolution and resample it to a
 * fixed WORK_SIZE x WORK_SIZE square by area averaging: each output value is
 * the mean of the source rectangle it covers, with edge pixels weighted by the
 * fraction covered.
 *
 * Every frame reaches PDQ at the same size whatever the video's resolution or
 * shape. Without this, PDQ's own reduction uses a different filter width for
 * each source size, and copies of one video at different resolutions hash
 * further apart than they should.
 */
export function cropAndResample(frame: Frame, box?: ContentBox | null): Float32Array<ArrayBuffer> {
  const b = box ?? { left: 0, top: 0, right: frame.width, bottom: frame.height };
  const width = b.right - b.left;
  const height = b.bottom - b.top;
  if (width < 1 || height < 1 || b.left < 0 || b.top < 0 || b.right > frame.width || b.bottom > frame.height) {
    throw new RangeError("content box is outside the frame");
  }
  const size = WORK_SIZE;

  // Horizontal pass: height x size.
  const spans = coverSpans(width, size);
  const wide = new Float64Array(height * size);
  for (let y = 0; y < height; y++) {
    const row = (b.top + y) * frame.width + b.left;
    for (let j = 0; j < size; j++) {
      const { first, last, firstWeight, lastWeight, total } = spans[j]!;
      let sum = frame.luma[row + first]! * firstWeight;
      for (let x = first + 1; x < last; x++) sum += frame.luma[row + x]!;
      if (last > first) sum += frame.luma[row + last]! * lastWeight;
      wide[y * size + j] = sum / total;
    }
  }
  // Vertical pass: size x size.
  const out = new Float32Array(size * size);
  const rowSpans = coverSpans(height, size);
  for (let i = 0; i < size; i++) {
    const { first, last, firstWeight, lastWeight, total } = rowSpans[i]!;
    for (let j = 0; j < size; j++) {
      let sum = wide[first * size + j]! * firstWeight;
      for (let y = first + 1; y < last; y++) sum += wide[y * size + j]!;
      if (last > first) sum += wide[last * size + j]! * lastWeight;
      out[i * size + j] = sum / total;
    }
  }
  return out;
}

interface Span {
  first: number;
  last: number;
  firstWeight: number;
  lastWeight: number;
  total: number;
}

/** For each of `outputs` equal parts of a line of `inputs` pixels: the pixels it covers and how much of the end ones. */
function coverSpans(inputs: number, outputs: number): Span[] {
  const spans: Span[] = [];
  for (let j = 0; j < outputs; j++) {
    // Exact in integers: the part covers [j * inputs, (j + 1) * inputs) in units of 1/outputs of a pixel.
    const start = j * inputs;
    const end = (j + 1) * inputs;
    const first = Math.floor(start / outputs);
    const last = Math.min(inputs - 1, Math.ceil(end / outputs) - 1);
    const firstWeight = (Math.min((first + 1) * outputs, end) - start) / outputs;
    const lastWeight = last > first ? (end - last * outputs) / outputs : 0;
    spans.push({ first, last, firstWeight, lastWeight, total: inputs / outputs });
  }
  return spans;
}

/** The descriptor of one frame: its PDQ hash and quality, after bar removal. */
export function describeFrame(frame: Frame, box?: ContentBox | null): PdqResult {
  return pdqFromLuma(cropAndResample(frame, box), WORK_SIZE, WORK_SIZE);
}
