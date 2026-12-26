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
const RACE_TIME_MIN_MS = 20_000;
const GAP_MAX_MS = 3_600_000;
/** Best laps in a crop should stay within ±25 % of their median (gross misread guard). */
const BEST_LAP_OUTLIER_RATIO = 0.25;
const MIN_LAPS_FOR_OUTLIER = 3;
const GAP_MONOTONIC_TOLERANCE_MS = 5;

type DowngradableField = 'pos' | 'result' | 'bestLap';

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

function cloneRow(row: ScoreboardRow): ScoreboardRow {
  return {
    ...row,
    pos: { ...row.pos },
    number: { ...row.number },
    driver: { ...row.driver },
    result: { ...row.result },
    bestLap: { ...row.bestLap, fastestVisible: false },
  };
}

/**
 * Withhold a suspicious value: keep `raw` untouched, flag the cell for review.
 * Never rewrites a value; only status/value (ms) are downgraded.
 */
function downgrade(
  row: ScoreboardRow,
  field: DowngradableField,
  reason: string,
  issues: ReviewIssue[],
): void {
  if (field === 'pos') {
    if (row.pos.status !== 'ok') return;
    row.pos.status = 'low_confidence';
    row.pos.value = null;
  } else if (field === 'result') {
    if (row.result.status !== 'ok') return;
    row.result.status = 'low_confidence';
    row.result.ms = null;
  } else {
    if (row.bestLap.status !== 'ok') return;
    row.bestLap.status = 'low_confidence';
    row.bestLap.ms = null;
    row.bestLap.fastestVisible = false;
  }
  pushIssue(issues, row.index, field, reason);
}

/**
 * Apply deterministic business rules to parsed rows:
 *  - surface every field that is not safely decoded
 *  - plausibility bounds (times, gaps, best laps) and relative best-lap outliers
 *  - cross-field coherence: best lap ≤ total race time, gap < total time
 *  - positions must strictly increase (gaps are suspicious but allowed)
 *  - gaps should be non-decreasing down the order (spike vs drop attribution)
 *  - compute the fastest visible lap among valid best laps
 *
 * Coherence issues downgrade the offending cell to `low_confidence` (raw kept)
 * instead of rewriting anything, so an inconsistent value is never exported as ok.
 */
export function validateScoreboard(rows: ScoreboardRow[], session: Session): ScoreboardResult {
  const issues: ReviewIssue[] = [];
  const outRows = rows.map(cloneRow);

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
    }
  }

  // 1) Absolute plausibility bounds.
  for (const row of outRows) {
    if (row.result.status === 'ok') {
      if (
        row.result.kind === 'time' &&
        row.result.ms !== null &&
        row.result.ms < RACE_TIME_MIN_MS
      ) {
        downgrade(row, 'result', 'time_implausible', issues);
      } else if (
        row.result.kind === 'gap' &&
        row.result.ms !== null &&
        row.result.ms > GAP_MAX_MS
      ) {
        downgrade(row, 'result', 'gap_implausible', issues);
      }
    }
    if (
      row.bestLap.status === 'ok' &&
      row.bestLap.ms !== null &&
      (row.bestLap.ms < BEST_LAP_MIN_MS || row.bestLap.ms > BEST_LAP_MAX_MS)
    ) {
      downgrade(row, 'bestLap', 'bestLap_implausible', issues);
    }
  }

  // 2) Same-row coherence: a lap cannot be slower than a whole race time.
  // Qualifying poles can display an absolute lap time instead of a gap, so the
  // rule only applies outside qualifying.
  if (session !== 'quali') {
    for (const row of outRows) {
      if (
        row.result.status === 'ok' &&
        row.result.kind === 'time' &&
        row.result.ms !== null &&
        row.bestLap.status === 'ok' &&
        row.bestLap.ms !== null &&
        row.bestLap.ms > row.result.ms
      ) {
        downgrade(row, 'result', 'result_before_bestLap', issues);
        downgrade(row, 'bestLap', 'bestLap_after_result', issues);
      }
    }
  }

  // 3) Relative best-lap guard: ignore gross outliers vs the crop median.
  const lapValues = outRows
    .filter((r) => r.bestLap.status === 'ok' && r.bestLap.ms !== null)
    .map((r) => r.bestLap.ms as number)
    .sort((a, b) => a - b);
  if (lapValues.length >= MIN_LAPS_FOR_OUTLIER) {
    const mid = Math.floor(lapValues.length / 2);
    const median =
      lapValues.length % 2 === 0 ? (lapValues[mid - 1] + lapValues[mid]) / 2 : lapValues[mid];
    const low = median * (1 - BEST_LAP_OUTLIER_RATIO);
    const high = median * (1 + BEST_LAP_OUTLIER_RATIO);
    for (const row of outRows) {
      if (row.bestLap.status !== 'ok' || row.bestLap.ms === null) continue;
      if (row.bestLap.ms < low || row.bestLap.ms > high) {
        downgrade(row, 'bestLap', 'bestLap_outlier', issues);
      }
    }
  }

  // 4) A gap cannot exceed an absolute race/leader time shown in the crop.
  const timeValues = outRows
    .filter((r) => r.result.status === 'ok' && r.result.kind === 'time' && r.result.ms !== null)
    .map((r) => r.result.ms as number);
  if (timeValues.length > 0) {
    const totalMs = Math.min(...timeValues);
    for (const row of outRows) {
      if (
        row.result.status === 'ok' &&
        row.result.kind === 'gap' &&
        row.result.ms !== null &&
        row.result.ms > totalMs
      ) {
        downgrade(row, 'result', 'gap_exceeds_time', issues);
      }
    }
  }

  // 5) Gap monotonicity, attributing an inversion to the spike or the drop so a
  // single misread does not cascade into its (correct) neighbours.
  const gaps: Array<{ row: ScoreboardRow; ms: number }> = [];
  for (const row of outRows) {
    if (row.result.status === 'ok' && row.result.kind === 'gap' && row.result.ms !== null) {
      gaps.push({ row, ms: row.result.ms });
    }
  }
  for (let i = 1; i < gaps.length; i++) {
    const prev = gaps[i - 1];
    const cur = gaps[i];
    if (cur.ms >= prev.ms - GAP_MONOTONIC_TOLERANCE_MS) continue;
    const next = gaps[i + 1];
    const prevIsSpike =
      next !== undefined &&
      next.ms >= cur.ms - GAP_MONOTONIC_TOLERANCE_MS &&
      next.ms < prev.ms - GAP_MONOTONIC_TOLERANCE_MS;
    if (prevIsSpike) downgrade(prev.row, 'result', 'gap_not_monotonic', issues);
    else downgrade(cur.row, 'result', 'gap_not_monotonic', issues);
  }

  // 6) Position ordering (only across rows whose position parsed safely).
  // A gap is only reported when the two rows are adjacent: a missing/low-confidence
  // position in between is already flagged and must not cascade into neighbours.
  const positions = outRows
    .filter((r) => r.pos.status === 'ok' && r.pos.value !== null)
    .map((r) => ({ row: r, value: r.pos.value as number }));
  for (let i = 1; i < positions.length; i++) {
    const prev = positions[i - 1];
    const cur = positions[i];
    const diff = cur.value - prev.value;
    if (diff <= 0) {
      downgrade(cur.row, 'pos', 'position_not_increasing', issues);
    } else if (diff > 1 && cur.row.index - prev.row.index === 1) {
      pushIssue(issues, cur.row.index, 'pos', 'position_gap');
    }
  }

  // Fastest visible lap: smallest valid best lap (after downgrades).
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
