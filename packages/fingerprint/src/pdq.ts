/**
 * PDQ, the 256-bit perceptual image hash published by Meta, written to give
 * the same result as the reference C++ implementation. It is checked against
 * that implementation in test/pdq.test.ts.
 *
 * Steps: luminance -> two passes of a box filter in each direction ("Jarosz"
 * filter) -> pick 64 x 64 samples -> 16 x 16 block of a discrete cosine
 * transform -> one bit per value, set when it is above the median.
 *
 * The reference works in 32-bit floats, so this does too (Float32Array and
 * Math.fround); otherwise values near the median would round differently.
 */

export interface PdqResult {
  /** 32 bytes, in the byte order of the standard hexadecimal form. */
  hash: Uint8Array<ArrayBuffer>;
  /** 0 to 100. Low values mean a featureless picture whose hash is unreliable. */
  quality: number;
}

const f = Math.fround;

/** Luminance of RGBA pixels (as from a canvas), using the reference's weights. */
export function lumaFromRgba(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Float32Array<ArrayBuffer> {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] = rgba[p]! * 0.299 + rgba[p + 1]! * 0.587 + rgba[p + 2]! * 0.114;
  }
  return luma;
}

/** The same for tightly packed RGB pixels (as from a raw video decoder). */
export function lumaFromRgb(rgb: Uint8Array, width: number, height: number): Float32Array<ArrayBuffer> {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 3) {
    luma[i] = rgb[p]! * 0.299 + rgb[p + 1]! * 0.587 + rgb[p + 2]! * 0.114;
  }
  return luma;
}

function windowSize(oldDimension: number, newDimension: number): number {
  return Math.floor((oldDimension + 2 * newDimension - 1) / (2 * newDimension));
}

/** One-dimensional box filter over a row or column, edges handled with a shrinking window. */
function box1d(input: Float32Array, output: Float32Array, start: number, length: number, stride: number, fullWindow: number): void {
  const halfWindow = Math.floor((fullWindow + 2) / 2);
  const phase1 = halfWindow - 1;
  const phase2 = fullWindow - halfWindow + 1;
  const phase3 = length - fullWindow;
  const phase4 = halfWindow - 1;

  let li = start;
  let ri = start;
  let oi = start;
  let sum = 0;
  let size = 0;

  for (let i = 0; i < phase1; i++) {
    sum = f(sum + input[ri]!);
    size++;
    ri += stride;
  }
  for (let i = 0; i < phase2; i++) {
    sum = f(sum + input[ri]!);
    size++;
    output[oi] = sum / size;
    ri += stride;
    oi += stride;
  }
  for (let i = 0; i < phase3; i++) {
    sum = f(sum + input[ri]!);
    sum = f(sum - input[li]!);
    output[oi] = sum / size;
    li += stride;
    ri += stride;
    oi += stride;
  }
  for (let i = 0; i < phase4; i++) {
    sum = f(sum - input[li]!);
    size--;
    output[oi] = sum / size;
    li += stride;
    oi += stride;
  }
}

const DCT = (() => {
  const matrix = new Float32Array(16 * 64);
  // The reference rounds the scale factor to a 32-bit float before multiplying.
  const scale = Math.fround(Math.sqrt(2 / 64));
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 64; j++) {
      matrix[i * 64 + j] = scale * Math.cos((Math.PI / 2 / 64) * (i + 1) * (2 * j + 1));
    }
  }
  return matrix;
})();

/**
 * Hash a luminance image. `luma` is rows * cols values, row by row, and is
 * used as working space (its contents are overwritten).
 */
export function pdqFromLuma(luma: Float32Array, rows: number, cols: number): PdqResult {
  if (rows < 1 || cols < 1 || luma.length < rows * cols) throw new RangeError("luma does not match the stated size");

  // Reduce to 64 x 64.
  const small = new Float32Array(64 * 64);
  if (rows === 64 && cols === 64) {
    small.set(luma.subarray(0, 64 * 64));
  } else {
    const scratch = new Float32Array(rows * cols);
    const alongRows = windowSize(cols, 64);
    const alongCols = windowSize(rows, 64);
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 0; r < rows; r++) box1d(luma, scratch, r * cols, cols, 1, alongRows);
      for (let c = 0; c < cols; c++) box1d(scratch, luma, c, rows, cols, alongCols);
    }
    for (let i = 0; i < 64; i++) {
      const sourceRow = Math.floor(((i + 0.5) * rows) / 64);
      for (let j = 0; j < 64; j++) {
        const sourceCol = Math.floor(((j + 0.5) * cols) / 64);
        small[i * 64 + j] = luma[sourceRow * cols + sourceCol]!;
      }
    }
  }

  // Quality: how much the reduced picture varies from pixel to pixel.
  let gradient = 0;
  for (let i = 0; i < 63; i++) {
    for (let j = 0; j < 64; j++) {
      gradient += Math.abs(Math.trunc(f(f(f(small[i * 64 + j]! - small[(i + 1) * 64 + j]!) * 100) / 255)));
    }
  }
  for (let i = 0; i < 64; i++) {
    for (let j = 0; j < 63; j++) {
      gradient += Math.abs(Math.trunc(f(f(f(small[i * 64 + j]! - small[i * 64 + j + 1]!) * 100) / 255)));
    }
  }
  const quality = Math.min(100, Math.trunc(gradient / 90));

  // 16 x 16 block of the cosine transform: B = D * A * transpose(D).
  const partial = new Float32Array(16 * 64);
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 64; j++) {
      let sum = 0;
      for (let k = 0; k < 64; k++) sum = f(sum + f(DCT[i * 64 + k]! * small[k * 64 + j]!));
      partial[i * 64 + j] = sum;
    }
  }
  const block = new Float32Array(256);
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      let sum = 0;
      for (let k = 0; k < 64; k++) sum = f(sum + f(partial[i * 64 + k]! * DCT[j * 64 + k]!));
      block[i * 16 + j] = sum;
    }
  }

  // One bit per value: above the median or not. For 256 values the reference's
  // median is the 128th smallest.
  const median = Float32Array.from(block).sort()[127]!;
  const hash = new Uint8Array(32);
  for (let k = 0; k < 256; k++) {
    // Bit k lives in 16-bit word k >> 4; words are written highest first, high byte first.
    if (block[k]! > median) hash[31 - (k >> 3)]! |= 1 << (k & 7);
  }
  return { hash, quality };
}

const POPCOUNT = Uint8Array.from({ length: 256 }, (_, n) => {
  let count = 0;
  for (let v = n; v; v >>= 1) count += v & 1;
  return count;
});

/** Number of differing bits between two hashes of equal length. */
export function hammingDistance(a: Uint8Array, b: Uint8Array): number {
  let distance = 0;
  for (let i = 0; i < a.length; i++) distance += POPCOUNT[a[i]! ^ b[i]!]!;
  return distance;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
