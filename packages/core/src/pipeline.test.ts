import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { evaluateScoreboard } from './eval';
import { DEFAULT_THRESHOLDS, recognizeScoreboard } from './pipeline';
import type { GroundTruth, Recognition, RGBAImage } from './types';

const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/synthetic');
const PNG = path.join(FIXTURE_DIR, 'table_00042.png');
const TRUTH = JSON.parse(readFileSync(path.join(FIXTURE_DIR, 'table_00042.json'), 'utf8')) as GroundTruth & {
  rows: Array<GroundTruth['rows'][number] & { number: string }>;
};

async function loadImage(): Promise<RGBAImage> {
  const { data, info } = await sharp(PNG).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
}

function rec(text: string, confidence = 0.99): Recognition {
  return { text, confidence, minConfidence: confidence };
}

describe('recognizeScoreboard orchestration (fake recognizer)', () => {
  it('parses, validates and evaluates a complete synthetic scoreboard', async () => {
    const image = await loadImage();
    const numericQueue: Recognition[] = [];
    for (const row of TRUTH.rows) {
      numericQueue.push(rec(String(row.pos)), rec(String(row.number)), rec(row.result.raw), rec(row.bestLap.raw));
    }
    const nameQueue: Recognition[] = TRUTH.rows.map((row) => rec(row.driver));
    const calls: Array<{ task: string; count: number }> = [];

    const result = await recognizeScoreboard(
      image,
      async (task, crops) => {
        calls.push({ task, count: crops.length });
        const queue = task === 'numeric' ? numericQueue : nameQueue;
        return crops.map(() => queue.shift() ?? rec(''));
      },
      { session: 'race' },
    );

    expect(result.layout.ok).toBe(true);
    expect(result.quality).not.toBeNull();
    expect(result.quality?.ok).toBe(true);
    expect(result.scoreboard.rows).toHaveLength(TRUTH.rows.length);
    expect(result.scoreboard.review.needed).toBe(false);
    expect(result.scoreboard.review.fields).toEqual([]);
    expect(calls).toEqual([
      { task: 'numeric', count: TRUTH.rows.length * 4 },
      { task: 'names', count: TRUTH.rows.length },
    ]);
    expect(result.cells).toHaveLength(TRUTH.rows.length * 5);
    expect(result.timingsMs.total).toBeGreaterThanOrEqual(0);

    const report = evaluateScoreboard(result.scoreboard, TRUTH);
    expect(report.rowsExact).toBe(TRUTH.rows.length);
    expect(report.rowCountMismatch).toBeNull();
    for (const f of Object.values(report.fields)) {
      expect(f.wrongAccepted).toBe(0);
      expect(f.abstained).toBe(0);
    }

    // Fastest lap comes from the truth's fastest flag (row 0 in this fixture).
    const fastest = result.scoreboard.rows.filter((r) => r.bestLap.fastestVisible);
    expect(fastest).toHaveLength(1);
    expect(fastest[0].bestLap.raw).toBe(TRUTH.rows[0].bestLap.raw);
  });

  it('abstains instead of guessing when OCR confidence is low', async () => {
    const image = await loadImage();
    const numericQueue: Recognition[] = [];
    for (const [i, row] of TRUTH.rows.entries()) {
      numericQueue.push(
        rec(String(row.pos), 0.99),
        rec(String(row.number), 0.99),
        rec(row.result.raw, 0.99),
        // Corrupt one best lap with low confidence.
        i === 1 ? rec('01:41.200', 0.2) : rec(row.bestLap.raw, 0.99),
      );
    }
    const nameQueue = TRUTH.rows.map((row) => rec(row.driver));
    const result = await recognizeScoreboard(
      image,
      async (task, crops) => {
        const queue = task === 'numeric' ? numericQueue : nameQueue;
        return crops.map(() => queue.shift() ?? rec(''));
      },
      { session: 'race' },
    );

    const row = result.scoreboard.rows[1];
    expect(row.bestLap.status).toBe('low_confidence');
    expect(row.bestLap.ms).toBeNull();
    expect(row.bestLap.fastestVisible).toBe(false);
    expect(result.scoreboard.review.needed).toBe(true);
    expect(result.scoreboard.review.fields).toContainEqual({
      row: 1,
      field: 'bestLap',
      reason: 'low_confidence',
    });
  });

  it('applies the calibrated per-field thresholds', async () => {
    const image = await loadImage();
    const numericQueue: Recognition[] = [];
    TRUTH.rows.forEach((row, i) => {
      numericQueue.push(
        rec(String(row.pos), i === 0 ? 0.66 : 0.99),
        rec(String(row.number), i === 0 ? 0.61 : 0.99),
        rec(row.result.raw, i === 0 ? 0.79 : 0.99),
        rec(row.bestLap.raw, 0.99),
      );
    });
    const nameQueue = TRUTH.rows.map((row) => rec(row.driver));
    const result = await recognizeScoreboard(
      image,
      async (task, crops) => {
        const queue = task === 'numeric' ? numericQueue : nameQueue;
        return crops.map(() => queue.shift() ?? rec(''));
      },
      { session: 'race' },
    );

    expect(result.scoreboard.rows[0].pos.status).toBe('ok');
    expect(result.scoreboard.rows[0].number.status).toBe('ok');
    // 0.79 is below the 0.80 result threshold: still flagged.
    expect(result.scoreboard.rows[0].result.status).toBe('low_confidence');
    expect(result.scoreboard.rows[0].result.ms).toBeNull();
    expect(result.scoreboard.review.fields).toEqual([
      { row: 0, field: 'result', reason: 'low_confidence' },
    ]);
  });

  it('runs adaptive TTA only for borderline numeric cells and boosts on agreement', async () => {
    const image = await loadImage();
    const truthNumber = String(TRUTH.rows[0].number);
    const numericQueue: Recognition[] = [];
    TRUTH.rows.forEach((row, i) => {
      numericQueue.push(
        rec(String(row.pos)),
        rec(String(row.number), i === 0 ? 0.55 : 0.99),
        rec(row.result.raw),
        rec(row.bestLap.raw),
      );
    });
    const nameQueue = TRUTH.rows.map((row) => rec(row.driver));
    let numericCalls = 0;
    let ttaCropCount = 0;
    const result = await recognizeScoreboard(
      image,
      async (task, crops) => {
        if (task === 'names') return crops.map(() => nameQueue.shift() ?? rec(''));
        numericCalls++;
        if (numericCalls === 1) return crops.map(() => numericQueue.shift() ?? rec(''));
        ttaCropCount = crops.length;
        return crops.map(() => rec(truthNumber, 0.9));
      },
      { session: 'race' },
    );

    expect(numericCalls).toBe(2);
    expect(ttaCropCount).toBe(2); // TTA_SHIFTS for the single borderline badge
    const number = result.scoreboard.rows[0].number;
    expect(number.status).toBe('ok');
    expect(number.value).toBe(truthNumber);
    expect(number.confidence).toBeCloseTo(0.9);
    expect(result.scoreboard.review.fields).toEqual([]);
  });

  it('promotes a low-confidence cell only when fallback extractions agree', async () => {
    const image = await loadImage();
    const truthBestLap = TRUTH.rows[1].bestLap.raw;
    const makeQueue = () => {
      const numericQueue: Recognition[] = [];
      for (const [i, row] of TRUTH.rows.entries()) {
        numericQueue.push(
          rec(String(row.pos)),
          rec(String(row.number)),
          rec(row.result.raw),
          i === 1 ? rec('01:41.200', 0.2) : rec(row.bestLap.raw),
        );
      }
      return numericQueue;
    };

    const run = async (fallback: (index: number) => Recognition) => {
      const queue = makeQueue();
      let numericCalls = 0;
      return recognizeScoreboard(
        image,
        async (task, crops) => {
          if (task === 'names') return crops.map((_, i) => rec(TRUTH.rows[i].driver));
          numericCalls++;
          if (numericCalls === 1) return crops.map(() => queue.shift() ?? rec(''));
          return crops.map((_, i) => fallback(i));
        },
        { session: 'race' },
      );
    };

    const promoted = await run(() => rec(truthBestLap, 0.9));
    const okRow = promoted.scoreboard.rows[1];
    expect(okRow.bestLap.raw).toBe(truthBestLap);
    expect(okRow.bestLap.status).toBe('ok');
    expect(okRow.bestLap.ms).not.toBeNull();
    expect(promoted.scoreboard.review.fields).toEqual([]);

    const conflicted = await run((i) =>
      i % 2 === 0 ? rec('01:39.000', 0.9) : rec('01:42.000', 0.9),
    );
    const flaggedRow = conflicted.scoreboard.rows[1];
    expect(flaggedRow.bestLap.raw).toBe('01:41.200');
    expect(flaggedRow.bestLap.status).toBe('low_confidence');
    expect(flaggedRow.bestLap.ms).toBeNull();
    expect(conflicted.scoreboard.review.fields).toContainEqual({
      row: 1,
      field: 'bestLap',
      reason: 'low_confidence',
    });
  });

  it('keeps every threshold above the 0.5 grammar-repair ceiling', () => {
    for (const value of Object.values(DEFAULT_THRESHOLDS)) {
      expect(value).toBeGreaterThan(0.5);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('handles unrecognised layouts without throwing', async () => {
    const image: RGBAImage = { width: 640, height: 200, data: new Uint8ClampedArray(640 * 200 * 4).fill(18) };
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    let called = false;
    const result = await recognizeScoreboard(image, async () => {
      called = true;
      return [];
    });
    expect(called).toBe(false);
    expect(result.layout.ok).toBe(false);
    expect(result.quality).toBeNull();
    expect(result.scoreboard.rows).toEqual([]);
    expect(result.scoreboard.review.needed).toBe(true);
    expect(result.scoreboard.review.fields[0].reason).toBe('layout_not_found');
  });
});
