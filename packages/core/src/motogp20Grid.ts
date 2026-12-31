import type { RGBAImage } from './types';

/** Reference row pitch (px) at UI scale 1.0, measured on MotoGP 20 crops. */
export const MOTOGP20_REFERENCE_ROW_PITCH = 61.3;

export interface Motogp20Grid {
  pitch: number;
  c0: number;
  rowCenters: number[];
  scale: number;
  badgeCenterX: number;
  badgeWidth: number;
}

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function findRowGrid(image: RGBAImage): { pitch: number; c0: number } | null {
  const { width, height, data } = image;
  const x0 = Math.floor(width * 0.44);
  const x1 = Math.floor(width * 0.56);
  if (x1 <= x0) return null;
  const yTop = Math.floor(height * 0.05);
  const yBot = Math.floor(height * 0.86);
  const profile = new Float64Array(height);
  for (let y = yTop; y < yBot; y++) {
    let count = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      if (luma(data[i], data[i + 1], data[i + 2]) > 150) count++;
    }
    profile[y] = count;
  }
  const smooth = new Float64Array(height);
  for (let y = 1; y < height - 1; y++) {
    smooth[y] = (profile[y - 1] + 2 * profile[y] + profile[y + 1]) / 4;
  }
  const threshold = (x1 - x0) * 0.035;
  const minBand = Math.max(6, Math.round(height * 0.011));
  const maxBand = Math.max(20, Math.round(height * 0.055));
  const centers: number[] = [];
  let start = -1;
  for (let y = yTop; y <= yBot; y++) {
    const on = y < yBot && smooth[y] >= threshold;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      const h = y - start;
      if (h >= minBand && h <= maxBand) centers.push((start + y) / 2);
      start = -1;
    }
  }
  // Need several white rows (orange penalised names are simply missing from the grid).
  if (centers.length < 3) return null;

  // Robust comb fit on the detected white bands. Decorative or HUD elements
  // (logos, clocks, headers) may also produce bands, and the row pitch scales
  // with the capture resolution / UI scale, so:
  //  - the pitch range adapts to the image height instead of a fixed 45–78 px;
  //  - each band is tried as a lattice anchor and outliers are ignored, as long
  //    as at least half the bands (and at least 3) agree on the grid.
  const minPitch = Math.max(24, height * 0.025);
  const maxPitch = Math.min(200, Math.max(80, height * 0.16));
  let bestInliers: number[] = [];
  let bestPitch = MOTOGP20_REFERENCE_ROW_PITCH;
  let bestRms = Infinity;
  for (let pitch = minPitch; pitch <= maxPitch + 1e-9; pitch += 0.1) {
    const tol = Math.max(2.2, pitch * 0.05);
    for (const anchor of centers) {
      const inliers: number[] = [];
      let sq = 0;
      for (const c of centers) {
        const k = Math.round((c - anchor) / pitch);
        const d = c - (anchor + k * pitch);
        if (Math.abs(d) <= tol) {
          inliers.push(c);
          sq += d * d;
        }
      }
      const n = inliers.length;
      if (n < 3) continue;
      const rms = Math.sqrt(sq / n);
      const better =
        n > bestInliers.length ||
        (n === bestInliers.length &&
          // Tie-break: tighter residuals, then larger pitch (avoids the p/2 alias
          // that fits every row as well on an exact lattice).
          (rms < bestRms - 1e-3 || (Math.abs(rms - bestRms) <= 1e-3 && pitch > bestPitch)));
      if (better) {
        bestInliers = inliers;
        bestPitch = pitch;
        bestRms = rms;
      }
    }
  }
  if (bestInliers.length < Math.max(3, Math.ceil(centers.length * 0.5))) return null;

  // Least-squares refinement of the grid on the inlier bands.
  const ref = bestInliers[0];
  const ks = bestInliers.map((c) => Math.round((c - ref) / bestPitch));
  const meanK = ks.reduce((a, b) => a + b, 0) / ks.length;
  const meanC = bestInliers.reduce((a, b) => a + b, 0) / bestInliers.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < ks.length; i++) {
    num += (ks[i] - meanK) * (bestInliers[i] - meanC);
    den += (ks[i] - meanK) ** 2;
  }
  if (den === 0) return null;
  const pitch = Math.max(minPitch, Math.min(maxPitch, num / den));
  return { pitch, c0: meanC - pitch * meanK };
}

