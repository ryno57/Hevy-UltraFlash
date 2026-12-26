import type { ExtractInkOptions } from './ink';
import type { CellKind, LayoutResult, RGBAImage, RowGeometry } from './types';

/**
 * MotoGP 20 results screen detector (two-zone layout).
 *
 * Left zone: the P1 card (large "1", rider name, pole/best-lap or race time,
 * and a custom sticker number instead of a clean badge).
 * Right zone: the classification list starting at P2 (position, coloured
 * number badge, name, gap/status, best lap, flag, team).
 *
 * Everything is anchored on the right list: first-row centre y (c0), row
 * pitch (p) and badge-centre x (cx). Offsets below are in reference pixels
 * for p = 61.3 and scale uniformly with p. Mirrors the MotoGP 24 defaults in
 * profile.ts (geometry only; no shared constants).
 */
export const MOTOGP20_REFERENCE_ROW_PITCH = 61.3;
export const MOTOGP20_REFERENCE_BADGE_WIDTH = 42;

const MGP20_COLUMNS: Record<Exclude<CellKind, 'number'>, [number, number]> = {
  pos: [-64, -28],
  // Starts after the badge and after the small "!" penalty icon when present.
  driver: [34, 326],
  result: [300, 412],
  bestLap: [412, 540],
};

/**
 * Background model per MotoGP 20 cell kind. MotoGP 20 rows are drawn over a
 * moving semi-transparent scene: white text cells work best with a local
 * opening, time cells (often orange on brighter backgrounds) with a quadratic
 * background fitted on the top/bottom border bands.
 */
export function motogp20InkOptions(rowIndex: number, kind: CellKind): ExtractInkOptions | undefined {
  const p1 = rowIndex === 0;
  if (kind === 'number') {
    return p1 ? { badgeIsolation: false, background: 'columnMedian' } : { badgeInsetFraction: 0.14 };
  }
  if (p1 && kind === 'pos') {
    return { background: 'localMedian', medianRadius: 12, borderYFraction: 0.05 };
  }
  if (p1 && kind === 'driver') {
    return { background: 'localOpen', openRadius: 5 };
  }
  if (p1) {
    return { background: 'localOpen', openRadius: 4 };
  }
  switch (kind) {
    case 'pos':
      return { background: 'polyFit', autoContrast: true };
    case 'bestLap':
      return { background: 'polyFit' };
    case 'driver':
    case 'result':
      return { background: 'localOpen', openRadius: 4 };
  }
}
const MGP20_NUMBER: [number, number] = [-27, 27];

/** P1 card boxes relative to (cx, c0), reference pixels at pitch 61.3. */
const MGP20_P1: Record<CellKind, { x: [number, number]; y: [number, number] }> = {
  pos: { x: [-525, -455], y: [330, 404] },
  // Custom sticker number (plain ink extraction, no badge isolation).
  number: { x: [-545, -270], y: [-45, 215] },
  driver: { x: [-535, -130], y: [380, 470] },
  result: { x: [-535, -315], y: [480, 535] },
  bestLap: { x: [-235, -85], y: [486, 538] },
};

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

interface Grid {
  pitch: number;
  c0: number;
  rowCenters: number[];
  scale: number;
  badgeCenterX: number;
  badgeWidth: number;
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
  const centers: number[] = [];
  let start = -1;
  for (let y = yTop; y <= yBot; y++) {
    const on = y < yBot && smooth[y] >= threshold;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      const h = y - start;
      if (h >= 8 && h <= 34) centers.push((start + y) / 2);
      start = -1;
    }
  }
  // Need several white rows (orange penalised names are simply missing from the grid).
  if (centers.length < 3) return null;

  let best = { score: -1, pitch: MOTOGP20_REFERENCE_ROW_PITCH, c0: centers[0] };
  const first = centers[0];
  for (let pitch = 45; pitch <= 78; pitch += 0.1) {
    for (let c0 = first - 4; c0 <= first + 4; c0 += 0.25) {
      let score = 0;
      for (const c of centers) {
        const k = Math.round((c - c0) / pitch);
        if (Math.abs(c - (c0 + k * pitch)) < 3.5) score++;
      }
      if (
        score > best.score ||
        (score === best.score &&
          Math.abs(pitch - MOTOGP20_REFERENCE_ROW_PITCH) < Math.abs(best.pitch - MOTOGP20_REFERENCE_ROW_PITCH))
      ) {
        best = { score, pitch, c0 };
      }
    }
  }
  if (best.score < Math.max(3, centers.length - 1)) return null;
  const residuals: number[] = [];
  for (const c of centers) {
    const k = Math.round((c - best.c0) / best.pitch);
    residuals.push(c - k * best.pitch);
  }
  return { pitch: best.pitch, c0: median(residuals) };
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

