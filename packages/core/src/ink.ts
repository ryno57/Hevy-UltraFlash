import { clamp, regionMedianRgb } from './image';
import type { Box, CellKind, InkCrop, RGBAImage } from './types';

/** Constants shared with training/ink.py â€” change in both places. */
export const INK_FLOOR = 0.08;
export const INK_RANGE = 0.92;
export const INK_THRESHOLD = 0.2;
export const INPUT_HEIGHT = 32;
export const INPUT_WIDTHS: Record<'numeric' | 'names', number> = { numeric: 192, names: 320 };
export const PAD_X = 4;
export const PAD_Y = 2;
/** Outer pixels of a cell ignored when locating the text bbox (row separators, edges). */
export const BBOX_BORDER = 2;
/**
 * Top/bottom fraction of a cell ignored for the bbox: cells span the full row
 * pitch, so separators and the neighbouring highlighted row can bleed a few
 * pixels into both ends while text stays vertically centred.
 */
export const BBOX_BORDER_Y_FRACTION = 0.15;
/** A bbox smaller than these fractions of its cell is noise, not text. */
export const MIN_BBOX_WIDTH_FRACTION = 0.03;
export const MIN_BBOX_HEIGHT_FRACTION = 0.12;

export type InkRgb = readonly [number, number, number];

/** Convert color distance into a clean [0,1] ink value. Mirrors Python. */
export function inkValue(dist: number): number {
  const v = (dist / 255 - INK_FLOOR) / INK_RANGE;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/**
 * Per-column median RGB over the cell's vertical span.
 *
 * Real captures are semi-transparent rows over a moving 3D background (and
 * the player row is a red gradient): a single row colour is not a valid
 * background. Text is thin vertically, so for each x the median across the
 * row's height is still the local background at that x.
 */
export function estimateColumnBackgrounds(image: RGBAImage, box: Box): Uint8Array {
  const { width, data } = image;
  const cw = box.x1 - box.x0;
  const rows = box.y1 - box.y0;
  const out = new Uint8Array(cw * 3);
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const target = (rows + 1) >> 1;

  for (let cx = 0; cx < cw; cx++) {
    histR.fill(0);
    histG.fill(0);
    histB.fill(0);
    let idx = (box.y0 * width + box.x0 + cx) * 4;
    const stride = width * 4;
    for (let y = 0; y < rows; y++, idx += stride) {
      histR[data[idx]]++;
      histG[data[idx + 1]]++;
      histB[data[idx + 2]]++;
    }
    const median = (hist: Uint32Array): number => {
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= target) return v;
      }
      return 0;
    };
    out[cx * 3] = median(histR);
    out[cx * 3 + 1] = median(histG);
    out[cx * 3 + 2] = median(histB);
  }
  return out;
}

/**
 * Build the normalized ink canvas [32, targetWidth] from a per-pixel ink map.
 * Mirrors normalize_ink() in training/ink.py: tight bbox, fit content height
 * to 28px preserving aspect ratio, left-aligned at x=4, vertically centred.
 */
