import { zoneInkFraction } from './motogp20Grid';
import type { ExtractInkOptions } from './ink';
import type { Box, CellKind, LayoutResult, RGBAImage, RowGeometry } from './types';

/**
 * MotoGP 24 fullscreen results detection.
 *
 * Unlike the cropped MotoGP 24 scoreboard (pos/badge column at the left edge of
 * a tight crop), the fullscreen results screen shows the rider on the left and
 * the whole classification table on the right (P1 included as the first row).
 * The table keeps the same reference geometry as the cropped profile except
 * for the position column, which sits further left of the badge column.
 *
 * Anchors: badge column (saturated rectangles), row grid from badge runs with
 * a comb fit tolerant to missing badges (grey badges, red highlighted P1 row),
 * then row content validation in the result/best-lap zones.
 */
const REF_PITCH = 64;
const REF_BADGE_WIDTH = 66;

/** Column x-ranges in reference pixels, relative to the badge centre. */
const COLUMNS: Record<Exclude<CellKind, 'number'>, [number, number]> = {
  pos: [-100, -54],
  driver: [52, 438],
  result: [442, 626],
  bestLap: [626, 846],
};

const sat = (r: number, g: number, b: number): boolean => {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx > 90 && mx - mn > 55;
};

interface BadgeColumn {
  cx: number;
  left: number;
  right: number;
  width: number;
  runs: Array<{ top: number; bottom: number; center: number }>;
}

function findBadgeColumn(image: RGBAImage): BadgeColumn | null {
  const { width, height, data } = image;
  const x0 = Math.floor(width * 0.4);
  const x1 = Math.floor(width * 0.55);
  if (x1 <= x0) return null;
  const col = new Uint32Array(width);
  for (let y = 0; y < height; y++) {
    let idx = (y * width + x0) * 4;
    for (let x = x0; x < x1; x++, idx += 4) {
      if (sat(data[idx], data[idx + 1], data[idx + 2])) col[x]++;
    }
  }
  let peak = 0;
  let peakX = x0;
  for (let x = x0; x < x1; x++) {
    if (col[x] > peak) {
      peak = col[x];
      peakX = x;
    }
  }
  if (peak < height * 0.02) return null;
  let left = peakX;
  let right = peakX;
  while (left > x0 && col[left - 1] > peak * 0.45) left--;
  while (right < x1 - 1 && col[right + 1] > peak * 0.45) right++;
  const bw = right - left + 1;
  if (bw < width * 0.015 || bw > width * 0.06) return null;
  const cx = (left + right) / 2;
  if (cx < width * 0.38 || cx > width * 0.56) return null;

  const pitchGuess = (bw * REF_PITCH) / REF_BADGE_WIDTH;
  const rowCounts = new Uint16Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    let idx = (y * width + left) * 4;
    for (let x = left; x <= right; x++, idx += 4) {
      if (sat(data[idx], data[idx + 1], data[idx + 2])) count++;
    }
    rowCounts[y] = count;
  }
  const threshold = Math.max(3, Math.floor(bw * 0.25));
  const rawRuns: Array<{ top: number; bottom: number }> = [];
  let start = -1;
  for (let y = 0; y <= height; y++) {
    const on = y < height && rowCounts[y] >= threshold;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      if (y - start >= 3) rawRuns.push({ top: start, bottom: y });
      start = -1;
    }
  }
  // Merge runs split by white badge digits / highlight row text holes.
  const gap = Math.max(2, Math.round(pitchGuess * 0.2));
  const runs: Array<{ top: number; bottom: number; center: number }> = [];
  let merged: { top: number; bottom: number } | null = null;
  for (const run of rawRuns) {
    if (merged && run.top - merged.bottom <= gap) {
      merged.bottom = run.bottom;
    } else {
      if (merged) {
        const h = merged.bottom - merged.top;
        if (h >= pitchGuess * 0.3 && h <= pitchGuess * 1.25) {
          runs.push({ ...merged, center: (merged.top + merged.bottom) / 2 });
        }
      }
      merged = { ...run };
    }
  }
  if (merged) {
    const h = merged.bottom - merged.top;
    if (h >= pitchGuess * 0.3 && h <= pitchGuess * 1.25) {
      runs.push({ ...merged, center: (merged.top + merged.bottom) / 2 });
    }
  }
  if (runs.length < 3) return null;
  return { cx, left, right, width: bw, runs };
}

