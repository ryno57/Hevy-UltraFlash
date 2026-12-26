import { useMemo } from 'react';
import type { CellKind, ScoreboardResult } from '@hevy/core';
import { groupReviewIssues, rowNeedsReview } from '../lib/edits';
import { FIELD_ORDER } from '../lib/hints';
import { ScoreCell } from './ScoreCell';

interface ResultsTableProps {
  scoreboard: ScoreboardResult;
  drafts: Record<string, string>;
  onEdit: (rowIndex: number, field: CellKind, raw: string) => void;
}

export function ResultsTable({ scoreboard, drafts, onEdit }: ResultsTableProps) {
  const reviewByCell = useMemo(() => groupReviewIssues(scoreboard), [scoreboard]);

  return (
    <div className="table-scroll">
      <div className="results-table">
        <div className="rt-head">
          <div>Pos</div>
          <div>N°</div>
          <div title="Optionnel : ton site peut retrouver le pilote officiel via le numéro">Pilote · optionnel</div>
          <div>Résultat / Écart</div>
          <div>Meilleur tour</div>
        </div>
        {scoreboard.rows.map((row) => {
          const rowFlagged = rowNeedsReview(scoreboard, row.index);
          return (
            <div className={`rt-row ${rowFlagged ? 'row-flagged' : ''}`} key={row.index}>
              {FIELD_ORDER.map((field) => {
                const key = `${row.index}:${field}`;
                return (
                  <ScoreCell
                    key={field}
                    row={row}
                    field={field}
                    draft={drafts[key]}
                    issues={reviewByCell.get(key) ?? []}
                    onEdit={onEdit}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
