import type { CellKind, ReviewIssue, ScoreboardRow } from '@hevy/core';
import { rawField } from '../lib/edits';
import { FIELD_LABELS, REASON_LABELS, hintFor } from '../lib/hints';
import { IconStar } from './icons';

interface ScoreCellProps {
  row: ScoreboardRow;
  field: CellKind;
  draft: string | undefined;
  issues: ReviewIssue[];
  onEdit: (rowIndex: number, field: CellKind, raw: string) => void;
}

/** One editable cell of the results table + its status hint. */
export function ScoreCell({ row, field, draft, issues, onEdit }: ScoreCellProps) {
  const flagged = issues.length > 0;
  const hint = hintFor(row, field, issues);
  const fastest = field === 'bestLap' && row.bestLap.fastestVisible;
  const noLap = field === 'bestLap' && row.bestLap.status === 'no_lap';
  const title = flagged
    ? issues.map((issue) => REASON_LABELS[issue.reason] ?? issue.reason).join(' · ')
    : undefined;

  return (
    <div
      className={`rt-cell cell-${field} ${flagged ? 'cell-flagged' : ''} ${fastest ? 'cell-fastest' : ''} ${noLap ? 'cell-nolap' : ''}`}
      title={title}
    >
      <div className="cell-input-wrap">
        <input
          className="cell-input"
          value={draft ?? rawField(row, field)}
          onChange={(e) => onEdit(row.index, field, e.target.value)}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-label={`${FIELD_LABELS[field]} ligne ${row.index + 1}`}
          aria-invalid={flagged}
        />
        {flagged && (
          <span className="cell-flag" aria-hidden>
            !
          </span>
        )}
      </div>
      <div className={`cell-hint ${flagged ? 'hint-flagged' : ''} ${fastest ? 'hint-fastest' : ''}`}>
        {fastest && <IconStar />} {hint}
      </div>
    </div>
  );
}