export function normalizeInkCanvas(
  ink: Float32Array,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number = INPUT_HEIGHT,
  borderYFraction: number = BBOX_BORDER_Y_FRACTION,
): { data: Float32Array; bbox: Box | null; textRatio: number } {
  const empty = (textRatio: number) => ({ data: new Float32Array(targetW * targetH), bbox: null, textRatio });
  let minX = srcW;
  let minY = srcH;
  let maxX = -1;
  let maxY = -1;
  let inkPixels = 0;
  // Ignore the outer border of the cell (and a vertical fraction where row
  // separators or the next highlighted row can bleed in).
  const borderX = srcW > BBOX_BORDER * 2 + 2 ? BBOX_BORDER : 0;
  let borderY = srcH > BBOX_BORDER * 2 + 2 ? Math.max(BBOX_BORDER, Math.round(srcH * borderYFraction)) : 0;
  if (srcH <= borderY * 2 + 2) borderY = BBOX_BORDER;
  if (srcH <= borderY * 2 + 2) borderY = 0;
  for (let y = borderY; y < srcH - borderY; y++) {
    let idx = y * srcW + borderX;
    for (let x = borderX; x < srcW - borderX; x++, idx++) {
      if (ink[idx] > INK_THRESHOLD) {
        inkPixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const out = new Float32Array(targetW * targetH);
  const textRatio = srcW * srcH > 0 ? inkPixels / (srcW * srcH) : 0;
  if (maxX < minX || maxY < minY) return empty(textRatio);
  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  if (
    boxW < Math.max(3, Math.round(srcW * MIN_BBOX_WIDTH_FRACTION)) ||
    boxH < Math.max(4, Math.round(srcH * MIN_BBOX_HEIGHT_FRACTION))
  ) {
    return empty(textRatio);
  }

  const x0 = Math.max(0, minX - 1);
  const x1 = Math.min(srcW, maxX + 2);
  const y0 = Math.max(0, minY - 1);
  const y1 = Math.min(srcH, maxY + 2);
  const cropW = x1 - x0;
  const cropH = y1 - y0;

  const contentH = targetH - 2 * PAD_Y;
  let newW = Math.max(1, Math.round((cropW * contentH) / cropH));
  let newH = contentH;
  const maxW = targetW - 2 * PAD_X;
  if (newW > maxW) {
    const ratio = maxW / newW;
    newW = maxW;
    newH = Math.max(1, Math.round(newH * ratio));
  }

  const ox = PAD_X;
  const oy = PAD_Y + Math.floor((contentH - newH) / 2);
  const sx = cropW / newW;
  const sy = cropH / newH;

  for (let dy = 0; dy < newH; dy++) {
    const fy = y0 + (dy + 0.5) * sy - 0.5;
    const yA = clamp(Math.floor(fy), 0, srcH - 1);
    const yB = clamp(yA + 1, 0, srcH - 1);
    const wy = clamp(fy - yA, 0, 1);
    for (let dx = 0; dx < newW; dx++) {
      const fx = x0 + (dx + 0.5) * sx - 0.5;
      const xA = clamp(Math.floor(fx), 0, srcW - 1);
      const xB = clamp(xA + 1, 0, srcW - 1);
      const wx = clamp(fx - xA, 0, 1);
      const v00 = ink[yA * srcW + xA];
      const v01 = ink[yA * srcW + xB];
      const v10 = ink[yB * srcW + xA];
      const v11 = ink[yB * srcW + xB];
      const top = v00 + (v01 - v00) * wx;
      const bot = v10 + (v11 - v10) * wx;
      out[(oy + dy) * targetW + ox + dx] = top + (bot - top) * wy;
    }
  }

  return {
    data: out,
    bbox: { x0, y0, x1, y1 },
    textRatio,
  };
}

interface BadgeRegion {
  x0: number;
  y0: number;
  x1: number; // exclusive, in cell-local coordinates
  y1: number;
}

/**
 * Locate the coloured badge rectangle inside the badge cell using the
 * per-column background. The badge is the largest connected blob of
 * background-contrasting pixels; thin separators / next-row slivers are
 * separate small components and are ignored.
 */
function findBadgeRegion(image: RGBAImage, box: Box, insetFraction = 0.16): BadgeRegion | null {
  const { width, data } = image;
  const cw = box.x1 - box.x0;
  const ch = box.y1 - box.y0;
  const n = cw * ch;
  const dist2Threshold = 45 * 45;

  // Badge cells are mostly filled by the badge itself, so a per-column median
  // over the cell would return the badge colour. Estimate the row background
  // instead from thin strips just outside the badge cell (left and right) and
  // interpolate horizontally across it.
  const stripHalf = Math.max(3, Math.round(cw * 0.06));
  const strip = (xa: number, xb: number): Uint8Array | null => {
    const x0 = Math.max(0, xa);
    const x1 = Math.min(width, xb);
    const count = x1 - x0;
    if (count < 1) return null;
    const out = new Uint8Array(ch * 3);
    const buf = new Array<number>(count);
    const medianChannel = (y: number, channel: number): number => {
      const rowStart = ((box.y0 + y) * width + x0) * 4 + channel;
      for (let k = 0; k < count; k++) buf[k] = data[rowStart + k * 4];
      buf.sort((a, b) => a - b);
      return buf[count >> 1];
    };
    for (let y = 0; y < ch; y++) {
      out[y * 3] = medianChannel(y, 0);
      out[y * 3 + 1] = medianChannel(y, 1);
      out[y * 3 + 2] = medianChannel(y, 2);
    }
    return out;
  };
  const leftRaw = strip(box.x0 - stripHalf - 1, box.x0 - 1);
  const rightRaw = strip(box.x1 + 1, box.x1 + stripHalf + 1);
  const leftBg = leftRaw ?? rightRaw;
  const rightBg = rightRaw ?? leftRaw;
  if (!leftBg || !rightBg) return null;

  const mask = new Uint8Array(n);
  for (let y = 0; y < ch; y++) {
    const lr = leftBg[y * 3];
    const lg = leftBg[y * 3 + 1];
    const lb = leftBg[y * 3 + 2];
    const rr = rightBg[y * 3];
    const rg = rightBg[y * 3 + 1];
    const rb = rightBg[y * 3 + 2];
    let idx = ((box.y0 + y) * width + box.x0) * 4;
    for (let x = 0; x < cw; x++, idx += 4) {
      const t = (x + 0.5) / cw;
      const br = lr + (rr - lr) * t;
      const bg = lg + (rg - lg) * t;
      const bb = lb + (rb - lb) * t;
      const dr = data[idx] - br;
      const dg = data[idx + 1] - bg;
      const db = data[idx + 2] - bb;
      if (dr * dr + dg * dg + db * db > dist2Threshold) mask[y * cw + x] = 1;
    }
  }

  const visited = new Uint8Array(n);
  const stack = new Int32Array(n);
  let best: { x0: number; y0: number; x1: number; y1: number; area: number } | null = null;

  for (let start = 0; start < n; start++) {
    if (!mask[start] || visited[start]) continue;
    let sp = 0;
    stack[sp++] = start;
    visited[start] = 1;
    let area = 0;
    let minX = cw;
    let maxX = -1;
    let minY = ch;
    let maxY = -1;
    while (sp > 0) {
      const cur = stack[--sp];
      const cx = cur % cw;
      const cy = (cur / cw) | 0;
      area++;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      if (cx > 0) {
        const q = cur - 1;
        if (mask[q] && !visited[q]) {
          visited[q] = 1;
          stack[sp++] = q;
        }
      }
      if (cx < cw - 1) {
        const q = cur + 1;
        if (mask[q] && !visited[q]) {
          visited[q] = 1;
          stack[sp++] = q;
        }
      }
      if (cy > 0) {
        const q = cur - cw;
        if (mask[q] && !visited[q]) {
          visited[q] = 1;
          stack[sp++] = q;
        }
      }
      if (cy < ch - 1) {
        const q = cur + cw;
        if (mask[q] && !visited[q]) {
          visited[q] = 1;
          stack[sp++] = q;
        }
      }
    }
    if (!best || area > best.area) {
      best = { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1, area };
    }
  }
  if (!best) return null;
  const bw = best.x1 - best.x0;
  const bh = best.y1 - best.y0;
  // A badge must occupy a sensible chunk of the cell (not just noise).
  if (bw < Math.max(6, cw * 0.35) || bh < Math.max(6, ch * 0.28)) return null;

  // Inset to drop rounded corners, borders and antialiasing fringes.
  // 16% of the short side clears rounded corners at every screenshot scale
  // while leaving enough room for the badge digits.
  const inset = Math.max(2, Math.round(Math.min(bw, bh) * insetFraction));
  const x0 = best.x0 + inset;
  const x1 = best.x1 - inset;
  const y0 = best.y0 + inset;
  const y1 = best.y1 - inset;
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;
  return { x0, y0, x1, y1 };
}

export interface ExtractInkOptions {
  /** Badge isolation (numbers only). Default true for `kind === 'number'`. */
  badgeIsolation?: boolean;
  /**
   * Background model for plain cells: one median per column (default, works
   * for MotoGP 24 crops), vertical interpolation between top/bottom column
   * bands, a morphological opening that removes thin bright text strokes
   * (MotoGP 20 white text), or per-row interpolation between the left and
   * right strips of the cell (MotoGP 20 colored text on moving background).
   */
  background?: 'columnMedian' | 'verticalInterp' | 'localOpen' | 'localMedian' | 'edgeInterp' | 'polyFit';
  /** Opening radius in pixels for `localOpen` (default 4). */
  openRadius?: number;
  /** Radius of the separable median background for `localMedian` (default 4). */
  medianRadius?: number;
  /** Override the vertical bbox border fraction (default BBOX_BORDER_Y_FRACTION). */
  borderYFraction?: number;
  /** Badge inset fraction (default 0.16). */
  badgeInsetFraction?: number;
  /** Boost low-contrast ink maps (per-cell gain, capped) before normalization. */
  autoContrast?: boolean;
}

function openChannel(values: Float32Array, w: number, h: number, r: number): Float32Array {
  const erode = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  // Horizontal min.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = values[row + x];
      const a = Math.max(0, x - r);
      const b = Math.min(w - 1, x + r);
      for (let xx = a; xx <= b; xx++) {
        const v = values[row + xx];
        if (v < m) m = v;
      }
      tmp[row + x] = m;
    }
  }
  // Vertical min.
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - r);
    const b = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let m = tmp[a * w + x];
      for (let yy = a + 1; yy <= b; yy++) {
        const v = tmp[yy * w + x];
        if (v < m) m = v;
      }
      erode[y * w + x] = m;
    }
  }
  // Horizontal max.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = erode[row + x];
      const a = Math.max(0, x - r);
      const b = Math.min(w - 1, x + r);
      for (let xx = a; xx <= b; xx++) {
        const v = erode[row + xx];
        if (v > m) m = v;
      }
      tmp[row + x] = m;
    }
  }
  // Vertical max.
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - r);
    const b = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let m = tmp[a * w + x];
      for (let yy = a + 1; yy <= b; yy++) {
        const v = tmp[yy * w + x];
        if (v > m) m = v;
      }
      out[y * w + x] = m;
    }
  }
  return out;
}

