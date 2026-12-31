import type { CellKind, PipelineResult, ReviewIssue, ScoreboardRow } from '@hevy/core';

export const FIELD_ORDER: CellKind[] = ['pos', 'number', 'driver', 'result', 'bestLap'];

export const FIELD_LABELS: Record<CellKind, string> = {
  pos: 'Position',
  number: 'Numéro',
  driver: 'Pilote',
  result: 'Résultat',
  bestLap: 'Meilleur tour',
};

export const REASON_LABELS: Record<string, string> = {
  low_confidence: 'Confiance faible',
  pos_empty: 'Position manquante',
  pos_invalid: 'Position invalide',
  number_empty: 'Numéro manquant',
  number_invalid: 'Numéro invalide',
  driver_empty: 'Pilote manquant',
  driver_invalid: 'Pilote invalide',
  result_empty: 'Résultat manquant',
  result_invalid: 'Résultat illisible',
  result_unparsed: 'Résultat non reconnu',
  bestLap_empty: 'Meilleur tour manquant',
  bestLap_invalid: 'Meilleur tour illisible',
  bestLap_implausible: 'Meilleur tour invraisemblable',
  position_not_increasing: 'Positions non croissantes',
  position_gap: 'Position sautée',
  gap_not_monotonic: 'Écarts incohérents',
  time_implausible: 'Temps invraisemblable',
  gap_implausible: 'Écart invraisemblable',
  layout_not_found: 'Tableau non détecté — vérifie le cadrage',
};

export const LAYOUT_WARNING_LABELS: Record<string, string> = {
  image_too_small: 'Image trop petite — refais une capture à une résolution plus élevée.',
  not_cropped_scoreboard:
    'Tableau non détecté — les écrans de résultats MotoGP 20 complets sont acceptés automatiquement ; sinon dépose uniquement le bloc de résultats (positions → meilleur tour).',
  no_rows_detected: 'Aucune ligne détectée — recadre le bloc de résultats (positions à gauche, meilleur tour à droite).',
  irregular_row_pitch: 'Interlignes irréguliers — vérifie que toutes les lignes du tableau sont visibles et alignées.',
  badge_fallback: 'Colonne des numéros peu nette — vérifie le cadrage ou la netteté de la capture.',
  suspicious_scale: 'Échelle inhabituelle — recadre le tableau complet sans marge inutile.',
};

export const QUALITY_ISSUE_LABELS: Record<string, string> = {
  low_resolution: 'Résolution faible : les lignes sont trop petites — refais une capture plus grande ou recadre plus serré.',
  blurry: 'Image floue : attends que l’écran soit net ou capture à une résolution supérieure.',
};

/** Friendly crop/quality advice shown above the preview (layout + quality warnings). */
export function inputAdvice(pipeline: PipelineResult): string[] {
  const advice: string[] = [];
  for (const code of pipeline.layout.warnings) {
    advice.push(LAYOUT_WARNING_LABELS[code] ?? `Avertissement de cadrage : ${code}`);
  }
  for (const code of pipeline.quality?.issues ?? []) {
    advice.push(QUALITY_ISSUE_LABELS[code] ?? `Qualité d’image : ${code}`);
  }
  return advice;
}

export function formatMs(ms: number): string {
  return `${(ms / 1000).toFixed(3)} s`;
}

export function formatLapMs(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/** Short secondary label under a table cell. */
export function hintFor(row: ScoreboardRow, field: CellKind, rowIssues: ReviewIssue[]): string {
  switch (field) {
    case 'pos': {
      if (row.pos.status === 'ok' && row.pos.value !== null) return `P${row.pos.value}`;
      break;
    }
    case 'number': {
      if (row.number.status === 'ok' && row.number.value !== null) return `#${row.number.value}`;
      break;
    }
    case 'driver': {
      // Optional field: never blocks, only a hint (official name comes from the number).
      if (row.driver.status === 'ok') {
        if (row.driver.match) return `optionnel · corrigé → ${row.driver.match.name}`;
        return 'optionnel · indicatif';
      }
      if (row.driver.status === 'low_confidence') return 'optionnel · confiance faible';
      if (row.driver.status === 'empty') return 'optionnel · non lu';
      return 'optionnel · à vérifier';
    }
    case 'result': {
      if (row.result.status === 'ok') {
        if (row.result.kind === 'time' && row.result.ms !== null) return formatMs(row.result.ms);
        if (row.result.kind === 'gap' && row.result.ms !== null) return `+${formatMs(row.result.ms)}`;
        if (row.result.kind === 'lap_gap') {
          const laps = row.result.laps ?? 0;
          return `+${row.result.laps ?? '?'} tour${laps > 1 ? 's' : ''}`;
        }
        if (row.result.kind === 'status') {
          if (row.result.code === 'no_time') return 'pas de temps';
          return (row.result.code ?? '').toUpperCase();
        }
      }
      break;
    }
    case 'bestLap': {
      if (row.bestLap.status === 'ok' && row.bestLap.ms !== null) {
        return row.bestLap.fastestVisible
          ? `${formatLapMs(row.bestLap.ms)} · plus rapide`
          : formatLapMs(row.bestLap.ms);
      }
      if (row.bestLap.status === 'no_lap') return 'pas de tour';
      break;
    }
  }

  const issue = rowIssues[0];
  if (issue) {
    if (field === 'pos' || field === 'number') {
      const status = field === 'pos' ? row.pos.status : row.number.status;
      if (status === 'empty') return 'manquant';
      if (status === 'invalid') return 'invalide';
      return 'doute';
    }
    return REASON_LABELS[issue.reason] ?? issue.reason;
  }

  const status =
    field === 'bestLap'
      ? row.bestLap.status
      : field === 'pos'
        ? row.pos.status
        : field === 'number'
          ? row.number.status
          : row.result.status;
  if (status === 'empty') return 'vide';
  if (status === 'low_confidence') return 'confiance faible';
  return 'à vérifier';
}

export function chipClass(issue: ReviewIssue): string {
  if (
    issue.reason.includes('increasing') ||
    issue.reason.includes('not_monotonic') ||
    issue.reason.includes('gap') ||
    issue.reason.includes('invalid') ||
    issue.reason.includes('layout')
  ) {
    return 'chip chip-danger';
  }
  return 'chip chip-warn';
}
