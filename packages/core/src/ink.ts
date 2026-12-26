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
function findBadgeRegion(image: RGBAImage, box: Box): BadgeRegion | null {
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
  const inset = Math.max(2, Math.round(Math.min(bw, bh) * 0.16));
  const x0 = best.x0 + inset;
  const x1 = best.x1 - inset;
  const y0 = best.y0 + inset;
  const y1 = best.y1 - inset;
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;
  return { x0, y0, x1, y1 };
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
    kind,
  });
  if (cw <= 0 || ch <= 0) return emptyCrop();

  const colBg = estimateColumnBackgrounds(image, box);

  let originX = box.x0;
  let originY = box.y0;
  let w = cw;
  let h = ch;
  let bgSource: 'columns' | 'badgeBody' = 'columns';
  let body: Uint8Array | null = null;

  if (kind === 'number') {
    const region = findBadgeRegion(image, box);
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
    let idx = (py * width + originX) * 4;
    for (let x = 0; x < w; x++, idx += 4) {
      let br: number;
      let bg: number;
      let bb: number;
      if (bgSource === 'badgeBody' && body) {
        br = body[0];
        bg = body[1];
        bb = body[2];
      } else {
        const c = (originX - box.x0 + x) * 3;
        br = colBg[c];
        bg = colBg[c + 1];
        bb = colBg[c + 2];
      }
      const dr = data[idx] - br;
      const dg = data[idx + 1] - bg;
      const db = data[idx + 2] - bb;
      ink[y * w + x] = inkValue(Math.sqrt(dr * dr + dg * dg + db * db));
    }
  }

  // Badge digits live inside the already-inset body region: no vertical
  // fraction margin (it would clip the digits), only the 2px border guard.
  const normalized =
    kind === 'number'
      ? normalizeInkCanvas(ink, w, h, targetWidth, targetHeight, 0)
      : normalizeInkCanvas(ink, w, h, targetWidth, targetHeight);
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
