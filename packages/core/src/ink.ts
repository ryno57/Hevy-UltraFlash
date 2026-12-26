import { clamp, regionMedianRgb } from './image';
import type { Box, CellKind, InkCrop, RGBAImage } from './types';

/** Constants shared with training/ink.py — change in both places. */
export const INK_FLOOR = 0.08;
export const INK_RANGE = 0.92;
export const INK_THRESHOLD = 0.2;
export const INPUT_HEIGHT = 32;
export const INPUT_WIDTHS: Record<'numeric' | 'names', number> = { numeric: 192, names: 320 };
export const PAD_X = 4;
export const PAD_Y = 2;
/** Outer pixels of a cell ignored when locating the text bbox (row separators, edges). */
export const BBOX_BORDER = 2;

export type InkRgb = readonly [number, number, number];

/** Convert color distance into a clean [0,1] ink value. Mirrors Python. */
export function inkValue(dist: number): number {
  const v = (dist / 255 - INK_FLOOR) / INK_RANGE;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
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
): { data: Float32Array; bbox: Box | null; textRatio: number } {
  let minX = srcW;
  let minY = srcH;
  let maxX = -1;
  let maxY = -1;
  let inkPixels = 0;
  // Ignore the outer border of the cell: it can contain a sliver of the row
  // separator or neighbouring row which would otherwise stretch the bbox.
  const b = srcW > BBOX_BORDER * 2 + 2 && srcH > BBOX_BORDER * 2 + 2 ? BBOX_BORDER : 0;
  for (let y = b; y < srcH - b; y++) {
    let idx = y * srcW + b;
    for (let x = b; x < srcW - b; x++, idx++) {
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
  if (maxX < minX || maxY < minY) return { data: out, bbox: null, textRatio };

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
 * Locate the coloured badge rectangle inside the badge cell by comparing
 * pixels to the row background. Returns null if nothing badge-like is found.
 */
function findBadgeRegion(
  image: RGBAImage,
  box: Box,
  rowBg: InkRgb,
): BadgeRegion | null {
  const { width, data } = image;
  const cw = box.x1 - box.x0;
  const ch = box.y1 - box.y0;
  const distThreshold = 45;
  const dist2 = distThreshold * distThreshold;
  const colCounts = new Uint16Array(cw);
  const rowCounts = new Uint16Array(ch);

  for (let y = 0; y < ch; y++) {
    let idx = ((box.y0 + y) * width + box.x0) * 4;
    for (let x = 0; x < cw; x++, idx += 4) {
      const dr = data[idx] - rowBg[0];
      const dg = data[idx + 1] - rowBg[1];
      const db = data[idx + 2] - rowBg[2];
      if (dr * dr + dg * dg + db * db > dist2) {
        colCounts[x]++;
        rowCounts[y]++;
      }
    }
  }

  // Projection-based bounds: tolerate rounded corners and a few stray pixels
  // (separator sliver, noise) that would otherwise inflate the bbox.
  let maxRow = 0;
  let maxCol = 0;
  for (let y = 0; y < ch; y++) if (rowCounts[y] > maxRow) maxRow = rowCounts[y];
  for (let x = 0; x < cw; x++) if (colCounts[x] > maxCol) maxCol = colCounts[x];
  if (maxRow === 0 || maxCol === 0) return null;

  const rowEdge = Math.max(2, maxRow * 0.35);
  const colEdge = Math.max(2, maxCol * 0.35);
  let minY = ch;
  let maxY = -1;
  let minX = cw;
  let maxX = -1;
  for (let y = 0; y < ch; y++) {
    if (rowCounts[y] >= rowEdge) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  for (let x = 0; x < cw; x++) {
    if (colCounts[x] >= colEdge) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  // A badge must occupy a sensible chunk of the cell (not just noise).
  if (bw < Math.max(6, cw * 0.35) || bh < Math.max(6, ch * 0.28)) return null;

  // Inset to drop rounded corners, borders and antialiasing fringes.
  // 16% of the short side clears rounded corners at every screenshot scale
  // while leaving enough room for the badge digits.
  const inset = Math.max(2, Math.round(Math.min(bw, bh) * 0.16));
  const x0 = minX + inset;
  const x1 = maxX - inset + 1;
  const y0 = minY + inset;
  const y1 = maxY - inset + 1;
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;
  return { x0, y0, x1, y1 };
}

/**
 * Extract a normalized ink crop for a cell.
 *
 * - driver / pos / result / bestLap: background = row background (median),
 *   ink = colour distance from it. Handles red-highlighted rows, orange/red
 *   text, etc.
 * - number: first isolate the badge body relative to the row background,
 *   then take its median colour as the local background so white-on-orange
 *   and black-on-yellow both become white-on-black ink maps.
 */
export function extractCellInk(
  image: RGBAImage,
  box: Box,
  kind: CellKind,
  rowBg: InkRgb,
  targetWidth: number,
  targetHeight: number = INPUT_HEIGHT,
): InkCrop {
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
  });
  if (cw <= 0 || ch <= 0) return emptyCrop();

  // `origin` + `w`/`h` describe the sub-region actually analysed: badge
  // interior for numbers, inset tile for best laps, full cell otherwise.
  let originX = box.x0;
  let originY = box.y0;
  let w = cw;
  let h = ch;

  if (kind === 'number') {
    const region = findBadgeRegion(image, box, rowBg);
    if (!region) return emptyCrop();
    originX = box.x0 + region.x0;
    originY = box.y0 + region.y0;
    w = region.x1 - region.x0;
    h = region.y1 - region.y0;
  } else if (kind === 'bestLap') {
    // The best-lap cell contains the column's dark tile plus a thin border of
    // row background (which can be bright red on the player's row). Inset
    // before estimating the tile background so that border never becomes ink.
    const ix = Math.max(2, Math.round(cw * 0.06));
    const iy = Math.max(2, Math.round(ch * 0.08));
    if (cw - 2 * ix > 4 && ch - 2 * iy > 4) {
      originX = box.x0 + ix;
      originY = box.y0 + iy;
      w = cw - 2 * ix;
      h = ch - 2 * iy;
    }
  }

  const ink = new Float32Array(w * h);
  const bg: InkRgb =
    kind === 'number'
      ? regionMedianRgb(image, originX, originY, originX + w, originY + h)
      : kind === 'bestLap'
        ? regionMedianRgb(image, originX, originY, originX + w, originY + h)
        : rowBg;

  for (let y = 0; y < h; y++) {
    let idx = ((originY + y) * width + originX) * 4;
    for (let x = 0; x < w; x++, idx += 4) {
      const dr = data[idx] - bg[0];
      const dg = data[idx + 1] - bg[1];
      const db = data[idx + 2] - bg[2];
      ink[y * w + x] = inkValue(Math.sqrt(dr * dr + dg * dg + db * db));
    }
  }

  const normalized = normalizeInkCanvas(ink, w, h, targetWidth, targetHeight);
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
  };
}