/**
 * Per-row background: median of the left and right strips of each row,
 * interpolated horizontally across the cell. Text must stay inside the central
 * part of the box (the strips are pure background).
 */
function estimateEdgeInterpBackground(
  image: RGBAImage,
  box: Box,
): { r: Float32Array; g: Float32Array; b: Float32Array } {
  const { width, data } = image;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const sw = Math.max(2, Math.min(6, Math.round(w * 0.08)));
  const r = new Float32Array(w * h);
  const g = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  const sampleR = new Array<number>(sw);
  const sampleG = new Array<number>(sw);
  const sampleB = new Array<number>(sw);
  const medianOf = (values: number[]): number => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[sorted.length >> 1] ?? 0;
  };
  for (let y = 0; y < h; y++) {
    const row = ((box.y0 + y) * width + box.x0) * 4;
    for (let k = 0; k < sw; k++) {
      const iL = row + k * 4;
      sampleR[k] = data[iL];
      sampleG[k] = data[iL + 1];
      sampleB[k] = data[iL + 2];
    }
    const lr = medianOf(sampleR);
    const lg = medianOf(sampleG);
    const lb = medianOf(sampleB);
    for (let k = 0; k < sw; k++) {
      const iR = row + (w - 1 - k) * 4;
      sampleR[k] = data[iR];
      sampleG[k] = data[iR + 1];
      sampleB[k] = data[iR + 2];
    }
    const rr = medianOf(sampleR);
    const rg = medianOf(sampleG);
    const rb = medianOf(sampleB);
    const span = Math.max(1, w - 1);
    for (let x = 0; x < w; x++) {
      const t = x / span;
      r[y * w + x] = lr + (rr - lr) * t;
      g[y * w + x] = lg + (rg - lg) * t;
      b[y * w + x] = lb + (rb - lb) * t;
    }
  }
  return { r, g, b };
}

