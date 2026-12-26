import { DEFAULT_THRESHOLDS } from '@hevy/core';
import { MODEL_NAME } from '../lib/brand';
import { IconAlert } from './icons';

export function PreviewEmpty() {
  return (
    <div className="preview-empty">
      <div className="preview-empty-art" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      <p>Aucune image chargée.</p>
      <p className="muted small">Commence par un exemple pour voir le pipeline en action.</p>
    </div>
  );
}

export function ResultsEmpty() {
  const badges = Math.round(DEFAULT_THRESHOLDS.numberConfidence * 100);
  const pos = Math.round(DEFAULT_THRESHOLDS.posConfidence * 100);
  const times = Math.round(DEFAULT_THRESHOLDS.resultConfidence * 100);
  const names = Math.round(DEFAULT_THRESHOLDS.nameConfidence * 100);
  return (
    <div className="results-empty">
      <div className="results-empty-glyph" aria-hidden>
        <span>P1</span>
        <span>#86</span>
        <span>Fadlur</span>
        <span>14:51.623</span>
        <span>01:36.759</span>
      </div>
      <p>Dépose une capture croppée à gauche pour lancer l’extraction.</p>
      <p className="muted small">
        Moteur embarqué&nbsp;: {MODEL_NAME} (2 mini-réseaux, ~2 Mo) · seuils de confiance badges {badges} % ·
        positions {pos} % · chronos {times} % · noms {names} %
      </p>
    </div>
  );
}

export function ResultsSkeleton() {
  return (
    <div className="results-skeleton" aria-hidden>
      {Array.from({ length: 6 }).map((_, i) => (
        <div className="skeleton-row" key={i}>
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
      ))}
      <p className="skeleton-note">Lecture des cellules en cours…</p>
    </div>
  );
}

/** Used when the scoreboard was parsed but no row passed layout detection. */
export function LayoutFailure() {
  return (
    <div className="layout-fail">
      <div className="layout-fail-icon">
        <IconAlert />
      </div>
      <h3>Tableau non détecté</h3>
      <p>
        Le cadrage ne correspond pas à un bloc de résultats lisible. Vérifie qu’on voit bien la colonne des
        positions à gauche et le meilleur tour à droite, avec un fond sombre uni.
      </p>
    </div>
  );
}
