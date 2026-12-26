import type { Box, RGBAImage } from './types';

export function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

export function boxWidth(box: Box): number {
  return Math.max(0, box.x1 - box.x0);
}

export function boxHeight(box: Box): number {
  return Math.max(0, box.y1 - box.y0);
}

/** Clip a box to the image; returns null if empty. */
export function clipBox(box: Box, width: number, height: number): Box | null {
  const x0 = clamp(Math.round(box.x0), 0, width);
  const y0 = clamp(Math.round(box.y0), 0, height);
  const x1 = clamp(Math.round(box.x1), 0, width);
  const y1 = clamp(Math.round(box.y1), 0, height);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1 };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Pixel index into an RGBA buffer. */
export function pixelOffset(image: RGBAImage, x: number, y: number): number {
  return (y * image.width + x) * 4;
}

/**
 * Median RGB colour of a region using per-channel histograms (O(pixels)).
 * Strides keep the cost bounded on big regions while staying robust.
 */
export function regionMedianRgb(
  image: RGBAImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stepX = 1,
  stepY = 1,
): [number, number, number] {
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const { data, width } = image;
  let n = 0;
  const xa = clamp(Math.floor(x0), 0, width - 1);
  const xb = clamp(Math.ceil(x1), 1, width);
  const ya = clamp(Math.floor(y0), 0, image.height - 1);
  const yb = clamp(Math.ceil(y1), 1, image.height);
  for (let y = ya; y < yb; y += stepY) {
    let idx = (y * width + xa) * 4;
    for (let x = xa; x < xb; x += stepX, idx += 4 * stepX) {
      histR[data[idx]]++;
      histG[data[idx + 1]]++;
      histB[data[idx + 2]]++;
      n++;
    }
  }
  if (n === 0) return [0, 0, 0];
  const median = (hist: Uint32Array): number => {
    const target = (n + 1) >> 1;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 0;
  };
  return [median(histR), median(histG), median(histB)];
}

/** Median RGB for every image row (sampled across x). Layout uses this a lot. */
export function estimateRowBackgrounds(image: RGBAImage): Uint8Array {
  const { width, height, data } = image;
  const stepX = Math.max(1, Math.floor(width / 256));
  const out = new Uint8Array(height * 3);
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    histR.fill(0);
    histG.fill(0);
    histB.fill(0);
    let n = 0;
    let idx = y * width * 4;
    const inc = stepX * 4;
    for (let x = 0; x < width; x += stepX, idx += inc) {
      histR[data[idx]]++;
      histG[data[idx + 1]]++;
      histB[data[idx + 2]]++;
      n++;
    }
    const target = (n + 1) >> 1;
    let r = 0;
    let g = 0;
    let b = 0;
    let acc = 0;
    for (let v = 0; v < 256 && acc < target; v++) {
      acc += histR[v];
      if (acc >= target) r = v;
    }
    acc = 0;
    for (let v = 0; v < 256 && acc < target; v++) {
      acc += histG[v];
      if (acc >= target) g = v;
    }
    acc = 0;
    for (let v = 0; v < 256 && acc < target; v++) {
      acc += histB[v];
      if (acc >= target) b = v;
    }
    out[y * 3] = r;
    out[y * 3 + 1] = g;
    out[y * 3 + 2] = b;
  }
  return out;
}

export function colorDistance(r: number, g: number, b: number, br: number, bg: number, bb: number): number {
  const dr = r - br;
  const dg = g - bg;
  const db = b - bb;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}