/**
 * Separable sliding median filter (replicated edges): removes thin strokes of
 * either polarity (white, orange, red text; dark shadows) from the background.
 */
function medianFilterPass(
  src: Float32Array,
  w: number,
  h: number,
  r: number,
  horizontal: boolean,
): Float32Array {
  const out = new Float32Array(w * h);
  const hist = new Uint16Array(256);
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const at = (line: number, k: number): number => {
    const kk = k < 0 ? 0 : k >= len ? len - 1 : k;
    return src[horizontal ? line * w + kk : kk * w + line];
  };
  const put = (line: number, k: number, v: number): void => {
    out[horizontal ? line * w + k : k * w + line] = v;
  };
  for (let line = 0; line < lines; line++) {
    hist.fill(0);
    for (let k = -r; k <= r; k++) hist[Math.round(at(line, k))]++;
    let median = 0;
    let cum = 0;
    for (; median < 256; median++) {
      cum += hist[median];
      if (cum > r) break;
    }
    let less = cum - hist[median];
    for (let pos = 0; pos < len; pos++) {
      put(line, pos, median);
      if (pos === len - 1) break;
      const rem = Math.round(at(line, pos - r));
      const add = Math.round(at(line, pos + r + 1));
      hist[rem]--;
      if (rem < median) less--;
      hist[add]++;
      if (add < median) less++;
      while (less > r) {
        median--;
        less -= hist[median];
      }
      while (less + hist[median] <= r) {
        less += hist[median];
        median++;
      }
    }
  }
  return out;
}

