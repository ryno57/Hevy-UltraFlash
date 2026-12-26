import { describe, expect, it } from 'vitest';
import { DEFAULT_THRESHOLDS } from './pipeline';
import {
  TTA_SHIFTS,
  applyAdaptiveTta,
  combineTta,
  shiftCrop,
  shouldRunTta,
  thresholdForKind,
} from './tta';
import type { CellKind, InkCrop, PreparedCell, Recognition } from './types';

function rec(text: string, confidence: number, minConfidence = confidence): Recognition {
  return { text, confidence, minConfidence };
}

function makeCrop(width = 8, height = 2): InkCrop {
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = i + 1;
  return { data, width, height, empty: false, tightBox: null, textRatio: 0.5, kind: 'number' };
}

function makeCell(index: number, kind: CellKind): PreparedCell {
  const crop: InkCrop = { ...makeCrop(), kind };
  return {
    row: index,
    kind,
    task: kind === 'driver' ? 'names' : 'numeric',
    crop,
    box: { x0: 0, y0: 0, x1: 8, y1: 2 },
  };
}

describe('adaptive TTA', () => {
  it('maps field thresholds', () => {
    expect(thresholdForKind('pos', DEFAULT_THRESHOLDS)).toBe(DEFAULT_THRESHOLDS.posConfidence);
    expect(thresholdForKind('number', DEFAULT_THRESHOLDS)).toBe(DEFAULT_THRESHOLDS.numberConfidence);
    expect(thresholdForKind('result', DEFAULT_THRESHOLDS)).toBe(DEFAULT_THRESHOLDS.resultConfidence);
    expect(thresholdForKind('bestLap', DEFAULT_THRESHOLDS)).toBe(DEFAULT_THRESHOLDS.bestLapConfidence);
    expect(thresholdForKind('driver', DEFAULT_THRESHOLDS)).toBe(DEFAULT_THRESHOLDS.nameConfidence);
  });

  it('triggers only for borderline numeric cells', () => {
    const t = DEFAULT_THRESHOLDS;
    // number threshold 0.60, margin 0.10, floor 0.24
    expect(shouldRunTta('number', rec('86', 0.55), t)).toBe(true);
    expect(shouldRunTta('number', rec('86', 0.69), t)).toBe(true);
    expect(shouldRunTta('number', rec('86', 0.25), t)).toBe(true);
    expect(shouldRunTta('number', rec('86', 0.7), t)).toBe(false);
    expect(shouldRunTta('number', rec('86', 0.95), t)).toBe(false);
    expect(shouldRunTta('number', rec('86', 0.2), t)).toBe(false); // hopeless, already flagged
    expect(shouldRunTta('number', rec('', 0.5), t)).toBe(false); // nothing read
    expect(shouldRunTta('driver', rec('Ada', 0.6), t)).toBe(false); // optional field
    // pos 0.65 / result & bestLap 0.80 (floor 0.32)
    expect(shouldRunTta('pos', rec('4', 0.7), t)).toBe(true);
    expect(shouldRunTta('pos', rec('4', 0.8), t)).toBe(false);
    expect(shouldRunTta('result', rec('+1.234', 0.85), t)).toBe(true);
    expect(shouldRunTta('result', rec('+1.234', 0.92), t)).toBe(false);
    expect(shouldRunTta('bestLap', rec('01:30.000', 0.85), t)).toBe(true);
    expect(shouldRunTta('bestLap', rec('01:30.000', 0.35), t)).toBe(true);
    expect(shouldRunTta('bestLap', rec('01:30.000', 0.1), t)).toBe(false);
  });

  it('shifts crops horizontally with zero fill and no wrap-around', () => {
    const crop: InkCrop = { ...makeCrop(4, 1), data: new Float32Array([1, 2, 3, 4]) };
    expect(Array.from(shiftCrop(crop, 1).data)).toEqual([0, 1, 2, 3]);
    expect(Array.from(shiftCrop(crop, -1).data)).toEqual([2, 3, 4, 0]);
    expect(Array.from(shiftCrop(crop, 0).data)).toEqual([1, 2, 3, 4]);
    expect(Array.from(crop.data)).toEqual([1, 2, 3, 4]); // source untouched
    expect(shiftCrop(crop, 1).kind).toBe('number');
  });

  it('keeps the original untouched when every variant is empty', () => {
    const original = rec('86', 0.55, 0.4);
    expect(combineTta(original, [rec('', 0), rec('', 0)])).toBe(original);
  });

  it('uses the median confidence on unanimous agreement', () => {
    const out = combineTta(rec('86', 0.55, 0.5), [rec('86', 0.85, 0.8), rec('86', 0.88, 0.8)]);
    expect(out.text).toBe('86');
    expect(out.confidence).toBeCloseTo(0.85);
    expect(out.minConfidence).toBeCloseTo(0.5);

    // One alignment-sensitive low reading cannot veto two confident agreeing passes.
    const rescued = combineTta(rec('01:33.414', 0.389, 0.389), [
      rec('01:33.414', 0.977, 0.836),
      rec('01:33.414', 0.98, 0.861),
    ]);
    expect(rescued.text).toBe('01:33.414');
    expect(rescued.confidence).toBeCloseTo(0.977);
    expect(rescued.confidence).toBeGreaterThan(DEFAULT_THRESHOLDS.bestLapConfidence);
  });

  it('penalises disagreement below every threshold', () => {
    // 2/3 agree on original: confidence = mean × (2/3)².
    const split = combineTta(rec('86', 0.85), [rec('88', 0.9), rec('86', 0.8)]);
    expect(split.text).toBe('86');
    expect(split.confidence).toBeCloseTo(((0.85 + 0.8) / 2) * (4 / 9));
    expect(split.confidence).toBeLessThan(DEFAULT_THRESHOLDS.numberConfidence);

    // Variants agree on another text: majority wins but stays flagged.
    const flipped = combineTta(rec('86', 0.65), [rec('88', 0.9), rec('88', 0.92)]);
    expect(flipped.text).toBe('88');
    expect(flipped.confidence).toBeCloseTo(0.91 * (4 / 9));
    expect(flipped.confidence).toBeLessThan(0.6);

    // 1 vs 1 tie favours the original.
    const tie = combineTta(rec('86', 0.8), [rec('88', 0.95), rec('', 0)]);
    expect(tie.text).toBe('86');
    expect(tie.confidence).toBeCloseTo(0.2);

    // Three distinct texts: original wins with 1/3 votes and a 1/9 factor.
    const chaos = combineTta(rec('86', 0.9), [rec('88', 0.95), rec('68', 0.95)]);
    expect(chaos.text).toBe('86');
    expect(chaos.confidence).toBeCloseTo(0.1);
  });

  it('runs one batched variant call for candidates only', async () => {
    const cells = [makeCell(0, 'number'), makeCell(1, 'number'), makeCell(2, 'bestLap')];
    const results = [rec('86', 0.55), rec('77', 0.95), rec('0:00.000', 0.1)];
    const before1 = { ...results[1] };
    const before2 = { ...results[2] };
    let calls = 0;
    let variantCount = 0;
    let firstVariant: Float32Array | null = null;
    await applyAdaptiveTta(cells, results, DEFAULT_THRESHOLDS, async (task, crops) => {
      calls++;
      expect(task).toBe('numeric');
      variantCount = crops.length;
      firstVariant = crops[0].data;
      return crops.map(() => rec('86', 0.9));
    });
    expect(calls).toBe(1);
    expect(variantCount).toBe(TTA_SHIFTS.length);
    expect(Array.from(firstVariant ?? [])).toEqual(Array.from(shiftCrop(cells[0].crop, TTA_SHIFTS[0]).data));
    expect(results[0].text).toBe('86');
    expect(results[0].confidence).toBeCloseTo(0.9);
    expect(results[1]).toEqual(before1);
    expect(results[2]).toEqual(before2);
  });

  it('makes no extra call when no cell is borderline', async () => {
    const cells = [makeCell(0, 'number')];
    const results = [rec('86', 0.95)];
    let called = false;
    await applyAdaptiveTta(cells, results, DEFAULT_THRESHOLDS, async () => {
      called = true;
      return [];
    });
    expect(called).toBe(false);
  });
});
