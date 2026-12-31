import { clamp, colorDistance, estimateRowBackgrounds } from './image';
import { detectLayoutMotogp20 } from './layoutMotogp20';
import { detectLayoutMotogp24Fullscreen } from './layoutMotogp24Fullscreen';
import { DEFAULT_PROFILE, LAYOUT_CONSTANTS } from './profile';
import type {
  Box,
  CellKind,
  GameKind,
  LayoutProfile,
  LayoutResult,
  RGBAImage,
  RowBand,
  RowGeometry,
} from './types';

function mergeProfile(overrides?: Partial<LayoutProfile>): LayoutProfile {
  if (!overrides) return DEFAULT_PROFILE;
  return {
    ...DEFAULT_PROFILE,
    ...overrides,
    columns: { ...DEFAULT_PROFILE.columns, ...(overrides.columns ?? {}) },
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function findRowBands(
  image: RGBAImage,
  rowBg: Uint8Array,
  profile: LayoutProfile,
): RowBand[] {
  const { width, height, data } = image;
  const C = LAYOUT_CONSTANTS;
  const winX0 = Math.max(0, Math.floor(C.bandWindow[0] * width));
  const winX1 = Math.min(width, Math.ceil(C.bandWindow[1] * width));
  const threshold = Math.max(3, Math.round(C.bandActivityFraction * width));
  const counts = new Uint16Array(height);
  const dist2 = C.inkDistance * C.inkDistance;

  for (let y = 0; y < height; y++) {
    const br = rowBg[y * 3];
    const bg = rowBg[y * 3 + 1];
    const bb = rowBg[y * 3 + 2];
    let count = 0;
    let idx = (y * width + winX0) * 4;
    for (let x = winX0; x < winX1; x++, idx += 4) {
      const dr = data[idx] - br;
      const dg = data[idx + 1] - bg;
      const db = data[idx + 2] - bb;
      if (dr * dr + dg * dg + db * db > dist2) count++;
    }
    counts[y] = Math.min(65535, count);
  }

  // Light 3-tap smoothing to suppress single-pixel flicker.
  const smooth = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    const a = counts[Math.max(0, y - 1)];
    const b = counts[y];
    const c = counts[Math.min(height - 1, y + 1)];
    smooth[y] = (a + 2 * b + c) / 4;
  }

  type Raw = { top: number; bottom: number };
  const runs: Raw[] = [];
  let start = -1;
  for (let y = 0; y <= height; y++) {
    const active = y < height && smooth[y] >= threshold;
    if (active && start < 0) start = y;
    if (!active && start >= 0) {
      runs.push({ top: start, bottom: y });
      start = -1;
    }
  }

  // Merge tiny gaps (antialiasing holes) then filter by minimum height.
  const merged: Raw[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && run.top - last.bottom <= 2) last.bottom = run.bottom;
    else merged.push({ ...run });
  }
  const minInitial = Math.max(4, Math.floor(0.02 * height));
  const candidates = merged.filter((r) => r.bottom - r.top >= minInitial);
  if (candidates.length === 0) return [];
  const medianHeight = median(candidates.map((r) => r.bottom - r.top));
  const kept = candidates.filter(
    (r) => r.bottom - r.top >= Math.max(4, Math.floor(medianHeight * C.minRowHeightRatio)),
  );

  // Re-merge any bands that ended up adjacent after filtering (defensive).
  const finalBands: Raw[] = [];
  for (const run of kept) {
    const last = finalBands[finalBands.length - 1];
    if (last && run.top <= last.bottom) last.bottom = Math.max(last.bottom, run.bottom);
    else finalBands.push({ ...run });
  }

  return finalBands.map((r, i) => ({
    index: i,
    top: r.top,
    bottom: r.bottom,
    centerY: (r.top + r.bottom) / 2,
  }));
}

interface BadgeColumn {
  centerX: number;
  width: number;
  left: number;
  right: number;
  detected: boolean;
}

