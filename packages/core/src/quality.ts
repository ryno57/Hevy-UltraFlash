import { INK_THRESHOLD } from './ink';
import type { InkCrop, InputQuality, LayoutResult, QualityIssueCode } from './types';

/**
 * Deterministic input-quality guard, computed before OCR.
 *
 * Resolution: a row pitch below 36 px means the text band is a handful of
 * pixels tall; the normalized 32 px crop is then mostly upscaled softness.
 * Sharpness: mean central gradient per ink pixel on the normalized ink maps.
 * Good real/synthetic captures score 0.45–0.66; a 2 px blur drops to ~0.36
 * and a 3 px blur to ~0.16–0.20.
 */
export const MIN_ROW_PITCH_PX = 36;
export const MIN_SHARPNESS = 0.38;

/** Mean absolute central gradient over ink pixels, or null when there is no ink. */
export function measureSharpness(crops: InkCrop[]): number | null {
  let inkPixels = 0;
  let gradientSum = 0;
  for (const crop of crops) {
    if (crop.empty) continue;
    const { data, width, height } = crop;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const v = data[y * width + x];
        if (v <= INK_THRESHOLD) continue;
        inkPixels++;
        gradientSum +=
          Math.abs(data[y * width + x + 1] - data[y * width + x - 1]) +
          Math.abs(data[(y + 1) * width + x] - data[(y - 1) * width + x]);
      }
    }
  }
  return inkPixels > 0 ? gradientSum / inkPixels : null;
}

export function assessInputQuality(layout: LayoutResult, numericCrops: InkCrop[]): InputQuality {
  const issues: QualityIssueCode[] = [];
  if (layout.rowPitch < MIN_ROW_PITCH_PX) issues.push('low_resolution');
  const sharpness = measureSharpness(numericCrops);
  if (sharpness !== null && sharpness < MIN_SHARPNESS) issues.push('blurry');
  return {
    ok: issues.length === 0,
    issues,
    rowPitch: layout.rowPitch,
    sharpness,
  };
}
