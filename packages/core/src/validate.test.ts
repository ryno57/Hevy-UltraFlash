import { describe, expect, it } from 'vitest';
import { evaluateScoreboard } from './eval';
import { parseBestLap, parseDriver, parseNumber, parsePosition, parseResult } from './parse';
import type { GroundTruth, ScoreboardRow } from './types';
import { validateScoreboard } from './validate';

function makeRow(index: number, pos: string, result: string, confidence = 1): ScoreboardRow {
  return {
    index,
    pos: parsePosition(pos, confidence, 0.8),
    number: parseNumber('10', 1, 0.8),
    driver: parseDriver('Driver', 1, 0.75),
    result: parseResult(result, result ? 1 : 0, 0.8),
    bestLap: parseBestLap('01:30.000', 1, 0.8),
  };
}

describe('validateScoreboard', () => {
  it('allows the blank pole-row result only in qualifying', () => {
    const rows = [makeRow(0, '1', ''), makeRow(1, '2', '+0.388')];
    expect(validateScoreboard(rows, 'quali').review.fields).toEqual([]);
    expect(validateScoreboard(rows, 'race').review.fields).toContainEqual({
      row: 0,
      field: 'result',
      reason: 'result_empty',
    });
    expect(validateScoreboard(rows, null).review.needed).toBe(true);
  });

  it('does not cascade a position gap over a doubtful intermediate row', () => {
    const rows = [
      makeRow(0, '1', ''),
      makeRow(1, '2', '+0.100', 0.2), // low confidence -> position withheld
      makeRow(2, '3', '+0.200'),
    ];
    const result = validateScoreboard(rows, 'quali');
    expect(result.review.fields.some((i) => i.field === 'pos' && i.reason === 'position_gap')).toBe(false);
    expect(result.review.fields).toContainEqual({ row: 1, field: 'pos', reason: 'low_confidence' });
  });

  it('keeps driver doubts out of the blocking review (driver is optional)', () => {
    const rows = [makeRow(0, '1', ''), makeRow(1, '2', '+0.388')];
    rows[0].driver = parseDriver('X', 0.2, 0.75);
    rows[1].driver = parseDriver('', 0, 0.75);
    const result = validateScoreboard(rows, 'quali');
    expect(result.review.needed).toBe(false);
    expect(result.review.fields.some((i) => i.field === 'driver')).toBe(false);
    expect(result.rows[0].driver.status).toBe('low_confidence');
    expect(result.rows[1].driver.status).toBe('empty');
  });

  it('excludes low-confidence best laps from fastestVisible', () => {
    const rows = [makeRow(0, '1', ''), makeRow(1, '2', '+0.388')];
    rows[0].bestLap = parseBestLap('01:29.000', 0.2, 0.8); // doubtful fastest-looking lap
    rows[1].bestLap = parseBestLap('01:30.000', 1, 0.8);
    const result = validateScoreboard(rows, 'quali');
    expect(result.rows[0].bestLap.fastestVisible).toBe(false);
    expect(result.rows[1].bestLap.fastestVisible).toBe(true);
    expect(result.review.fields).toContainEqual({ row: 0, field: 'bestLap', reason: 'low_confidence' });
  });

  it('withholds implausible times, gaps and best laps instead of only reporting them', () => {
    const rows = [
      makeRow(0, '1', '00:15.000'), // < 20 s absolute time
      makeRow(1, '2', '+61:00.000'), // > 1 h gap
      makeRow(2, '3', '+2.000'),
    ];
    rows[0].bestLap = parseBestLap('01:30.000', 1, 0.8);
    rows[1].bestLap = parseBestLap('01:30.000', 1, 0.8);
    rows[2].bestLap = parseBestLap('00:15.000', 1, 0.8); // < 20 s best lap
    const result = validateScoreboard(rows, 'race');
    expect(result.rows[0].result.status).toBe('low_confidence');
    expect(result.rows[0].result.ms).toBeNull();
    expect(result.review.fields).toContainEqual({ row: 0, field: 'result', reason: 'time_implausible' });
    expect(result.rows[1].result.status).toBe('low_confidence');
    expect(result.rows[1].result.ms).toBeNull();
    expect(result.review.fields).toContainEqual({ row: 1, field: 'result', reason: 'gap_implausible' });
    expect(result.rows[1].result.raw).toBe('+61:00.000');
    expect(result.rows[2].bestLap.status).toBe('low_confidence');
    expect(result.rows[2].bestLap.ms).toBeNull();
    expect(result.review.fields).toContainEqual({ row: 2, field: 'bestLap', reason: 'bestLap_implausible' });
  });

  it('downgrades a time result and best lap when the lap is slower than the race time', () => {
    const rows = [makeRow(0, '1', '01:20.000'), makeRow(1, '2', '+2.000')];
    rows[0].bestLap = parseBestLap('01:30.000', 1, 0.8); // 90 s > 80 s race time
    rows[1].bestLap = parseBestLap('01:29.000', 1, 0.8);
    const result = validateScoreboard(rows, 'race');
    expect(result.rows[0].result.status).toBe('low_confidence');
    expect(result.rows[0].result.ms).toBeNull();
    expect(result.rows[0].result.raw).toBe('01:20.000');
    expect(result.rows[0].bestLap.status).toBe('low_confidence');
    expect(result.rows[0].bestLap.ms).toBeNull();
    expect(result.review.fields).toContainEqual({ row: 0, field: 'result', reason: 'result_before_bestLap' });
    expect(result.review.fields).toContainEqual({ row: 0, field: 'bestLap', reason: 'bestLap_after_result' });
    expect(result.rows[1].result.status).toBe('ok');
    expect(result.rows[1].bestLap.fastestVisible).toBe(true);
  });

  it('downgrades a best lap far from the crop median', () => {
    const rows = [
      makeRow(0, '1', ''),
      makeRow(1, '2', '+0.400'),
      makeRow(2, '3', '+0.800'),
      makeRow(3, '4', '+1.000'),
    ];
    rows[0].bestLap = parseBestLap('01:30.000', 1, 0.8);
    rows[1].bestLap = parseBestLap('01:30.500', 1, 0.8);
    rows[2].bestLap = parseBestLap('01:31.000', 1, 0.8);
    rows[3].bestLap = parseBestLap('02:10.000', 1, 0.8); // 130 s vs median 90.75 s
    const result = validateScoreboard(rows, 'quali');
    expect(result.rows[3].bestLap.status).toBe('low_confidence');
    expect(result.rows[3].bestLap.ms).toBeNull();
    expect(result.rows[3].bestLap.raw).toBe('02:10.000');
    expect(result.review.fields).toContainEqual({ row: 3, field: 'bestLap', reason: 'bestLap_outlier' });
    expect(result.rows.slice(0, 3).map((r) => r.bestLap.status)).toEqual(['ok', 'ok', 'ok']);
    expect(result.rows[0].bestLap.fastestVisible).toBe(true);
  });

  it('skips the relative best-lap guard with fewer than 3 valid laps', () => {
    const rows = [makeRow(0, '1', ''), makeRow(1, '2', '+0.400')];
    rows[0].bestLap = parseBestLap('01:30.000', 1, 0.8);
    rows[1].bestLap = parseBestLap('02:10.000', 1, 0.8);
    const result = validateScoreboard(rows, 'quali');
    expect(result.rows[1].bestLap.status).toBe('ok');
  });

  it('does not treat a qualifying pole time as a race duration', () => {
    const rows = [makeRow(0, '1', '01:33.733')];
    rows[0].bestLap = parseBestLap('01:38.321', 1, 0.8);
    const result = validateScoreboard(rows, 'quali');
    expect(result.rows[0].result.status).toBe('ok');
    expect(result.rows[0].bestLap.status).toBe('ok');
    expect(result.review.fields).toEqual([]);
  });

  it('downgrades a gap larger than the absolute time in the crop', () => {
    const rows = [
      makeRow(0, '1', '01:30.000'),
      makeRow(1, '2', '+2.000'),
      makeRow(2, '3', '+1:35.000'),
    ];
    rows[0].bestLap = parseBestLap('01:25.000', 1, 0.8);
    rows[1].bestLap = parseBestLap('01:25.500', 1, 0.8);
    rows[2].bestLap = parseBestLap('01:26.000', 1, 0.8);
    const result = validateScoreboard(rows, 'race');
    expect(result.rows[0].result.status).toBe('ok');
    expect(result.rows[1].result.status).toBe('ok');
    expect(result.rows[2].result.status).toBe('low_confidence');
    expect(result.rows[2].result.ms).toBeNull();
    expect(result.rows[2].result.raw).toBe('+1:35.000');
    expect(result.review.fields).toContainEqual({ row: 2, field: 'result', reason: 'gap_exceeds_time' });
  });

  it('attributes a gap inversion to the spike instead of cascading', () => {
    const rows = [
      makeRow(0, '1', ''),
      makeRow(1, '2', '+1.000'),
      makeRow(2, '3', '+9.000'), // spike (OCR misread)
      makeRow(3, '4', '+1.800'),
      makeRow(4, '5', '+2.100'),
    ];
    const result = validateScoreboard(rows, 'quali');
    expect(result.rows[2].result.status).toBe('low_confidence');
    expect(result.rows[2].result.ms).toBeNull();
    expect(result.rows[2].result.raw).toBe('+9.000');
    expect(result.review.fields.filter((i) => i.reason === 'gap_not_monotonic')).toEqual([
      { row: 2, field: 'result', reason: 'gap_not_monotonic' },
    ]);
    for (const i of [1, 3, 4]) expect(result.rows[i].result.status).toBe('ok');
  });

  it('downgrades the dropped gap when no spike attribution applies', () => {
    const rows = [
      makeRow(0, '1', ''),
      makeRow(1, '2', '+1.000'),
      makeRow(2, '3', '+5.000'),
      makeRow(3, '4', '+2.000'),
    ];
    const result = validateScoreboard(rows, 'quali');
    expect(result.rows[1].result.status).toBe('ok');
    expect(result.rows[2].result.status).toBe('ok');
    expect(result.rows[3].result.status).toBe('low_confidence');
    expect(result.rows[3].result.ms).toBeNull();
    expect(result.review.fields).toContainEqual({ row: 3, field: 'result', reason: 'gap_not_monotonic' });
  });

  it('downgrades a non-increasing position while keeping its raw text', () => {
    const rows = [makeRow(0, '1', ''), makeRow(1, '1', '+0.500')];
    const result = validateScoreboard(rows, 'quali');
    expect(result.rows[1].pos.status).toBe('low_confidence');
    expect(result.rows[1].pos.value).toBeNull();
    expect(result.rows[1].pos.raw).toBe('1');
    expect(result.review.fields).toContainEqual({ row: 1, field: 'pos', reason: 'position_not_increasing' });
  });
});

