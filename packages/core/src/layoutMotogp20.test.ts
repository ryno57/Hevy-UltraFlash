import { describe, expect, it } from 'vitest';
import { detectLayout } from './layout';
import type { RGBAImage } from './types';

interface SyntheticOptions {
  /** Row pitch scale relative to the reference 61.3 px. */
  scale: number;
  /** Draw the first list row's name in orange (no white band for it). */
  firstRowColoured?: boolean;
  /** White logo-like blob below the list, inside the row-band scan window. */
  footerLogo?: boolean;
  /** Header-like white block in the result/best-lap zones above the list. */
  header?: boolean;
}

const W = 1200;
const H = 700;
const CX = 504; // badge centre (42 % of width)
const C0 = 130;

/**
 * Minimal MotoGP 20 two-zone results screen: dark background, left P1 card
 * (not asserted), right list rows with badge, position digit, white name bar,
 * orange result/best-lap bars. Geometry follows MotoGP 20's relative anchors.
 */
function makeScreen(opts: SyntheticOptions): RGBAImage {
  const data = new Uint8ClampedArray(W * H * 4);
  const put = (x: number, y: number, r: number, g: number, b: number): void => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  };
  const rect = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    r: number,
    g: number,
    b: number,
  ): void => {
    for (let y = Math.round(y0); y < Math.round(y1); y++) {
      for (let x = Math.round(x0); x < Math.round(x1); x++) put(x, y, r, g, b);
    }
  };
  // Dark scene/panel background with a left P1-card zone.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = y / H;
      if (x < CX - 150) put(x, y, 40 + Math.round(60 * t), 60, 120);
      else put(x, y, 28, 30, 36);
    }
  }

  const s = opts.scale;
  const pitch = 61.3 * s;
  const rows = 5;
  if (opts.header) {
    rect(CX + 305 * s, C0 - pitch - 10, CX + 520 * s, C0 - pitch + 6, 235, 235, 235);
  }
  const badgeColours: Array<[number, number, number]> = [
    [235, 130, 25],
    [45, 115, 220],
    [205, 45, 55],
    [20, 155, 160],
    [200, 80, 190],
  ];
  for (let k = 0; k < rows; k++) {
    const yc = C0 + k * pitch;
    // Coloured badge (saturated rectangle).
    const [br, bg, bb] = badgeColours[k % badgeColours.length];
    rect(CX - 21 * s, yc - 12 * s, CX + 21 * s, yc + 12 * s, br, bg, bb);
    // Position digit-like grey block.
    rect(CX - 53 * s, yc - 7 * s, CX - 41 * s, yc + 7 * s, 200, 200, 205);
    // Driver name bar (white, except optionally the first row = orange/dark).
    const coloured = opts.firstRowColoured && k === 0;
    rect(
      CX + 40 * s,
      yc - 5.5 * s,
      CX + 40 * s + 72 * s,
      yc + 5.5 * s,
      coloured ? 215 : 245,
      coloured ? 90 : 245,
      coloured ? 15 : 245,
    );
    // Result bar(s) and best-lap bar(s), orange on the dark panel.
    const barH = Math.max(4, Math.round(6 * s));
    const yTop = Math.round(yc - barH / 2);
    rect(CX + 310 * s, yTop, CX + 340 * s, yTop + barH, 240, 150, 25);
    rect(CX + 350 * s, yTop, CX + 400 * s, yTop + barH, 240, 150, 25);
    rect(CX + 430 * s, yTop, CX + 530 * s, yTop + barH, 240, 150, 25);
  }
  if (opts.footerLogo) {
    const y = C0 + rows * pitch;
    rect(W * 0.44, y - 8, W * 0.5, y + 8, 245, 245, 245);
  }
  return { width: W, height: H, data };
}

describe('MotoGP 20 layout detection (fullscreen / scaled captures)', () => {
  it.each([0.6, 0.78, 1.15])(
    'detects every row and keeps cells aligned at scale %s (including pitch < 45 px)',
    (scale) => {
      const image = makeScreen({ scale });
      const layout = detectLayout(image, undefined, 'auto');
      expect(layout.ok).toBe(true);
      expect(layout.game).toBe('motogp20');
      // P1 card + 5 list rows.
      expect(layout.rows).toHaveLength(6);
      expect(Math.abs(layout.rowPitch - 61.3 * scale)).toBeLessThan(1.5);
      const pitch = layout.rowPitch;
      for (let k = 1; k < layout.rows.length; k++) {
        const geo = layout.rows[k];
        const expectedCenter = C0 + (k - 1) * pitch;
        // Regression: list-row y bounds must stay in image coordinates and not
        // be scaled by `scale` a second time.
        expect(Math.abs(geo.centerY - expectedCenter)).toBeLessThan(2);
        expect(geo.cells.pos.y0).toBeLessThan(geo.centerY);
        expect(geo.cells.pos.y1).toBeGreaterThan(geo.centerY);
        expect(Math.abs(geo.cells.pos.y1 - geo.cells.pos.y0 - pitch)).toBeLessThan(1.5);
        expect(geo.cells.bestLap.x1).toBeGreaterThan(geo.cells.bestLap.x0);
        expect(geo.cells.number.x1).toBeGreaterThan(geo.cells.number.x0);
      }
    },
  );

  it('ignores footer logos and header blocks when counting rows', () => {
    const image = makeScreen({ scale: 0.78, footerLogo: true, header: true });
    const layout = detectLayout(image, undefined, 'motogp20');
    expect(layout.ok).toBe(true);
    expect(layout.rows).toHaveLength(6);
  });

  it('recovers the first list row when its name is coloured (no white band)', () => {
    const image = makeScreen({ scale: 1.0, firstRowColoured: true, header: true });
    const layout = detectLayout(image, undefined, 'motogp20');
    expect(layout.ok).toBe(true);
    expect(layout.rows).toHaveLength(6);
    expect(layout.rows[1].centerY).toBeCloseTo(C0, 0);
    // P1 card anchors on the first list row (c0), not on the second row.
    expect(layout.rows[0].centerY).toBeGreaterThan(C0);
  });

  it('does not invent rows on a scene without a results table', () => {
    const image = makeScreen({ scale: 1.0 });
    // Wipe the list area below the first row (keep only a blank panel).
    for (let y = C0 + 30; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        image.data[i] = 28;
        image.data[i + 1] = 30;
        image.data[i + 2] = 36;
      }
    }
    const layout = detectLayout(image, undefined, 'motogp20');
    expect(layout.ok).toBe(false);
    expect(layout.rows).toHaveLength(0);
  });
});