/** 2D separable median background estimate over the cell. */
function estimateLocalMedianBackground(
  image: RGBAImage,
  box: Box,
  radius: number,
): { r: Float32Array; g: Float32Array; b: Float32Array } {
  const { width, data } = image;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const r0 = new Float32Array(w * h);
  const g0 = new Float32Array(w * h);
  const b0 = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let idx = ((box.y0 + y) * width + box.x0) * 4;
    for (let x = 0; x < w; x++, idx += 4) {
      r0[y * w + x] = data[idx];
      g0[y * w + x] = data[idx + 1];
      b0[y * w + x] = data[idx + 2];
    }
  }
  const pass = (channel: Float32Array): Float32Array => {
    const horiz = medianFilterPass(channel, w, h, radius, true);
    return medianFilterPass(horiz, w, h, radius, false);
  };
  return { r: pass(r0), g: pass(g0), b: pass(b0) };
}

/**
 * 2D quadratic background surface fitted on the top/bottom border bands of
 * the cell (pure background, no text), then extrapolated over the centre.
 * Handles colored text (whatever the channel polarity) and smooth gradients.
 */
function estimatePolyBackground(
  image: RGBAImage,
  box: Box,
): { r: Float32Array; g: Float32Array; b: Float32Array } {
  const { width, data } = image;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const band = Math.max(2, Math.round(h * 0.2));
  const size = 6;
  const ata = Array.from({ length: size }, () => new Float64Array(size));
  const atb = Array.from({ length: size }, () => new Float64Array(3));
  const stepX = Math.max(1, Math.round(w / 80));
  const addSample = (x: number, y: number): void => {
    const i = ((box.y0 + y) * width + box.x0 + x) * 4;
    const u = (x / Math.max(1, w - 1)) * 2 - 1;
    const v = (y / Math.max(1, h - 1)) * 2 - 1;
    const f = [1, u, v, u * u, v * v, u * v];
    for (let a = 0; a < size; a++) {
      for (let b = 0; b < size; b++) ata[a][b] += f[a] * f[b];
      atb[a][0] += f[a] * data[i];
      atb[a][1] += f[a] * data[i + 1];
      atb[a][2] += f[a] * data[i + 2];
    }
  };
  for (let y = 0; y < band && y < h; y++) {
    for (let x = 0; x < w; x += stepX) addSample(x, y);
  }
  for (let y = Math.max(0, h - band); y < h; y++) {
    for (let x = 0; x < w; x += stepX) addSample(x, y);
  }
  // Small ridge for numerical stability.
  for (let a = 0; a < size; a++) ata[a][a] += 1e-6;
  // Gaussian elimination with partial pivoting on [ata | atb].
  const aug = ata.map((row, a) => [...row, atb[a][0], atb[a][1], atb[a][2]]);
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) pivot = row;
    }
    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const pv = aug[col][col] || 1e-9;
    for (let k = col; k < size + 3; k++) aug[col][k] /= pv;
    for (let row = 0; row < size; row++) {
      if (row === col) continue;
      const factor = aug[row][col];
      if (factor === 0) continue;
      for (let k = col; k < size + 3; k++) aug[row][k] -= factor * aug[col][k];
    }
  }
  const coeff = [0, 1, 2].map((ch) => aug.map((row) => row[size + ch]));
  const r = new Float32Array(w * h);
  const g = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = (y / Math.max(1, h - 1)) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const u = (x / Math.max(1, w - 1)) * 2 - 1;
      const f = [1, u, v, u * u, v * v, u * v];
      const p = y * w + x;
      r[p] = f.reduce((s, fa, i) => s + fa * coeff[0][i], 0);
      g[p] = f.reduce((s, fa, i) => s + fa * coeff[1][i], 0);
      b[p] = f.reduce((s, fa, i) => s + fa * coeff[2][i], 0);
    }
  }
  return { r, g, b };
}