interface GridFit {
  pitch: number;
  c0: number;
  minCenter: number;
  maxCenter: number;
}

function fitRows(runs: BadgeColumn['runs'], badgeWidth: number): GridFit | null {
  const centers = runs.map((r) => r.center);
  const pitchGuess = (badgeWidth * REF_PITCH) / REF_BADGE_WIDTH;
  let bestInliers: number[] = [];
  let bestRms = Infinity;
  let bestDiff = Infinity;
  let bestPitch = pitchGuess;
  for (let pitch = pitchGuess * 0.9; pitch <= pitchGuess * 1.1 + 1e-9; pitch += 0.05) {
    const tol = Math.max(2.2, pitch * 0.08);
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
      if (inliers.length < 3) continue;
      const rms = Math.sqrt(sq / inliers.length);
      const diff = Math.abs(pitch - pitchGuess);
      const better =
        inliers.length > bestInliers.length ||
        (inliers.length === bestInliers.length &&
          (rms < bestRms - 1e-3 || (Math.abs(rms - bestRms) <= 1e-3 && diff < bestDiff)));
      if (better) {
        bestInliers = inliers;
        bestRms = rms;
        bestDiff = diff;
        bestPitch = pitch;
      }
    }
  }
  if (bestInliers.length < Math.max(3, Math.ceil(centers.length * 0.6))) return null;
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
  const pitch = num / den;
  if (pitch < pitchGuess * 0.88 || pitch > pitchGuess * 1.12) return null;
  const inlierCenters = ks.map((k, i) => k * pitch + (meanC - pitch * meanK));
  return {
    pitch,
    c0: meanC - pitch * meanK,
    minCenter: Math.min(...inlierCenters),
    maxCenter: Math.max(...inlierCenters),
  };
}

function rowHasContent(
  image: RGBAImage,
  cx: number,
  scale: number,
  yCenter: number,
  pitch: number,
): boolean {
  const y0 = Math.max(0, Math.round(yCenter - pitch * 0.34));
  const y1 = Math.min(image.height, Math.round(yCenter + pitch * 0.34));
  if (y1 <= y0) return false;
  const clampX = (v: number) => Math.max(0, Math.min(image.width, Math.round(v)));
  const resultX0 = clampX(cx + COLUMNS.result[0] * scale);
  const resultX1 = clampX(cx + COLUMNS.result[1] * scale);
  const bestX0 = clampX(cx + COLUMNS.bestLap[0] * scale);
  const bestX1 = clampX(cx + COLUMNS.bestLap[1] * scale);
  if (resultX1 <= resultX0 || bestX1 <= bestX0) return false;
  const resultInk = zoneInkFraction(image, resultX0, resultX1, y0, y1);
  const bestInk = zoneInkFraction(image, bestX0, bestX1, y0, y1);
  // Pole row in qualifying has an empty result cell but a strong best-lap
  // value; header/footer rows stay below the best-lap threshold.
  return (resultInk >= 0.02 && bestInk >= 0.012) || bestInk >= 0.05;
}

function toBox(
  image: RGBAImage,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
): Box {
  const clampX = (v: number) => Math.max(0, Math.min(image.width - 1, Math.round(v)));
  const clampY = (v: number) => Math.max(0, Math.min(image.height - 1, Math.round(v)));
  const xa = clampX(x0);
  const xb = clampX(x1);
  const ya = clampY(y0);
  const yb = clampY(y1);
  return { x0: xa, y0: ya, x1: Math.max(xa + 1, xb), y1: Math.max(ya + 1, yb) };
}

