/** Test images drawn from integer formulas. tools/make-pdq-vectors.py draws the same pixels. */
export function drawPattern(pattern: string, w: number, h: number): Uint8Array<ArrayBuffer> {
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let v: number;
        switch (pattern) {
          case "gradient":
            v = [Math.floor((x * 255) / (w - 1)), Math.floor((y * 255) / (h - 1)), Math.floor(((x + y) * 255) / (w + h - 2))][c]!;
            break;
          case "checker":
            v = ((Math.floor(x / 16) + Math.floor(y / 16)) % 2) * 200 + 20 + c * 10;
            break;
          case "noise":
            v = ((Math.floor(x / 8) * 73856093) ^ (Math.floor(y / 8) * 19349663) ^ (c * 83492791)) & 0xff;
            break;
          case "rings":
            v = ((((2 * x - w) ** 2 + (2 * y - h) ** 2) >> 8) + c * 40) & 0xff;
            break;
          case "bars":
            v = y % 24 < 3 && x % 97 < 60 ? 255 : 30 + ((x * y) % 50);
            break;
          default:
            v = 128;
        }
        rgb[(y * w + x) * 3 + c] = v;
      }
    }
  }
  return rgb;
}

/**
 * A picture laid out like a screen recording: a title bar, panels, a button
 * and rows of "text". Defined in fractions of the frame, so it can be drawn at
 * any size.
 */
export function drawScreen(w: number, h: number): Uint8Array<ArrayBuffer> {
  const rgb = new Uint8Array(w * h * 3);
  const rects: [number, number, number, number, number][] = [
    [0, 0, 1, 0.09, 40], // title bar
    [0, 0.09, 0.22, 0.91, 70], // side panel
    [0.27, 0.16, 0.68, 0.3, 235], // card
    [0.27, 0.52, 0.3, 0.36, 180], // lower card
    [0.62, 0.52, 0.33, 0.12, 30], // button
    [0.62, 0.7, 0.33, 0.18, 120],
  ];
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      let value = 205;
      for (const [rx, ry, rw, rh, level] of rects) if (u >= rx && u < rx + rw && v >= ry && v < ry + rh) value = level;
      // Rows of text in the first card and the side panel.
      if (u > 0.3 && u < 0.8 && v > 0.2 && v < 0.42 && Math.floor(v * 40) % 2 === 0) value = 60;
      if (u > 0.03 && u < 0.17 && v > 0.15 && Math.floor(v * 25) % 2 === 0) value = 200;
      const at = (y * w + x) * 3;
      rgb[at] = value;
      rgb[at + 1] = value;
      rgb[at + 2] = Math.min(255, value + 15);
    }
  }
  return rgb;
}
