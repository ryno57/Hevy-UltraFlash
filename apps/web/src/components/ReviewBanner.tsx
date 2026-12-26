import type { ScoreboardResult } from '@hevy/core';
import { FIELD_LABELS, REASON_LABELS, chipClass } from '../lib/hints';
import { IconAlert, IconCheck } from './icons';

export function ReviewBanner({ scoreboard }: { scoreboard: ScoreboardResult }) {
  if (!scoreboard.review.needed) {
    return (
      <div className="review-banner review-ok">
        <IconCheck />
        <span>Lecture cohérente : positions, chronos et meilleur tour vérifiés. Prêt à exporter.</span>
      </div>
    );
  }

  const issues = scoreboard.review.fields;
  return (
    <div className="review-banner review-warn">
      <div className="review-title">
        <IconAlert />
        <span>
          <strong>{issues.length}</strong> point{issues.length > 1 ? 's' : ''} à vérifier avant d’exporter
        </span>
      </div>
      <div className="review-chips">
        {issues.slice(0, 12).map((issue, i) => (
          <span key={i} className={chipClass(issue)}>
            {issue.row >= 0 ? `Ligne ${issue.row + 1} · ` : ''}
            {FIELD_LABELS[issue.field]} — {REASON_LABELS[issue.reason] ?? issue.reason}
          </span>
        ))}
        {issues.length > 12 && <span className="chip chip-more">+{issues.length - 12} autres</span>}
      </div>
    </div>
  );
}
