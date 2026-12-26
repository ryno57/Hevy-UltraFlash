import type { CellKind, ScoreboardResult } from '@hevy/core';
import type { SessionChoice } from '../hooks/useScoreboardSession';
import { downloadTextFile, scoreboardToCsv } from '../lib/export';
import { LayoutFailure, ResultsEmpty, ResultsSkeleton } from './EmptyStates';
import { JsonDetails } from './JsonDetails';
import { ResultsTable } from './ResultsTable';
import { ReviewBanner } from './ReviewBanner';
import { IconCopy, IconDownload } from './icons';

interface ResultsPanelProps {
  scoreboard: ScoreboardResult | null;
  busy: boolean;
  drafts: Record<string, string>;
  sessionChoice: SessionChoice;
  jsonText: string;
  baseName: string;
  copied: boolean;
  canExport: boolean;
  onEdit: (rowIndex: number, field: CellKind, raw: string) => void;
  onSessionChange: (value: SessionChoice) => void;
  onCopy: () => void;
}

/** Right-hand card: session selector, exports, review banner, editable table and JSON. */
export function ResultsPanel({
  scoreboard,
  busy,
  drafts,
  sessionChoice,
  jsonText,
  baseName,
  copied,
  canExport,
  onEdit,
  onSessionChange,
  onCopy,
}: ResultsPanelProps) {
  const rows = scoreboard?.rows ?? [];
  const showTable = Boolean(scoreboard && !busy && rows.length > 0);

  return (
    <section className="card results-card">
      <div className="card-head results-head">
        <div>
          <h2>Classement extrait</h2>
          <p className="card-sub">
            {scoreboard
              ? rows.length > 0
                ? 'Corrige directement une cellule : le JSON et les contrôles se mettent à jour.'
                : 'Aucune ligne détectée.'
              : 'Les champs éditables et le JSON apparaîtront ici.'}
          </p>
        </div>
        <div className="results-tools">
          <label className="select-wrap" title="Utilisé seulement pour les contrôles de cohérence">
            <span>Session</span>
            <select
              value={sessionChoice}
              disabled={busy}
              onChange={(e) => onSessionChange(e.target.value as SessionChoice)}
            >
              <option value="auto">Auto</option>
              <option value="race">Course</option>
              <option value="quali">Qualifications</option>
              <option value="sprint">Sprint</option>
            </select>
          </label>
          <div className="export-group">
            <button type="button" className="btn btn-ghost btn-sm" disabled={!canExport} onClick={onCopy}>
              <IconCopy /> {copied ? 'Copié !' : 'Copier JSON'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!canExport}
              onClick={() => downloadTextFile(`${baseName}.json`, jsonText, 'application/json')}
            >
              <IconDownload /> JSON
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!canExport}
              onClick={() => {
                if (scoreboard) downloadTextFile(`${baseName}.csv`, scoreboardToCsv(scoreboard), 'text/csv');
              }}
            >
              <IconDownload /> CSV
            </button>
          </div>
        </div>
      </div>

      {!scoreboard && !busy && <ResultsEmpty />}
      {busy && <ResultsSkeleton />}
      {scoreboard && !busy && rows.length === 0 && <LayoutFailure />}
      {showTable && scoreboard && (
        <>
          <ReviewBanner scoreboard={scoreboard} />
          <ResultsTable scoreboard={scoreboard} drafts={drafts} onEdit={onEdit} />
          <JsonDetails json={jsonText} />
        </>
      )}
    </section>
  );
}