function contentEnergy(image: RGBAImage, yCenter: number, pitch: number): number {
  const { width, height, data } = image;
  const x0 = Math.floor(width * 0.66);
  const x1 = Math.floor(width * 0.82);
  const y0 = Math.max(0, Math.round(yCenter - pitch * 0.2));
  const y1 = Math.min(height - 1, Math.round(yCenter + pitch * 0.2));
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx > 145 && (mx - mn > 35 || mx > 180)) count++;
    }
  }
  return count;
}

function detectBadgeColumn(image: RGBAImage, rows: number[]): { cx: number; width: number } | null {
  const { width, height, data } = image;
  const x0 = Math.floor(width * 0.36);
  const x1 = Math.floor(width * 0.47);
  if (x1 <= x0) return null;
  const colSat = new Float64Array(x1 - x0);
  for (const yc of rows) {
    const yA = Math.max(0, Math.round(yc - 12));
    const yB = Math.min(height, Math.round(yc + 12));
    for (let y = yA; y < yB; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        if (mx > 90 && mx - mn > 60) colSat[x - x0]++;
      }
    }
  }
  let peak = 0;
  let peakI = 0;
  for (let i = 0; i < colSat.length; i++) {
    if (colSat[i] > peak) {
      peak = colSat[i];
      peakI = i;
    }
  }
  if (peak < rows.length * 8) return null;
  let a = peakI;
  let b = peakI;
  while (a > 0 && colSat[a - 1] > peak * 0.5) a--;
  while (b < colSat.length - 1 && colSat[b + 1] > peak * 0.5) b++;
  const left = x0 + a;
  const right = x0 + b + 1;
  const widthPx = right - left;
  if (widthPx < width * 0.018 || widthPx > width * 0.06) return null;
  const cx = (left + right) / 2;
  if (cx < width * 0.36 || cx > width * 0.48) return null;
  return { cx, width: widthPx };
}

/** Mean per-zone ink fraction used to tell real rows from logos/scene below the list. */
const ROW_INK_DIST2 = 70 * 70;
const ROW_MIN_RESULT_FRACTION = 0.02;
const ROW_MIN_BEST_LAP_FRACTION = 0.012;
const ROW_MIN_BADGE_FRACTION = 0.08;
const ROW_MIN_BADGE_TO_POS_RATIO = 1.8;

/**
 * Fraction of pixels that stand out from their column background (median over
 * the row band) inside [x0, x1) x [y0, y1). Sampled every 2 px for speed.
 */
export function zoneInkFraction(
  image: RGBAImage,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
): number {
  const { width, data } = image;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  let ink = 0;
  let total = 0;
  for (let x = x0; x < x1; x += 2) {
    rs.length = 0;
    gs.length = 0;
    bs.length = 0;
    for (let y = y0; y < y1; y += 2) {
      const i = (y * width + x) * 4;
      rs.push(data[i]);
      gs.push(data[i + 1]);
      bs.push(data[i + 2]);
    }
    const mr = median(rs);
    const mg = median(gs);
    const mb = median(bs);
    for (let y = y0; y < y1; y += 2) {
      const i = (y * width + x) * 4;
      const dr = data[i] - mr;
      const dg = data[i + 1] - mg;
      const db = data[i + 2] - mb;
      if (dr * dr + dg * dg + db * db > ROW_INK_DIST2) ink++;
      total++;
    }
  }
  return total > 0 ? ink / total : 0;
}

/**
 * A real result row has text-like ink in both its result and best-lap columns.
 * Placeholder rows (`NC`, `--:--.---`) still leave a small but non-zero ink
 * fraction; footer logos, bright scenery or the panel edge after the last row
 * do not (result ink or best-lap ink collapses to ~0).
 */