/**
 * Ink extraction policy for the MotoGP 24 fullscreen table. Best-lap tiles sit
 * on a dark tile over the highlighted/red row; local opening isolates the
 * bright orange/red digits cleanly (130/130 exact on the 14-capture corpus),
 * while the other columns are already exact with the default column median.
 */
export function motogp24FullscreenInkOptions(kind: CellKind): ExtractInkOptions | undefined {
  if (kind === 'bestLap') return { background: 'localOpen', openRadius: 5 };
  return undefined;
}

export function detectLayoutMotogp24Fullscreen(image: RGBAImage): LayoutResult | null {
  const { width, height } = image;
  if (width < 64 || height < 32) return null;
  const badge = findBadgeColumn(image);
  if (!badge) return null;
  const fit = fitRows(badge.runs, badge.width);
  if (!fit) return null;
  const { pitch, c0 } = fit;
  const scale = pitch / REF_PITCH;
  if (!(scale > 0.15) || scale > 3) return null;

  // Extend the grid while rows actually contain result/best-lap text.
  let first = Math.round((fit.minCenter - c0) / pitch);
  let last = Math.round((fit.maxCenter - c0) / pitch);
  while (rowHasContent(image, badge.cx, scale, c0 + (first - 1) * pitch, pitch)) first--;
  while (rowHasContent(image, badge.cx, scale, c0 + (last + 1) * pitch, pitch)) last++;
  const centers: number[] = [];
  for (let k = first; k <= last; k++) {
    const y = c0 + k * pitch;
    if (y < 0 || y >= height) continue;
    if (!rowHasContent(image, badge.cx, scale, y, pitch)) continue;
    centers.push(y);
  }
  if (centers.length < 3) return null;
  // Keep the contiguous content run around the badge grid (no isolated logo rows).
  const gapLimit = pitch * 1.5;
  let bestStart = 0;
  let bestLen = 0;
  let start = 0;
  for (let i = 1; i <= centers.length; i++) {
    if (i === centers.length || centers[i] - centers[i - 1] > gapLimit) {
      if (i - start > bestLen) {
        bestLen = i - start;
        bestStart = start;
      }
      start = i;
    }
  }
  const kept = centers.slice(bestStart, bestStart + bestLen);
  if (kept.length < 3) return null;

  const pad = 4 * scale;
  const numX0 = badge.left - pad;
  const numX1 = badge.right + 1 + pad;
  const rows: RowGeometry[] = kept.map((yc, index) => {
    const top = index === 0 ? yc - pitch / 2 : (kept[index - 1] + yc) / 2;
    const bottom =
      index === kept.length - 1 ? yc + pitch / 2 : (yc + kept[index + 1]) / 2;
    const cells = {} as Record<CellKind, Box>;
    cells.pos = toBox(
      image,
      badge.cx + COLUMNS.pos[0] * scale,
      badge.cx + COLUMNS.pos[1] * scale,
      top,
      bottom,
    );
    cells.number = toBox(image, numX0, numX1, top, bottom);
    cells.driver = toBox(
      image,
      badge.cx + COLUMNS.driver[0] * scale,
      badge.cx + COLUMNS.driver[1] * scale,
      top,
      bottom,
    );
    cells.result = toBox(
      image,
      badge.cx + COLUMNS.result[0] * scale,
      badge.cx + COLUMNS.result[1] * scale,
      top,
      bottom,
    );
    cells.bestLap = toBox(
      image,
      badge.cx + COLUMNS.bestLap[0] * scale,
      badge.cx + COLUMNS.bestLap[1] * scale,
      top,
      bottom,
    );
    return { index, top, bottom, centerY: yc, cells };
  });

  return {
    ok: true,
    warnings: [],
    game: 'motogp24',
    fullscreen: true,
    rows,
    rowPitch: pitch,
    scale,
    badgeCenterX: badge.cx,
    badgeWidth: badge.width,
    imageWidth: width,
    imageHeight: height,
  };
}
