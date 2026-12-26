import type { ScoreboardResult } from '@hevy/core';

export function scoreboardToCsv(scoreboard: ScoreboardResult): string {
  const header = [
    'pos',
    'number',
    'driver',
    'result_raw',
    'result_kind',
    'result_ms',
    'result_code',
    'best_lap_raw',
    'best_lap_ms',
    'best_lap_status',
    'fastest_visible',
    'needs_review',
  ];
  const esc = (value: string | number | boolean | null | undefined): string => {
    if (value === null || value === undefined) return '';
    const s = String(value);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(',')];
  for (const row of scoreboard.rows) {
    const needsReview = scoreboard.review.fields.some((issue) => issue.row === row.index);
    lines.push(
      [
        row.pos.value,
        row.number.value,
        row.driver.value,
        row.result.raw,
        row.result.kind,
        row.result.ms,
        row.result.code ?? '',
        row.bestLap.raw,
        row.bestLap.ms,
        row.bestLap.status,
        row.bestLap.fastestVisible,
        needsReview,
      ]
        .map(esc)
        .join(','),
    );
  }
  return lines.join('\n') + '\n';
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