describe('evaluateScoreboard', () => {
  it('counts a blank pole-row result as correct when truth is empty', () => {
    const truth: GroundTruth = {
      session: 'quali',
      rows: [
        {
          pos: 1,
          number: '10',
          driver: 'Driver',
          result: { raw: '', kind: 'empty' },
          bestLap: { raw: '01:30.000', status: 'ok' },
        },
      ],
    };
    const pred = validateScoreboard([makeRow(0, '1', '')], 'quali');
    const report = evaluateScoreboard(pred, truth);
    expect(report.rowsExact).toBe(1);
    expect(report.coreRowsExact).toBe(1);
    expect(report.fields.result).toEqual({ correct: 1, wrongAccepted: 0, abstained: 0, total: 1 });
  });

  it('counts a core row exact even when the optional driver differs', () => {
    const truth: GroundTruth = {
      session: 'quali',
      rows: [
        {
          pos: 1,
          number: '10',
          driver: 'Expected Name',
          result: { raw: '', kind: 'empty' },
          bestLap: { raw: '01:30.000', status: 'ok' },
        },
      ],
    };
    const pred = validateScoreboard([makeRow(0, '1', '')], 'quali');
    const report = evaluateScoreboard(pred, truth);
    expect(report.fields.driver.wrongAccepted).toBe(1);
    expect(report.rowsExact).toBe(0);
    expect(report.coreRowsExact).toBe(1);
  });
});
