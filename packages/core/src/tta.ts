import type {
  CellKind,
  DetectionThresholds,
  InkCrop,
  PreparedCell,
  Recognition,
  RecognizeBatch,
} from './types';

/**
 * Adaptive test-time augmentation (TTA) for borderline numeric cells.
 *
 * Only cells whose confidence sits near their field threshold get extra OCR
 * passes on horizontally shifted crops (the same ±1–2 px jitter the model saw
 * during training). Safe cells keep the single-pass cost. Confident agreement
 * raises a borderline confidence; any disagreement penalises it below every
 * threshold (agreement²), so a disputed cell is always flagged for review.
 */
export const TTA_SHIFTS = [-2, 2] as const;
/** Trigger when confidence is below `fieldThreshold + TTA_MARGIN`. */
export const TTA_MARGIN = 0.1;
/** Below this fraction of the field threshold the read is hopeless, not borderline. */
export const TTA_MIN_CONFIDENCE_RATIO = 0.4;

export function thresholdForKind(kind: CellKind, thresholds: DetectionThresholds): number {
  switch (kind) {
    case 'pos':
      return thresholds.posConfidence;
    case 'number':
      return thresholds.numberConfidence;
    case 'result':
      return thresholds.resultConfidence;
    case 'bestLap':
      return thresholds.bestLapConfidence;
    case 'driver':
      return thresholds.nameConfidence;
  }
}

export function shouldRunTta(
  kind: CellKind,
  recognition: Recognition,
  thresholds: DetectionThresholds,
): boolean {
  if (kind === 'driver') return false;
  if (recognition.text === '') return false;
  const threshold = thresholdForKind(kind, thresholds);
  if (recognition.confidence < threshold * TTA_MIN_CONFIDENCE_RATIO) return false;
  return recognition.confidence < threshold + TTA_MARGIN;
}

/** Horizontal shift of the normalized ink map, zero-filled (no wrap-around). */
export function shiftCrop(crop: InkCrop, dx: number): InkCrop {
  const { width, height, data } = crop;
  const out = new Float32Array(data.length);
  if (dx > 0) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = dx; x < width; x++) out[row + x] = data[row + x - dx];
    }
  } else if (dx < 0) {
    const s = -dx;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width - s; x++) out[row + x] = data[row + x + s];
    }
  } else {
    out.set(data);
  }
  return { ...crop, data: out };
}

interface VoteGroup {
  text: string;
  votes: number;
  confs: number[];
  minConf: number;
  isOriginal: boolean;
}

/**
 * Combine the original recognition with its variant passes by vote.
 *  - no non-empty variant: keep the original untouched;
 *  - unanimous non-empty votes: confidence = median of the agreeing passes
 *    (one alignment-sensitive low reading cannot veto three agreeing passes);
 *  - any disagreement: confidence = mean × (agreeingVotes / votes)², which
 *    stays below the lowest threshold (0.60) so the cell is flagged.
 */
export function combineTta(original: Recognition, variants: Recognition[]): Recognition {
  const nonEmpty = variants.filter((v) => v.text !== '');
  if (nonEmpty.length === 0) return original;

  const groups = new Map<string, VoteGroup>();
  const add = (rec: Recognition, isOriginal: boolean) => {
    const group = groups.get(rec.text);
    if (group) {
      group.votes++;
      group.confs.push(rec.confidence);
      group.minConf = Math.min(group.minConf, rec.minConfidence);
      group.isOriginal = group.isOriginal || isOriginal;
    } else {
      groups.set(rec.text, {
        text: rec.text,
        votes: 1,
        confs: [rec.confidence],
        minConf: rec.minConfidence,
        isOriginal,
      });
    }
  };
  add(original, true);
  for (const variant of nonEmpty) add(variant, false);

  let winner: VoteGroup | null = null;
  for (const group of groups.values()) {
    if (!winner || group.votes > winner.votes) {
      winner = group;
      continue;
    }
    if (group.votes < winner.votes) continue;
    const groupMean = group.confs.reduce((a, b) => a + b, 0) / group.votes;
    const winnerMean = winner.confs.reduce((a, b) => a + b, 0) / winner.votes;
    if (
      (group.isOriginal && !winner.isOriginal) ||
      (group.isOriginal === winner.isOriginal && groupMean > winnerMean)
    ) {
      winner = group;
    }
  }
  if (!winner) return original;

  const totalVotes = 1 + nonEmpty.length;
  const agreement = winner.votes / totalVotes;
  if (agreement === 1) {
    const sorted = [...winner.confs].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    return {
      text: winner.text,
      confidence: median,
      minConfidence: winner.minConf,
    };
  }
  const factor = agreement * agreement;
  const meanConf = winner.confs.reduce((a, b) => a + b, 0) / winner.votes;
  return {
    text: winner.text,
    confidence: meanConf * factor,
    minConfidence: winner.minConf * factor,
  };
}

/**
 * Run the extra passes for every borderline numeric cell of a batch (one
 * batched recognizer call) and replace their recognition in place.
 */
export async function applyAdaptiveTta(
  cells: PreparedCell[],
  results: Recognition[],
  thresholds: DetectionThresholds,
  recognize: RecognizeBatch,
): Promise<void> {
  const candidates: number[] = [];
  cells.forEach((cell, i) => {
    if (shouldRunTta(cell.kind, results[i], thresholds)) candidates.push(i);
  });
  if (candidates.length === 0) return;

  const variantCrops: InkCrop[] = [];
  for (const index of candidates) {
    for (const dx of TTA_SHIFTS) variantCrops.push(shiftCrop(cells[index].crop, dx));
  }
  const variantResults = await recognize('numeric', variantCrops);
  if (variantResults.length !== variantCrops.length) {
    throw new Error('Recognizer returned an unexpected number of TTA results');
  }
  candidates.forEach((index, k) => {
    const variants = variantResults.slice(k * TTA_SHIFTS.length, (k + 1) * TTA_SHIFTS.length);
    results[index] = combineTta(results[index], variants);
  });
}
