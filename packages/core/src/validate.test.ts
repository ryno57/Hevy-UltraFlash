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