/** Morphological-opening background estimate (bright thin text is removed). */
function estimateLocalOpenBackground(
  image: RGBAImage,
  box: Box,
  radius: number,
): { r: Float32Array; g: Float32Array; b: Float32Array } {
  const { width, data } = image;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const r = new Float32Array(w * h);
  const g = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let idx = ((box.y0 + y) * width + box.x0) * 4;
    for (let x = 0; x < w; x++, idx += 4) {
      r[y * w + x] = data[idx];
      g[y * w + x] = data[idx + 1];
      b[y * w + x] = data[idx + 2];
    }
  }
  return {
    r: openChannel(r, w, h, radius),
    g: openChannel(g, w, h, radius),
    b: openChannel(b, w, h, radius),
  };
}

/**
 * Top/bottom background bands per column (excluding the central text zone).
 * Used to model vertical gradients inside a cell (MotoGP 20 semi-transparent
 * rows over track/curb scenery).
 */
function estimateColumnBackgroundBands(
  image: RGBAImage,
  box: Box,
): { top: Uint8Array; bottom: Uint8Array; topCenter: number; bottomCenter: number } {
  const { width, data } = image;
  const cw = box.x1 - box.x0;
  const ch = box.y1 - box.y0;
  const band = Math.max(2, Math.min(Math.round(ch * 0.18), Math.floor(ch / 3)));
  const top = new Uint8Array(cw * 3);
  const bottom = new Uint8Array(cw * 3);
  const bufR = new Array<number>(band);
  const bufG = new Array<number>(band);
  const bufB = new Array<number>(band);
  const medianOf = (buf: number[]): number => {
    const s = [...buf].sort((a, b) => a - b);
    return s[s.length >> 1] ?? 0;
  };
  for (let cx = 0; cx < cw; cx++) {
    const px = box.x0 + cx;
    for (let k = 0; k < band; k++) {
      const iTop = ((box.y0 + k) * width + px) * 4;
      bufR[k] = data[iTop];
      bufG[k] = data[iTop + 1];
      bufB[k] = data[iTop + 2];
    }
    top[cx * 3] = medianOf(bufR);
    top[cx * 3 + 1] = medianOf(bufG);
    top[cx * 3 + 2] = medianOf(bufB);
    for (let k = 0; k < band; k++) {
      const iBot = ((box.y1 - 1 - k) * width + px) * 4;
      bufR[k] = data[iBot];
      bufG[k] = data[iBot + 1];
      bufB[k] = data[iBot + 2];
    }
    bottom[cx * 3] = medianOf(bufR);
    bottom[cx * 3 + 1] = medianOf(bufG);
    bottom[cx * 3 + 2] = medianOf(bufB);
  }
  return {
    top,
    bottom,
    topCenter: (band - 1) / 2,
    bottomCenter: ch - band + (band - 1) / 2,
  };
}

/**
 * Extract a normalized ink crop for a cell.
 *
 * Background is a per-column median over the cell's height, so gradients,
 * the red player row and semi-transparent rows over a 3D scene are handled.
 * For badge numbers, the badge body is isolated first, then its own median
 * colour is the background (white-on-orange and black-on-yellow both become
 * bright ink on black).
 */
