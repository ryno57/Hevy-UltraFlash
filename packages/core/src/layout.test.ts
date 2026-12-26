import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { INPUT_WIDTHS, extractCellInk } from './ink';
import { detectLayout } from './layout';
import type { CellKind, GroundTruth, RGBAImage } from './types';

const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/synthetic');
const CELLS: CellKind[] = ['pos', 'number', 'driver', 'result', 'bestLap'];

async function loadFixture(png: string): Promise<RGBAImage> {
  const { data, info } = await sharp(path.join(FIXTURE_DIR, png)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
}

const labelFiles = readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).sort();

describe('layout detection on synthetic scoreboards', () => {
  for (const labelFile of labelFiles) {
    it(`finds every row and sensible columns for ${labelFile}`, async () => {
      const truth = JSON.parse(readFileSync(path.join(FIXTURE_DIR, labelFile), 'utf8')) as GroundTruth & {
        file?: string;
        scale: number;
      };
      const png = truth.file ?? labelFile.replace(/\.json$/, '.png');
      const image = await loadFixture(png);
      const layout = detectLayout(image);
      expect(layout.ok).toBe(true);
      expect(layout.rows.length).toBe(truth.rows.length);
      expect(layout.warnings).not.toContain('badge_fallback');
      expect(layout.warnings).not.toContain('no_rows_detected');
      expect(layout.scale).toBeGreaterThan(truth.scale * 0.92);
      expect(layout.scale).toBeLessThan(truth.scale * 1.08);
      expect(Math.abs(layout.badgeCenterX - 116 * layout.scale)).toBeLessThan(4 * layout.scale);
      expect(Math.abs(layout.badgeWidth - 66 * layout.scale)).toBeLessThan(5 * layout.scale);

      for (const row of layout.rows) {
        for (const kind of CELLS) {
          const box = row.cells[kind];
          expect(box.x1).toBeGreaterThan(box.x0);
          expect(box.x1).toBeLessThanOrEqual(image.width);
          expect(box.x0).toBeGreaterThanOrEqual(0);
        }
      }
    });
  }

  it('reports failure cleanly on a blank image', () => {
    const image: RGBAImage = { width: 640, height: 200, data: new Uint8ClampedArray(640 * 200 * 4).fill(20) };
    // Fill alpha.
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    const layout = detectLayout(image);
    expect(layout.ok).toBe(false);
    expect(layout.rows).toHaveLength(0);
    expect(layout.warnings).toContain('no_rows_detected');
  });

  it('rejects an uncropped full-screen style image with giant pseudo-rows', () => {
    const width = 400;
    const height = 300;
    const data = new Uint8ClampedArray(width * height * 4).fill(20);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    // One bright band spanning most of the height inside the scanned window.
    for (let y = 30; y < 250; y++) {
      for (let x = 20; x < 120; x++) {
        const i = (y * width + x) * 4;
        data[i] = 235;
        data[i + 1] = 235;
        data[i + 2] = 235;
      }
    }
    const layout = detectLayout({ width, height, data });
    expect(layout.ok).toBe(false);
    expect(layout.rows).toHaveLength(0);
    expect(layout.warnings).toContain('not_cropped_scoreboard');
  });
});

describe('cell ink extraction on synthetic scoreboards', () => {
  it('extracts non-empty ink for every cell of every row (incl. badges and placeholders)', async () => {
    for (const labelFile of labelFiles) {
      const truth = JSON.parse(readFileSync(path.join(FIXTURE_DIR, labelFile), 'utf8')) as GroundTruth & {
        file?: string;
      };
      const png = truth.file ?? labelFile.replace(/\.json$/, '.png');
      const image = await loadFixture(png);
      const layout = detectLayout(image);
      expect(layout.rows.length).toBe(truth.rows.length);

      for (const row of layout.rows) {
        for (const kind of CELLS) {
          const task = kind === 'driver' ? 'names' : 'numeric';
          const crop = extractCellInk(image, row.cells[kind], kind, INPUT_WIDTHS[task]);
          expect(crop.width).toBe(INPUT_WIDTHS[task]);
          expect(crop.height).toBe(32);
          expect(crop.data.length).toBe(INPUT_WIDTHS[task] * 32);
          expect(crop.empty, `${labelFile} row ${row.index + 1} ${kind} (${truth.rows[row.index]?.driver})`).toBe(false);
          expect(crop.tightBox).not.toBeNull();
          const max = crop.data.reduce((m, v) => Math.max(m, v), 0);
          expect(max).toBeGreaterThan(0.75);
          // Ink stays inside the source image bounds.
          expect(crop.tightBox!.x0).toBeGreaterThanOrEqual(0);
          expect(crop.tightBox!.x1).toBeLessThanOrEqual(image.width);
          expect(crop.tightBox!.y0).toBeGreaterThanOrEqual(0);
          expect(crop.tightBox!.y1).toBeLessThanOrEqual(image.height);
        }
      }
    }
  });
});