function findBadgeColumn(
  image: RGBAImage,
  rowBg: Uint8Array,
  bands: RowBand[],
): BadgeColumn {
  const { width, data } = image;
  const C = LAYOUT_CONSTANTS;
  const fallback = (): BadgeColumn => {
    const w = C.fallbackBadgeWidthFraction * width;
    const cx = C.fallbackBadgeCenterFraction * width;
    return { centerX: cx, width: w, left: cx - w / 2, right: cx + w / 2, detected: false };
  };

  const xStart = Math.max(0, Math.floor(C.badgeSearchWindow[0] * width));
  const xEnd = Math.min(width, Math.ceil(C.badgeSearchWindow[1] * width));
  const totalPixels = bands.reduce((acc, b) => acc + Math.max(0, b.bottom - b.top), 0);
  if (totalPixels === 0 || xEnd <= xStart) return fallback();

  const activity = new Float32Array(xEnd - xStart);
  const dist2 = C.inkDistance * C.inkDistance;
  for (let x = xStart; x < xEnd; x++) {
    let count = 0;
    for (const band of bands) {
      let idx = (band.top * width + x) * 4;
      for (let y = band.top; y < band.bottom; y++, idx += width * 4) {
        const br = rowBg[y * 3];
        const bg = rowBg[y * 3 + 1];
        const bb = rowBg[y * 3 + 2];
        const dr = data[idx] - br;
        const dg = data[idx + 1] - bg;
        const db = data[idx + 2] - bb;
        if (dr * dr + dg * dg + db * db > dist2) count++;
      }
    }
    activity[x - xStart] = count / totalPixels;
  }

  let peakOffset = 0;
  let peak = 0;
  for (let i = 0; i < activity.length; i++) {
    if (activity[i] > peak) {
      peak = activity[i];
      peakOffset = i;
    }
  }
  if (peak < 0.3) return fallback();

  let leftOffset = peakOffset;
  let rightOffset = peakOffset;
  const edge = peak * C.badgeEdgeRatio;
  while (leftOffset > 0 && activity[leftOffset - 1] >= edge) leftOffset--;
  while (rightOffset < activity.length - 1 && activity[rightOffset + 1] >= edge) rightOffset++;

  const left = xStart + leftOffset;
  const right = xStart + rightOffset + 1; // exclusive
  const widthPx = right - left;
  const fraction = widthPx / width;
  if (fraction < C.badgeWidthMinFraction || fraction > C.badgeWidthMaxFraction) {
    return fallback();
  }
  return {
    centerX: (left + right) / 2,
    width: widthPx,
    left,
    right,
    detected: true,
  };
}

/**
 * Auto layout dispatch: try the MotoGP 20 two-zone detector first (it only
 * succeeds on that signature), then the default MotoGP 24 cropped profile.
 * Pass `game` to force one family.
 */
export function detectLayout(
  image: RGBAImage,
  overrides?: Partial<LayoutProfile>,
  game: 'auto' | GameKind = 'auto',
): LayoutResult {
  if (!overrides && (game === 'auto' || game === 'motogp20')) {
    const mgp20 = detectLayoutMotogp20(image);
    if (mgp20) return mgp20;
    if (game === 'motogp20') {
      return {
        ok: false,
        warnings: ['motogp20_layout_not_found'],
        game: 'motogp20',
        rows: [],
        rowPitch: 0,
        scale: 0,
        badgeCenterX: 0,
        badgeWidth: 0,
        imageWidth: image.width,
        imageHeight: image.height,
      };
    }
  }
  const cropped = detectLayoutMotoGp24(image, overrides);
  if (cropped.ok || overrides) return cropped;
  // Fullscreen MotoGP 24 results screen (rider on the left, table on the right).
  const fullscreen = detectLayoutMotogp24Fullscreen(image);
  return fullscreen ?? cropped;
}

/**
 * Detect row bands, the badge column anchor and the five cell boxes
 * (MotoGP 24 cropped layout). Pure deterministic geometry: no models involved.
 */