export function extractCellInk(
  image: RGBAImage,
  box: Box,
  kind: CellKind,
  targetWidth: number,
  targetHeight: number = INPUT_HEIGHT,
  options?: ExtractInkOptions,
): InkCrop {
  const isolateBadge = kind === 'number' && options?.badgeIsolation !== false;
  const verticalInterp = !isolateBadge && options?.background === 'verticalInterp';
  const localOpen = !isolateBadge && options?.background === 'localOpen';
  const localMedian = !isolateBadge && options?.background === 'localMedian';
  const edgeInterp = !isolateBadge && options?.background === 'edgeInterp';
  const polyFit = !isolateBadge && options?.background === 'polyFit';
  const { width, data } = image;
  const cw = box.x1 - box.x0;
  const ch = box.y1 - box.y0;
  const emptyCrop = (): InkCrop => ({
    data: new Float32Array(targetWidth * targetHeight),
    width: targetWidth,
    height: targetHeight,
    empty: true,
    tightBox: null,
    textRatio: 0,
    kind,
  });
  if (cw <= 0 || ch <= 0) return emptyCrop();

  const localBg = localOpen
    ? estimateLocalOpenBackground(image, box, options?.openRadius ?? 4)
    : localMedian
      ? estimateLocalMedianBackground(image, box, options?.medianRadius ?? 4)
      : edgeInterp
        ? estimateEdgeInterpBackground(image, box)
        : polyFit
          ? estimatePolyBackground(image, box)
          : null;
  const bands = verticalInterp ? estimateColumnBackgroundBands(image, box) : null;
  const colBg =
    localOpen || localMedian || edgeInterp || polyFit
      ? new Uint8Array(1)
      : bands
        ? bands.top
        : estimateColumnBackgrounds(image, box);

  let originX = box.x0;
  let originY = box.y0;
  let w = cw;
  let h = ch;
  let bgSource: 'columns' | 'badgeBody' = 'columns';
  let body: Uint8Array | null = null;

  if (isolateBadge) {
    const region = findBadgeRegion(image, box, options?.badgeInsetFraction);
    if (!region) return emptyCrop();
    originX = box.x0 + region.x0;
    originY = box.y0 + region.y0;
    w = region.x1 - region.x0;
    h = region.y1 - region.y0;
    const bodyColor = regionMedianRgb(image, originX, originY, originX + w, originY + h);
    body = Uint8Array.from(bodyColor);
    bgSource = 'badgeBody';
  }

  const ink = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const py = originY + y;
    const t = bands
      ? clamp((py - box.y0 - bands.topCenter) / Math.max(1, bands.bottomCenter - bands.topCenter), 0, 1)
      : 0;
    let idx = (py * width + originX) * 4;
    for (let x = 0; x < w; x++, idx += 4) {
      let br: number;
      let bg: number;
      let bb: number;
      if (localBg && bgSource === 'columns') {
        const p = y * w + x;
        br = localBg.r[p];
        bg = localBg.g[p];
        bb = localBg.b[p];
      } else if (bgSource === 'badgeBody' && body) {
        br = body[0];
        bg = body[1];
        bb = body[2];
      } else {
        const c = (originX - box.x0 + x) * 3;
        if (bands && t > 0) {
          const bottom = bands.bottom;
          br = colBg[c] + (bottom[c] - colBg[c]) * t;
          bg = colBg[c + 1] + (bottom[c + 1] - colBg[c + 1]) * t;
          bb = colBg[c + 2] + (bottom[c + 2] - colBg[c + 2]) * t;
        } else {
          br = colBg[c];
          bg = colBg[c + 1];
          bb = colBg[c + 2];
        }
      }
      const dr = data[idx] - br;
      const dg = data[idx + 1] - bg;
      const db = data[idx + 2] - bb;
      ink[y * w + x] = inkValue(Math.sqrt(dr * dr + dg * dg + db * db));
    }
  }

  if (options?.autoContrast) {
    let max = 0;
    for (let i = 0; i < ink.length; i++) if (ink[i] > max) max = ink[i];
    if (max > 0.02 && max < 0.3) {
      const gain = Math.min(6, 0.85 / max);
      for (let i = 0; i < ink.length; i++) ink[i] = Math.min(1, ink[i] * gain);
    }
  }

  // Badge digits live inside the already-inset body region: no vertical
  // fraction margin (it would clip the digits), only the 2px border guard.
  const normalized = isolateBadge
    ? normalizeInkCanvas(ink, w, h, targetWidth, targetHeight, 0)
    : normalizeInkCanvas(ink, w, h, targetWidth, targetHeight, options?.borderYFraction);
  if (!normalized.bbox) return emptyCrop();
  const tightBox: Box = {
    x0: originX + normalized.bbox.x0,
    y0: originY + normalized.bbox.y0,
    x1: originX + normalized.bbox.x1,
    y1: originY + normalized.bbox.y1,
  };
  return {
    data: normalized.data,
    width: targetWidth,
    height: targetHeight,
    empty: false,
    tightBox,
    textRatio: normalized.textRatio,
    kind,
  };
}
