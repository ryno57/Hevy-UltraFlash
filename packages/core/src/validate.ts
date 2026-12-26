import type {
  BestLapField,
  BestLapStatus,
  FieldStatus,
  ReviewFieldName,
  ReviewIssue,
  ScoreboardResult,
  ScoreboardRow,
  Session,
} from './types';

const BEST_LAP_MIN_MS = 20_000;
const BEST_LAP_MAX_MS = 600_000;

function pushIssue(issues: ReviewIssue[], row: number, field: ReviewFieldName, reason: string): void {
  if (issues.some((i) => i.row === row && i.field === field && i.reason === reason)) return;
  issues.push({ row, field, reason });
}

function statusReason(prefix: ReviewFieldName, status: FieldStatus | BestLapStatus): string {
  if (status === 'low_confidence') return 'low_confidence';
  if (status === 'empty') return `${prefix}_empty`;
  if (status === 'invalid') return `${prefix}_invalid`;
  if (status === 'unreadable') return `${prefix}_unreadable`;
  return `${prefix}_${status}`;
}

/**
 * Apply deterministic business rules to parsed rows:
 *  - surface every field that is not safely decoded
 *  - positions must strictly increase (gaps are suspicious but allowed)
 *  - gaps should be non-decreasing down the order
 *  - compute the fastest visible lap among valid best laps
 */
export function validateScoreboard(rows: ScoreboardRow[], session: Session): ScoreboardResult {
  const issues: ReviewIssue[] = [];
  const outRows: ScoreboardRow[] = rows.map((row) => ({
    ...row,
    bestLap: { ...row.bestLap, fastestVisible: false },
  }));

  // Field-level statuses.
  for (const row of outRows) {
    const i = row.index;
    if (row.pos.status !== 'ok') pushIssue(issues, i, 'pos', statusReason('pos', row.pos.status));
    if (row.number.status !== 'ok') {
      pushIssue(issues, i, 'number', statusReason('number', row.number.status));
    }
    // `driver` is optional/indicative: a doubtful name never blocks review
    // (the site resolves the official name from the rider number).
    if (row.result.status !== 'ok') {
      // In qualifying the pole row legitimately has no gap/time in this column.
      const poleBlank =
        session === 'quali' && row.pos.status === 'ok' && row.pos.value === 1 && row.result.kind === 'empty';
      if (!poleBlank) pushIssue(issues, i, 'result', statusReason('result', row.result.status));
    } else if (row.result.kind === 'unknown') {
      pushIssue(issues, i, 'result', 'result_unparsed');
    }
    if (row.bestLap.status === 'low_confidence') {
      pushIssue(issues, i, 'bestLap', 'low_confidence');
    } else if (row.bestLap.status === 'unreadable' || row.bestLap.status === 'invalid') {
      pushIssue(issues, i, 'bestLap', 'bestLap_invalid');
    } else if (row.bestLap.status === 'empty') {
      pushIssue(issues, i, 'bestLap', 'bestLap_empty');
    } else if (row.bestLap.status === 'ok') {
      if (row.bestLap.ms === null) {
        pushIssue(issues, i, 'bestLap', 'bestLap_invalid');
      } else if (row.bestLap.ms < BEST_LAP_MIN_MS || row.bestLap.ms > BEST_LAP_MAX_MS) {
        pushIssue(issues, i, 'bestLap', 'bestLap_implausible');
      }
    }
  }

  // Position ordering (only across rows whose position parsed safely).
  // A gap is only reported when the two rows are adjacent: a missing/low-confidence
  // position in between is already flagged and must not cascade into neighbours.
  let prevPos: { value: number; row: number } | null = null;
  for (const row of outRows) {
    if (row.pos.status !== 'ok' || row.pos.value === null) continue;
    if (prevPos) {
      const diff = row.pos.value - prevPos.value;
      if (diff <= 0) pushIssue(issues, row.index, 'pos', 'position_not_increasing');
      else if (diff > 1 && row.index - prevPos.row === 1) {
        pushIssue(issues, row.index, 'pos', 'position_gap');
      }
    }
    prevPos = { value: row.pos.value, row: row.index };
  }

  // Gap monotonicity (cumulative gaps grow down the classification).
  let prevGap: { ms: number; row: number } | null = null;
  for (const row of outRows) {
    if (row.result.status !== 'ok' || row.result.kind !== 'gap' || row.result.ms === null) continue;
    if (prevGap && row.result.ms < prevGap.ms - 5) {
      pushIssue(issues, row.index, 'result', 'gap_not_monotonic');
    }
    prevGap = { ms: row.result.ms, row: row.index };
  }

  // Time / result sanity: absolute race times should at least be plausible.
  for (const row of outRows) {
    if (row.result.status !== 'ok') continue;
    if (row.result.kind === 'time' && row.result.ms !== null && row.result.ms < 20_000) {
      pushIssue(issues, row.index, 'result', 'time_implausible');
    }
    if (row.result.kind === 'gap' && row.result.ms !== null && row.result.ms > 3_600_000) {
      pushIssue(issues, row.index, 'result', 'gap_implausible');
    }
  }

  // Fastest visible lap: smallest valid best lap.
  let minMs: number | null = null;
  for (const row of outRows) {
    if (row.bestLap.status === 'ok' && row.bestLap.ms !== null) {
      if (minMs === null || row.bestLap.ms < minMs) minMs = row.bestLap.ms;
    }
  }
  if (minMs !== null) {
    for (const row of outRows) {
      const bl: BestLapField = row.bestLap;
      bl.fastestVisible = bl.status === 'ok' && bl.ms === minMs;
    }
  }

  return {
    schema: 1,
    session,
    rows: outRows,
    review: { needed: issues.length > 0, fields: issues },
  };
}