function detectLayoutMotoGp24(image: RGBAImage, overrides?: Partial<LayoutProfile>): LayoutResult {
  const profile = mergeProfile(overrides);
  const { width, height } = image;
  const warnings: string[] = [];

  if (width < 64 || height < 32) {
    return {
      ok: false,
      warnings: ['image_too_small'],
      game: 'motogp24',
      rows: [],
      rowPitch: 0,
      scale: 0,
      badgeCenterX: 0,
      badgeWidth: 0,
      imageWidth: width,
      imageHeight: height,
    };
  }

  const rowBg = estimateRowBackgrounds(image);
  const bands = findRowBands(image, rowBg, profile);
  if (bands.length === 0) {
    return {
      ok: false,
      warnings: ['no_rows_detected'],
      game: 'motogp24',
      rows: [],
      rowPitch: 0,
      scale: 0,
      badgeCenterX: 0,
      badgeWidth: 0,
      imageWidth: width,
      imageHeight: height,
    };
  }

  const centers = bands.map((b) => b.centerY);
  const diffs: number[] = [];
  for (let i = 1; i < centers.length; i++) diffs.push(centers[i] - centers[i - 1]);
  let rowPitch = diffs.length > 0 ? median(diffs) : (bands[0].bottom - bands[0].top) / 0.6875;
  if (!(rowPitch > 0)) rowPitch = Math.max(8, height / Math.max(1, bands.length));

  // A cropped scoreboard has rows of ~8-10% of the image height; giant
  // pseudo-rows mean an uncropped/full-screen capture (rider panel + HUD).
  if (rowPitch > height * 0.2) {
    return {
      ok: false,
      warnings: ['not_cropped_scoreboard'],
      game: 'motogp24',
      rows: [],
      rowPitch,
      scale: 0,
      badgeCenterX: 0,
      badgeWidth: 0,
      imageWidth: width,
      imageHeight: height,
    };
  }

  if (diffs.length > 0) {
    const bad = diffs.filter((d) => Math.abs(d - rowPitch) > rowPitch * 0.25);
    if (bad.length > 0) warnings.push('irregular_row_pitch');
  }

  const badge = findBadgeColumn(image, rowBg, bands);
  if (!badge.detected) warnings.push('badge_fallback');

  // Horizontal scale: row pitch is a very stable ruler when several rows exist.
  const scale =
    diffs.length >= 1
      ? rowPitch / profile.referenceRowPitch
      : badge.width / profile.referenceBadgeWidth;
  if (!(scale > 0.05)) warnings.push('suspicious_scale');

  const xRangeFor = (kind: Exclude<CellKind, 'number'>): [number, number] => {
    const [a, b] = profile.columns[kind];
    return [badge.centerX + a * scale, badge.centerX + b * scale];
  };
  const numberPad = profile.numberPadding * scale;

  const toBox = (xa: number, xb: number, ya: number, yb: number): Box => {
    const x0 = clamp(Math.round(xa), 0, width - 1);
    const x1 = clamp(Math.round(xb), x0 + 1, width);
    const y0 = clamp(Math.round(ya), 0, height - 1);
    const y1 = clamp(Math.round(yb), y0 + 1, height);
    return { x0, y0, x1, y1 };
  };

  const rows: RowGeometry[] = bands.map((band, i) => {
    const prevCenter = i > 0 ? centers[i - 1] : null;
    const nextCenter = i < bands.length - 1 ? centers[i + 1] : null;
    const top = prevCenter === null ? band.centerY - rowPitch / 2 : (prevCenter + band.centerY) / 2;
    const bottom = nextCenter === null ? band.centerY + rowPitch / 2 : (band.centerY + nextCenter) / 2;

    const cells: Record<CellKind, Box> = {
      pos: toBox(...xRangeFor('pos'), top, bottom),
      number: toBox(badge.left - numberPad, badge.right + numberPad, top, bottom),
      driver: toBox(...xRangeFor('driver'), top, bottom),
      result: toBox(...xRangeFor('result'), top, bottom),
      bestLap: toBox(...xRangeFor('bestLap'), top, bottom),
    };
    return { ...band, cells };
  });

  return {
    ok: rows.length > 0,
    warnings,
    game: 'motogp24',
    rows,
    rowPitch,
    scale,
    badgeCenterX: badge.centerX,
    badgeWidth: badge.width,
    imageWidth: width,
    imageHeight: height,
  };
}
