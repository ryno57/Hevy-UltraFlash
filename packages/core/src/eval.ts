import { parseBestLap, parseResult } from './parse';
import type { GroundTruth, GroundTruthRow, ScoreboardResult, ScoreboardRow } from './types';

export type EvalField = 'pos' | 'number' | 'driver' | 'result' | 'bestLap';

export interface FieldCounts {
  correct: number;
  /** Predicted with status=ok but wrong: the dangerous "silent error" class. */
  wrongAccepted: number;
  /** Flagged for review / missing / unreadable. */
  abstained: number;
  total: number;
}

export interface RowComparison {
  row: number;
  fields: Record<EvalField, 'correct' | 'wrong' | 'abstained'>;
}

export interface EvalReport {
  fields: Record<EvalField, FieldCounts>;
  rows: RowComparison[];
  /** Rows where every field (including optional driver) is correct. */
  rowsExact: number;
  /** Rows where the critical fields (pos, number, result, bestLap) are all correct. */
  coreRowsExact: number;
  rowsTotal: number;
  rowCountMismatch: { predicted: number; expected: number } | null;
}

function isCoreExact(row: RowComparison): boolean {
  return (
    row.fields.pos === 'correct' &&
    row.fields.number === 'correct' &&
    row.fields.result === 'correct' &&
    row.fields.bestLap === 'correct'
  );
}

function expectedResult(truth: GroundTruthRow['result']) {
  return parseResult(truth.raw, 1, 0);
}

function compareRow(pred: ScoreboardRow, truth: GroundTruthRow): Record<EvalField, 'correct' | 'wrong' | 'abstained'> {
  const expResult = expectedResult(truth.result);
  const expBest = parseBestLap(truth.bestLap.raw, 1, 0);

  const pos: 'correct' | 'wrong' | 'abstained' =
    pred.pos.status !== 'ok' || pred.pos.value === null
      ? 'abstained'
      : pred.pos.value === Number(truth.pos)
        ? 'correct'
        : 'wrong';

  const number: 'correct' | 'wrong' | 'abstained' =
    pred.number.status !== 'ok' || pred.number.value === null
      ? 'abstained'
      : pred.number.value === String(truth.number)
        ? 'correct'
        : 'wrong';

  const driver: 'correct' | 'wrong' | 'abstained' =
    pred.driver.status !== 'ok' || pred.driver.value === null
      ? 'abstained'
      : pred.driver.value === truth.driver
        ? 'correct'
        : 'wrong';

  let result: 'correct' | 'wrong' | 'abstained';
  if (expResult.kind === 'empty') {
    // A blank result cell is the truth (e.g. pole row in qualifying).
    result = pred.result.kind === 'empty' ? 'correct' : pred.result.status === 'ok' ? 'wrong' : 'abstained';
  } else if (pred.result.status !== 'ok') {
    result = 'abstained';
  } else if (pred.result.kind !== expResult.kind) {
    result = 'wrong';
  } else if (pred.result.kind === 'status') {
    result = pred.result.code === expResult.code ? 'correct' : 'wrong';
  } else if (pred.result.kind === 'lap_gap') {
    result = pred.result.laps === expResult.laps ? 'correct' : 'wrong';
  } else {
    result = pred.result.ms !== null && pred.result.ms === expResult.ms ? 'correct' : 'wrong';
  }

  let bestLap: 'correct' | 'wrong' | 'abstained';
  if (expBest.status === 'no_lap') {
    bestLap = pred.bestLap.status === 'no_lap' ? 'correct' : pred.bestLap.status === 'ok' ? 'wrong' : 'abstained';
  } else if (pred.bestLap.status !== 'ok' || pred.bestLap.ms === null) {
    bestLap = 'abstained';
  } else {
    bestLap = pred.bestLap.ms === expBest.ms ? 'correct' : 'wrong';
  }

  return { pos, number, driver, result, bestLap };
}

/** Compare a prediction against ground truth (same row order). */
export function evaluateScoreboard(pred: ScoreboardResult, truth: GroundTruth): EvalReport {
  const fields: Record<EvalField, FieldCounts> = {
    pos: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
    number: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
    driver: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
    result: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
    bestLap: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
  };
  const rows: RowComparison[] = [];
  const total = truth.rows.length;

  for (let i = 0; i < total; i++) {
    const t = truth.rows[i];
    const p = pred.rows[i];
    if (!p) {
      for (const f of Object.keys(fields) as EvalField[]) {
        fields[f].total++;
        fields[f].abstained++;
      }
      rows.push({
        row: i,
        fields: { pos: 'abstained', number: 'abstained', driver: 'abstained', result: 'abstained', bestLap: 'abstained' },
      });
      continue;
    }
    const cmp = compareRow(p, t);
    for (const f of Object.keys(fields) as EvalField[]) {
      fields[f].total++;
      if (cmp[f] === 'correct') fields[f].correct++;
      else if (cmp[f] === 'wrong') fields[f].wrongAccepted++;
      else fields[f].abstained++;
    }
    rows.push({ row: i, fields: cmp });
  }

  const rowsExact = rows.filter((r) =>
    (Object.keys(r.fields) as EvalField[]).every((f) => r.fields[f] === 'correct'),
  ).length;

  return {
    fields,
    rows,
    rowsExact,
    coreRowsExact: rows.filter(isCoreExact).length,
    rowsTotal: total,
    rowCountMismatch:
      pred.rows.length !== truth.rows.length
        ? { predicted: pred.rows.length, expected: truth.rows.length }
        : null,
  };
}

export function mergeEvalReports(reports: EvalReport[]): EvalReport {
  const merged: EvalReport = {
    fields: {
      pos: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
      number: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
      driver: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
      result: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
      bestLap: { correct: 0, wrongAccepted: 0, abstained: 0, total: 0 },
    },
    rows: [],
    rowsExact: 0,
    coreRowsExact: 0,
    rowsTotal: 0,
    rowCountMismatch: null,
  };
  for (const r of reports) {
    for (const f of Object.keys(merged.fields) as EvalField[]) {
      const a = merged.fields[f];
      const b = r.fields[f];
      a.correct += b.correct;
      a.wrongAccepted += b.wrongAccepted;
      a.abstained += b.abstained;
      a.total += b.total;
    }
    merged.rowsExact += r.rowsExact;
    merged.coreRowsExact += r.coreRowsExact;
    merged.rowsTotal += r.rowsTotal;
    if (r.rowCountMismatch) merged.rowCountMismatch = r.rowCountMismatch;
  }
  return merged;
}
