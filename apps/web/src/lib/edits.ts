import type {
  CellKind,
  ReviewIssue,
  ScoreboardResult,
  ScoreboardRow,
} from '@hevy/core';
import {
  parseBestLap,
  parseDriver,
  parseNumber,
  parsePosition,
  parseResult,
  validateScoreboard,
} from '@hevy/core';

/** Apply a manual correction to a raw text field and re-run the validators. */
export function editScoreboardField(
  scoreboard: ScoreboardResult,
  rowIndex: number,
  field: CellKind,
  raw: string,
): ScoreboardResult {
  const rows = scoreboard.rows.map((row) => ({ ...row, bestLap: { ...row.bestLap } }));
  const row = rows[rowIndex];
  if (!row) return scoreboard;
  switch (field) {
    case 'pos':
      row.pos = parsePosition(raw, 1, 0);
      break;
    case 'number':
      row.number = parseNumber(raw, 1, 0);
      break;
    case 'driver':
      row.driver = parseDriver(raw, 1, 0);
      break;
    case 'result':
      row.result = parseResult(raw, 1, 0);
      break;
    case 'bestLap':
      row.bestLap = parseBestLap(raw, 1, 0);
      break;
  }
  return validateScoreboard(rows, scoreboard.session);
}

export function changeSession(scoreboard: ScoreboardResult, session: ScoreboardResult['session']): ScoreboardResult {
  return validateScoreboard(scoreboard.rows, session);
}

export function fieldNeedsReview(scoreboard: ScoreboardResult, rowIndex: number, field: CellKind): boolean {
  return scoreboard.review.fields.some((issue) => issue.row === rowIndex && issue.field === field);
}

export function rowNeedsReview(scoreboard: ScoreboardResult, rowIndex: number): boolean {
  return scoreboard.review.fields.some((issue) => issue.row === rowIndex);
}

/** Raw text drafts keyed by `${rowIndex}:${field}` so typing never loses spaces. */
export function buildDrafts(scoreboard: ScoreboardResult): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const row of scoreboard.rows) {
    drafts[`${row.index}:pos`] = row.pos.raw;
    drafts[`${row.index}:number`] = row.number.raw;
    drafts[`${row.index}:driver`] = row.driver.raw;
    drafts[`${row.index}:result`] = row.result.raw;
    drafts[`${row.index}:bestLap`] = row.bestLap.raw;
  }
  return drafts;
}

/** Group review issues by cell so each row/cell renders in O(1). */
export function groupReviewIssues(scoreboard: ScoreboardResult | null): Map<string, ReviewIssue[]> {
  const map = new Map<string, ReviewIssue[]>();
  for (const issue of scoreboard?.review.fields ?? []) {
    const key = `${issue.row}:${issue.field}`;
    const list = map.get(key);
    if (list) list.push(issue);
    else map.set(key, [issue]);
  }
  return map;
}

/** Raw value of a field (fallback when no draft exists yet). */
export function rawField(row: ScoreboardRow, field: CellKind): string {
  switch (field) {
    case 'pos':
      return row.pos.raw;
    case 'number':
      return row.number.raw;
    case 'driver':
      return row.driver.raw;
    case 'result':
      return row.result.raw;
    case 'bestLap':
      return row.bestLap.raw;
  }
}
