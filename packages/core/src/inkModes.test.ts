import { describe, expect, it } from 'vitest';
import { extractCellInk } from './ink';
import { motogp20InkOptions } from './layoutMotogp20';
import type { Box, RGBAImage } from './types';

function makeImage(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): RGBAImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

const BOX: Box = { x0: 0, y0: 0, x1: 80, y1: 40 };

function maxInk(image: RGBAImage, options?: Parameters<typeof extractCellInk>[5]): number {
  const crop = extractCellInk(image, BOX, 'result', 192, 32, options);
  let max = 0;
  for (const v of crop.data) if (v > max) max = v;
  return max;
}

describe('MotoGP 20 ink background modes', () => {
  it('extracts an orange glyph over a vertical gradient with polyFit', () => {
    // Gradient gray background (changes a lot vertically) + solid orange block.
    const image = makeImage(80, 40, (x, y) => {
      const bg = 70 + y; // 70..109 gradient
      if (x >= 20 && x < 45 && y >= 12 && y < 28) return [245, 140, 20];
      return [bg, bg, bg];
    });
    const crop = extractCellInk(image, BOX, 'result', 192, 32, { background: 'polyFit' });
    expect(crop.empty).toBe(false);
    expect(Math.max(...crop.data)).toBeGreaterThan(0.6);
  });

  it('autoContrast lifts a low-contrast glyph and leaves high-contrast unchanged', () => {
    const low = makeImage(80, 40, (x, y) => {
      const bg = 100;
      if (x >= 25 && x < 40 && y >= 12 && y < 28) return [bg + 20, bg + 20, bg + 20];
      return [bg, bg, bg];
    });
    const withoutBoost = maxInk(low, { background: 'polyFit' });
    const withBoost = maxInk(low, { background: 'polyFit', autoContrast: true });
    expect(withBoost).toBeGreaterThan(withoutBoost);
    expect(withBoost).toBeGreaterThan(0.25);

    const high = makeImage(80, 40, (x, y) => {
      const bg = 40;
      if (x >= 25 && x < 40 && y >= 12 && y < 28) return [240, 240, 240];
      return [bg, bg, bg];
    });
    const a = maxInk(high, { background: 'polyFit' });
    const b = maxInk(high, { background: 'polyFit', autoContrast: true });
    expect(b).toBeCloseTo(a, 3);
  });

  it('maps MotoGP 20 cells to their extraction policy', () => {
    expect(motogp20InkOptions(0, 'number')).toMatchObject({ badgeIsolation: false });
    expect(motogp20InkOptions(1, 'number')).toEqual({ badgeInsetFraction: 0.14 });
    expect(motogp20InkOptions(0, 'pos')).toMatchObject({ background: 'localMedian' });
    expect(motogp20InkOptions(1, 'pos')).toMatchObject({ background: 'edgeInterp', autoContrast: true });
    expect(motogp20InkOptions(1, 'result')).toMatchObject({ background: 'localOpen' });
    expect(motogp20InkOptions(1, 'bestLap')).toMatchObject({ background: 'polyFit' });
  });
});
