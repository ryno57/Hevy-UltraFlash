import { describe, expect, it } from 'vitest';
import { detectLayoutMotogp24Fullscreen } from './layoutMotogp24Fullscreen';
import { motogp24FullscreenInkOptions } from './layoutMotogp24Fullscreen';
import type { RGBAImage } from './types';

const W = 1200;
const H = 650;
const CX = 528; // 44 % of width, like the fullscreen results table
const C0 = 140;
const SCALE = 0.75;
const PITCH = 64 * SCALE; // 48 px

interface Options {
  rows?: number;
  skipBadgeRow?: number;
}

/** Minimal MotoGP 24 fullscreen results screen: rider on the left, table right. */
function makeScreen(opts: Options = {}): RGBAImage {
  const rows = opts.rows ?? 6;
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
  // Rider portrait (saturated red/blue) on the left, dark results panel right.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x < W * 0.38) put(x, y, 150 + Math.round(40 * (y / H)), 25, 55);
      else put(x, y, 28, 31, 38);
    }
  }
  const bw = 66 * SCALE;
  const badgeH = 0.62 * bw;
  const badgeColours: Array<[number, number, number]> = [
    [220, 50, 45],
    [235, 135, 25],
    [55, 120, 220],
    [40, 160, 160],
    [95, 175, 55],
  ];
  for (let k = 0; k < rows; k++) {
    const yc = C0 + k * PITCH;
    if (k === 0) {
      // Pole row: red highlight band, empty result column.
      rect(W * 0.38, yc - PITCH / 2, W * 0.98, yc + PITCH / 2, 165, 25, 35);
    }
    const [br, bg, bb] = badgeColours[k % badgeColours.length];
    if (k !== opts.skipBadgeRow) {
      rect(CX - bw / 2, yc - badgeH / 2, CX + bw / 2, yc + badgeH / 2, br, bg, bb);
    }
    // Result column (empty on pole/quali row), best-lap column, orange bars.
    const barH = 9;
    if (k > 0) {
      rect(
        CX + 450 * SCALE,
        yc - barH / 2,
        CX + 585 * SCALE,
        yc + barH / 2,
        245,
        245,
        245,
      );
    }
    rect(
      CX + 635 * SCALE,
      yc - barH / 2,
      CX + 790 * SCALE,
      yc + barH / 2,
      240,
      150,
      30,
    );
  }
  return { width: W, height: H, data };
}

describe('MotoGP 24 fullscreen layout detection', () => {
  it('detects the right-side table, keeps the pole row and ignores the rider side', () => {
    const layout = detectLayoutMotogp24Fullscreen(makeScreen());
    expect(layout).not.toBeNull();
    expect(layout?.ok).toBe(true);
    expect(layout?.game).toBe('motogp24');
    expect(layout?.fullscreen).toBe(true);
    expect(layout?.rows).toHaveLength(6);
    expect(layout?.rowPitch).toBeGreaterThan(PITCH * 0.9);
    expect(layout?.rowPitch).toBeLessThan(PITCH * 1.1);
    expect(Math.abs((layout?.badgeCenterX ?? 0) - CX)).toBeLessThan(3 * SCALE);
    for (const [i, row] of (layout?.rows ?? []).entries()) {
      expect(Math.abs(row.centerY - (C0 + i * PITCH))).toBeLessThan(3);
      expect(row.cells.pos.x1).toBeGreaterThan(row.cells.pos.x0);
      expect(row.cells.number.x1).toBeGreaterThan(row.cells.number.x0);
      expect(row.cells.driver.x1).toBeLessThanOrEqual(row.cells.result.x0);
      expect(row.cells.bestLap.x1).toBeGreaterThan(row.cells.bestLap.x0);
      // Position column sits left of the badge column; best lap right of result.
      expect(row.cells.pos.x1).toBeLessThan(layout?.badgeCenterX ?? 0);
      expect(row.cells.bestLap.x0).toBeGreaterThanOrEqual(row.cells.result.x1 - 2);
    }
  });

  it('fills a row whose badge is missing instead of splitting the grid', () => {
    const layout = detectLayoutMotogp24Fullscreen(makeScreen({ skipBadgeRow: 2 }));
    expect(layout?.ok).toBe(true);
    expect(layout?.game).toBe('motogp24');
    expect(layout?.rows).toHaveLength(6);
  });

  it('uses local opening for the highlighted best-lap tiles on fullscreen MotoGP 24', () => {
    expect(motogp24FullscreenInkOptions('bestLap')).toEqual({
      background: 'localOpen',
      openRadius: 5,
    });
    expect(motogp24FullscreenInkOptions('pos')).toBeUndefined();
    expect(motogp24FullscreenInkOptions('result')).toBeUndefined();
  });
});