function rowHasContent(
  image: RGBAImage,
  cx: number,
  scale: number,
  yCenter: number,
  pitch: number,
): boolean {
  const { width, height } = image;
  const y0 = Math.max(0, Math.round(yCenter - pitch * 0.34));
  const y1 = Math.min(height, Math.round(yCenter + pitch * 0.34));
  if (y1 <= y0) return false;
  const clampX = (v: number) => Math.max(0, Math.min(width, Math.round(v)));
  const resultX0 = clampX(cx + 300 * scale);
  const resultX1 = clampX(cx + 412 * scale);
  const bestX0 = clampX(cx + 412 * scale);
  const bestX1 = clampX(cx + 540 * scale);
  if (resultX1 <= resultX0 || bestX1 <= bestX0) return false;
  if (zoneInkFraction(image, resultX0, resultX1, y0, y1) < ROW_MIN_RESULT_FRACTION) return false;
  return zoneInkFraction(image, bestX0, bestX1, y0, y1) >= ROW_MIN_BEST_LAP_FRACTION;
}

/**
 * Stricter check for rows above the first white name band: every result row
 * carries a badge column anchor whose ink fraction is high and clearly
 * stronger than the narrow position digit to its left. Title/header rows
 * (uniform ink across zones) and horizontal panel edges fail this test.
 */
function rowHasBadgeAnchor(
  image: RGBAImage,
  cx: number,
  scale: number,
  yCenter: number,
  pitch: number,
): boolean {
  const { width, height } = image;
  const y0 = Math.max(0, Math.round(yCenter - pitch * 0.34));
  const y1 = Math.min(height, Math.round(yCenter + pitch * 0.34));
  if (y1 <= y0) return false;
  const clampX = (v: number) => Math.max(0, Math.min(width, Math.round(v)));
  const numX0 = clampX(cx - 28 * scale);
  const numX1 = clampX(cx + 28 * scale);
  const posX0 = clampX(cx - 64 * scale);
  const posX1 = clampX(cx - 28 * scale);
  if (numX1 <= numX0) return false;
  const numInk = zoneInkFraction(image, numX0, numX1, y0, y1);
  if (numInk < ROW_MIN_BADGE_FRACTION) return false;
  const posInk = posX1 > posX0 ? zoneInkFraction(image, posX0, posX1, y0, y1) : 0;
  return numInk >= posInk * ROW_MIN_BADGE_TO_POS_RATIO;
}

/**
 * Locate the MotoGP 20 results grid inside an image: row pitch, first-row
 * centre, every result row centre and the badge column anchor.
 */
export function findMotogp20Grid(image: RGBAImage): Motogp20Grid | null {
  const { width, height } = image;
  const fit = findRowGrid(image);
  if (!fit) return null;
  const maxPitch = Math.min(200, Math.max(80, height * 0.16));
  // A comb fit can lock onto the half pitch (every other white row); retrying
  // at 2x keeps the same phase and restores the real row spacing.
  for (const pitch of [fit.pitch, fit.pitch * 2]) {
    if (pitch > maxPitch + 1e-6) continue;
    const prelim: number[] = [];
    for (let k = 0; k < 32; k++) {
      const y = fit.c0 + k * pitch;
      if (y > height * 0.9) break;
      if (contentEnergy(image, y, pitch) < 25) break;
      prelim.push(y);
    }
    if (prelim.length < 3) continue;
    const badge = detectBadgeColumn(image, prelim);
    if (!badge) continue;
    const scale = pitch / MOTOGP20_REFERENCE_ROW_PITCH;
    // Trim the rows to those that actually contain result/best-lap text:
    // contentEnergy alone also fires on bright scenery or footer logos.
    // The first white band is not necessarily the first result row (a coloured
    // player/penalised name on P2 produces no white band), so also extend the
    // grid upward while rows still carry result/best-lap content and a badge.
    const rows: number[] = [];
    for (const y of prelim) {
      if (!rowHasContent(image, badge.cx, scale, y, pitch)) break;
      rows.push(y);
    }
    const above: number[] = [];
    for (let k = 1; k <= 32; k++) {
      const y = fit.c0 - k * pitch;
      if (y < 0) break;
      if (!rowHasContent(image, badge.cx, scale, y, pitch)) break;
      if (!rowHasBadgeAnchor(image, badge.cx, scale, y, pitch)) break;
      above.unshift(y);
    }
    rows.unshift(...above);
    if (rows.length < 3) continue;
    return {
      pitch,
      c0: rows[0],
      rowCenters: rows,
      scale,
      badgeCenterX: badge.cx,
      badgeWidth: badge.width,
    };
  }
  return null;
}
