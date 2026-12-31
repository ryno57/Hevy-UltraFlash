import type { ExtractInkOptions } from './ink';
import { findMotogp20Grid } from './motogp20Grid';
import type { Box, CellKind, LayoutResult, RGBAImage, RowGeometry } from './types';

export { MOTOGP20_REFERENCE_ROW_PITCH } from './motogp20Grid';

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
 * profile.ts (geometry only; no shared constants). Grid detection lives in
 * motogp20Grid.ts.
 */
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
      // Left/right strip interpolation + contrast boost survived best on the
      // fullscreen corpus (bounded scaling, bright scenery behind bottom rows).
      return { background: 'edgeInterp', autoContrast: true };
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

function boxFromOffsets(
  image: RGBAImage,
  originX: number,
  originY: number,
  x: [number, number],
  y: [number, number],
  scale: number,
): Box {
  const clampX = (v: number) => Math.max(0, Math.min(image.width - 1, Math.round(v)));
  const clampY = (v: number) => Math.max(0, Math.min(image.height - 1, Math.round(v)));
  const x0 = clampX(originX + x[0] * scale);
  const x1 = clampX(originX + x[1] * scale);
  const y0 = clampY(originY + y[0] * scale);
  const y1 = clampY(originY + y[1] * scale);
  return { x0, y0, x1: Math.max(x0 + 1, x1), y1: Math.max(y0 + 1, y1) };
}

/**
 * Box for a right-list row cell: x is relative to the badge centre and scales
 * with the row pitch, while y bounds are already absolute image coordinates
 * (row centres from the grid). Do not scale y a second time.
 */
function rowBox(
  image: RGBAImage,
  cx: number,
  x: [number, number],
  top: number,
  bottom: number,
  scale: number,
): Box {
  const clampX = (v: number) => Math.max(0, Math.min(image.width - 1, Math.round(v)));
  const clampY = (v: number) => Math.max(0, Math.min(image.height - 1, Math.round(v)));
  const x0 = clampX(cx + x[0] * scale);
  const x1 = clampX(cx + x[1] * scale);
  const y0 = clampY(top);
  const y1 = clampY(bottom);
  return { x0, y0, x1: Math.max(x0 + 1, x1), y1: Math.max(y0 + 1, y1) };
}

/**
 * Detect a MotoGP 20 two-zone results screen; null when the image does not
 * match this layout (so the MotoGP 24 detector can run instead).
 */
export function detectLayoutMotogp20(image: RGBAImage): LayoutResult | null {
  const grid = findMotogp20Grid(image);
  if (!grid) return null;
  const { pitch, c0, scale, badgeCenterX: cx, badgeWidth } = grid;
  // A MotoGP 20 badge is 42/61.3 ≈ 0.685× the row pitch. MotoGP 24 fullscreen
  // tables have badges ≈ as wide as their pitch and used to trap the broader
  // grid search (half-pitch alias); reject scales that don't match the badge.
  const expectedBadge = MOTOGP20_REFERENCE_BADGE_WIDTH * scale;
  if (badgeWidth < expectedBadge * 0.8 || badgeWidth > expectedBadge * 1.3) return null;
  const { width, height } = image;

  const rows: RowGeometry[] = [];
  // P1 card on the left.
  const p1Cells = {} as Record<CellKind, Box>;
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
    const cells = {} as Record<CellKind, Box>;
    for (const kind of ['pos', 'driver', 'result', 'bestLap'] as const) {
      const [xa, xb] = MGP20_COLUMNS[kind];
      cells[kind] = rowBox(image, cx, [xa, xb], top, bottom, scale);
    }
    cells.number = rowBox(image, cx, MGP20_NUMBER, top, bottom, scale);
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