function findGrid(image: RGBAImage): Grid | null {
  const { width, height } = image;
  const fit = findRowGrid(image);
  if (!fit) return null;
  const { pitch, c0 } = fit;
  const rows: number[] = [];
  for (let k = 0; k < 12; k++) {
    const y = c0 + k * pitch;
    if (y > height * 0.86) break;
    if (contentEnergy(image, y, pitch) < 25) break;
    rows.push(y);
  }
  if (rows.length < 3) return null;
  const badge = detectBadgeColumn(image, rows);
  if (!badge) return null;
  return {
    pitch,
    c0,
    rowCenters: rows,
    scale: pitch / MOTOGP20_REFERENCE_ROW_PITCH,
    badgeCenterX: badge.cx,
    badgeWidth: badge.width,
  };
}

function boxFromOffsets(
  image: RGBAImage,
  originX: number,
  originY: number,
  x: [number, number],
  y: [number, number],
  scale: number,
): { x0: number; y0: number; x1: number; y1: number } {
  const clampX = (v: number) => Math.max(0, Math.min(image.width - 1, Math.round(v)));
  const clampY = (v: number) => Math.max(0, Math.min(image.height - 1, Math.round(v)));
  const x0 = clampX(originX + x[0] * scale);
  const x1 = clampX(originX + x[1] * scale);
  const y0 = clampY(originY + y[0] * scale);
  const y1 = clampY(originY + y[1] * scale);
  return { x0, y0, x1: Math.max(x0 + 1, x1), y1: Math.max(y0 + 1, y1) };
}

/**
 * Detect a MotoGP 20 two-zone results screen; null when the image does not
 * match this layout (so the MotoGP 24 detector can run instead).
 */
export function detectLayoutMotogp20(image: RGBAImage): LayoutResult | null {
  const grid = findGrid(image);
  if (!grid) return null;
  const { pitch, c0, scale, badgeCenterX: cx, badgeWidth } = grid;
  const { width, height } = image;

  const rows: RowGeometry[] = [];
  // P1 card on the left.
  const p1Cells = {} as Record<CellKind, { x0: number; y0: number; x1: number; y1: number }>;
  for (const kind of Object.keys(MGP20_P1) as CellKind[]) {
    const spec = MGP20_P1[kind];
    p1Cells[kind] = boxFromOffsets(image, cx, c0, spec.x, spec.y, scale);
  }
  rows.push({
    index: 0,
    top: Math.max(0, Math.round(c0 + 280 * scale)),
    bottom: Math.min(height - 1, Math.round(c0 + 540 * scale)),
    centerY: c0 + 410 * scale,
    cells: p1Cells,
  });

  // Right list starting at P2.
  const centers = grid.rowCenters;
  for (let k = 0; k < centers.length; k++) {
    const yc = centers[k];
    const top = k === 0 ? yc - pitch / 2 : (centers[k - 1] + yc) / 2;
    const bottom = k === centers.length - 1 ? yc + pitch / 2 : (yc + centers[k + 1]) / 2;
    const cells = {} as Record<CellKind, { x0: number; y0: number; x1: number; y1: number }>;
    for (const kind of ['pos', 'driver', 'result', 'bestLap'] as const) {
      const [xa, xb] = MGP20_COLUMNS[kind];
      cells[kind] = boxFromOffsets(image, cx, 0, [xa, xb], [top, bottom], scale);
    }
    cells.number = boxFromOffsets(image, cx, 0, MGP20_NUMBER, [top, bottom], scale);
    rows.push({
      index: k + 1,
      top,
      bottom,
      centerY: yc,
      cells,
    });
  }

  return {
    ok: true,
    warnings: [],
    game: 'motogp20',
    rows,
    rowPitch: pitch,
    scale,
    badgeCenterX: cx,
    badgeWidth,
    imageWidth: width,
    imageHeight: height,
  };
}
