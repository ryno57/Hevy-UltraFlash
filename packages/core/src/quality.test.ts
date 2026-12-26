import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { INPUT_WIDTHS, extractCellInk } from './ink';
import { detectLayout } from './layout';
import {
  MIN_ROW_PITCH_PX,
  MIN_SHARPNESS,
  assessInputQuality,
  measureSharpness,
} from './quality';
import type { InkCrop, RGBAImage } from './types';

const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/synthetic');
const PNG = path.join(FIXTURE_DIR, 'table_00042.png');

async function toRgba(pipeline: ReturnType<typeof sharp>): Promise<RGBAImage> {
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
}

function numericCrops(image: RGBAImage): InkCrop[] {
  const layout = detectLayout(image);
  const crops: InkCrop[] = [];
  for (const row of layout.rows) {
    for (const kind of ['pos', 'number', 'result', 'bestLap'] as const) {
      const crop = extractCellInk(image, row.cells[kind], kind, INPUT_WIDTHS.numeric);
      if (!crop.empty) crops.push(crop);
    }
  }
  return crops;
}

function qualityOf(image: RGBAImage) {
  const layout = detectLayout(image);
  return assessInputQuality(layout, numericCrops(image));
}

describe('input quality guard', () => {
  it('measures sharper ink maps higher and ignores empty crops', () => {
    const width = 10;
    const height = 10;
    const sharpData = new Float32Array(width * height);
    for (let y = 3; y < 7; y++) for (let x = 3; x < 7; x++) sharpData[y * width + x] = 1;
    const softData = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) softData[y * width + x] = Math.max(0, 1 - Math.abs(x - 5) / 6);
    }
    const make = (data: Float32Array): InkCrop => ({
      data,
      width,
      height,
      empty: false,
      tightBox: null,
      textRatio: 0.3,
      kind: 'number',
    });
    const sharpness = measureSharpness([make(sharpData)]) as number;
    const softSharpness = measureSharpness([make(softData)]) as number;
    expect(sharpness).toBeGreaterThan(softSharpness);
    expect(sharpness).toBeGreaterThan(MIN_SHARPNESS);

    const empty: InkCrop = { ...make(new Float32Array(width * height)), empty: true };
    expect(measureSharpness([empty])).toBeNull();
    expect(assessInputQuality(detectLayout({ width: 640, height: 200, data: new Uint8ClampedArray(640 * 200 * 4).fill(20) }), []).sharpness).toBeNull();
  });

  it('passes a clean synthetic fixture', async () => {
    const image = await toRgba(sharp(PNG));
    const quality = qualityOf(image);
    expect(quality.ok).toBe(true);
    expect(quality.issues).toEqual([]);
    expect(quality.rowPitch).toBeGreaterThanOrEqual(MIN_ROW_PITCH_PX);
    expect(quality.sharpness).not.toBeNull();
    expect(quality.sharpness ?? 0).toBeGreaterThan(MIN_SHARPNESS);
  });

  it('flags a downscaled capture as low resolution', async () => {
    const image = await toRgba(sharp(PNG).resize({ width: 512 }));
    const quality = qualityOf(image);
    expect(quality.ok).toBe(false);
    expect(quality.issues).toContain('low_resolution');
    expect(quality.rowPitch).toBeLessThan(MIN_ROW_PITCH_PX);
  });

  it('flags a blurred capture as blurry', async () => {
    const image = await toRgba(sharp(PNG).blur(2));
    const quality = qualityOf(image);
    expect(quality.ok).toBe(false);
    expect(quality.issues).toContain('blurry');
    expect(quality.rowPitch).toBeGreaterThanOrEqual(MIN_ROW_PITCH_PX);
    expect(quality.sharpness ?? 1).toBeLessThan(MIN_SHARPNESS);
  });
});
