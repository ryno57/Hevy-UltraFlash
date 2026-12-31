import { INPUT_WIDTHS, extractCellInk, type ExtractInkOptions } from './ink';
import { motogp20InkOptions } from './layoutMotogp20';
import { motogp24FullscreenInkOptions } from './layoutMotogp24Fullscreen';
import { STATUS_CODES, isPlaceholder, parseGapMs, parseLapGap, parseTimeMs } from './parse';
import { shiftCrop, thresholdForKind } from './tta';
import type {
  CellKind,
  DetectionThresholds,
  GameKind,
  InkCrop,
  LayoutResult,
  PreparedCell,
  Recognition,
  RecognizeBatch,
  RGBAImage,
} from './types';

/**
 * Consensus refinement for uncertain cells.
 *
 * The primary extraction + OCR pass stays untouched for confident cells. Any
 * cell that would be flagged (empty, low confidence, structurally invalid) is
 * re-read with alternative background models (same ink pipeline, no retraining)
 * and, if still unresolved, with vertical/horizontal TTA shifts. A value is
 * promoted only when independent readings agree on the same parsed value:
 *  - position / number: at least two strong extraction modes agree;
 *  - result / best-lap / driver: at least two extraction families agree (or two
 *    strong modes), and timed values need a full three-decimal reading so a
 *    truncated crop (e.g. `01:24.59` for `01:24.594`) can never be promoted.
 * Everything else keeps its original low-confidence reading, and the final
 * validation stage still applies its coherence downgrades.
 */

export interface CandidateInfo {
  key: string;
  fullFormat: boolean;
}

export interface ConsensusReading {
  text: string;
  confidence: number;
  minConfidence: number;
  /** Extraction mode id (e.g. `default`, `localOpen3`, `badgeInset0.18`). */
  modeId: string;
  /** Extraction family (e.g. `localOpen`, `edgeInterp`, `badgeInset`). */
  family: string;
  /** `base` or a TTA offset id (e.g. `dx-2`, `dy+1`). */
  pass: string;
}

interface GroupStats {
  key: string;
  readings: ConsensusReading[];
  strong: ConsensusReading[];
  families: Set<string>;
  strongModes: Set<string>;
  strongFamilies: Set<string>;
  hasFullFormat: boolean;
  display: ConsensusReading;
}

const TTA_HORIZONTAL = [-2, 2] as const;
const TTA_VERTICAL = [-2, 2] as const;

function threeDecimals(text: string): boolean {
  return /\.\d{3}$/.test(text.replace(/\s+/g, '').replace(/,/g, '.'));
}

/** Parse and canonicalize a reading for consensus grouping. */
export function parseCandidate(kind: CellKind, text: string): CandidateInfo | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const compact = trimmed.replace(/\s+/g, '');
  switch (kind) {
    case 'pos': {
      if (!/^\d{1,2}$/.test(trimmed)) return null;
      const value = Number(trimmed);
      if (value < 1 || value > 30) return null;
      return { key: `pos:${value}`, fullFormat: true };
    }
    case 'number': {
      if (!/^\d{1,3}$/.test(trimmed)) return null;
      return { key: `number:${Number(trimmed)}`, fullFormat: true };
    }
    case 'bestLap': {
      if (isPlaceholder(trimmed)) {
        return { key: `bestLap:placeholder:${compact}`, fullFormat: true };
      }
      const ms = parseTimeMs(trimmed);
      if (ms === null) return null;
      return { key: `ms:${ms}`, fullFormat: threeDecimals(trimmed) };
    }
    case 'result': {
      if (isPlaceholder(trimmed)) {
        return { key: `result:placeholder:${compact}`, fullFormat: true };
      }
      const upper = compact.toUpperCase();
      if (upper in STATUS_CODES) {
        return { key: `status:${STATUS_CODES[upper]}`, fullFormat: true };
      }
      const laps = parseLapGap(trimmed);
      if (laps !== null) return { key: `lap:${laps}`, fullFormat: true };
      const gap = parseGapMs(trimmed);
      if (gap !== null) return { key: `gap:${gap}`, fullFormat: threeDecimals(trimmed) };
      const time = parseTimeMs(trimmed);
      if (time !== null) return { key: `time:${time}`, fullFormat: threeDecimals(trimmed) };
      return null;
    }
    case 'driver': {
      const clean = trimmed.replace(/\s+/g, ' ');
      return { key: `driver:${clean.toLowerCase()}`, fullFormat: true };
    }
  }
}

function isPromotable(group: GroupStats, kind: CellKind): boolean {
  if (group.strong.length === 0 || !group.hasFullFormat) return false;
  if (kind === 'pos' || kind === 'number') {
    return group.strongModes.size >= 2 || group.strongFamilies.size >= 2;
  }
  return group.families.size >= 2 || group.strongModes.size >= 2;
}

function buildGroups(kind: CellKind, readings: ConsensusReading[]): GroupStats[] {
  const groups = new Map<string, ConsensusReading[]>();
  const candidates = new Map<string, CandidateInfo>();
  for (const reading of readings) {
    const candidate = parseCandidate(kind, reading.text);
    if (!candidate) continue;
    const list = groups.get(candidate.key) ?? [];
    list.push(reading);
    groups.set(candidate.key, list);
    candidates.set(candidate.key, candidate);
  }
  const out: GroupStats[] = [];
  for (const [key, groupReadings] of groups) {
    const candidate = candidates.get(key)!;
    const fullFormatReadings = groupReadings.filter(
      (r) => parseCandidate(kind, r.text)?.fullFormat === true,
    );
    const hasFullFormat = candidate.fullFormat || fullFormatReadings.length > 0;
    const displayPool = fullFormatReadings.length > 0 ? fullFormatReadings : groupReadings;
    const display = [...displayPool].sort(
      (a, b) => b.confidence - a.confidence || b.minConfidence - a.minConfidence,
    )[0];
    out.push({
      key,
      readings: groupReadings,
      strong: [],
      families: new Set(groupReadings.map((r) => r.family)),
      strongModes: new Set(),
      strongFamilies: new Set(),
      hasFullFormat,
      display,
    });
  }
  return out;
}

function finalizeGroups(groups: GroupStats[], threshold: number): GroupStats[] {
  for (const group of groups) {
    group.strong = group.readings.filter((r) => r.confidence >= threshold);
    group.strongModes = new Set(group.strong.map((r) => r.modeId));
    group.strongFamilies = new Set(group.strong.map((r) => r.family));
  }
  return groups;
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Resolve a consensus reading from candidate readings, or null when no group
 * meets the promotion criteria. Exported for tests.
 */
export function resolveConsensus(
  kind: CellKind,
  threshold: number,
  readings: ConsensusReading[],
): Recognition | null {
  const groups = finalizeGroups(buildGroups(kind, readings), threshold);
  const promotable = groups.filter((g) => isPromotable(g, kind));
  // Two competing promotable groups mean the fallback modes disagree on
  // plausible values: abstain rather than pick one at random.
  if (promotable.length !== 1) return null;
  const winner = promotable[0];
  const strongConfs = winner.strong.map((r) => r.confidence).sort((a, b) => a - b);
  return {
    text: winner.display.text.trim(),
    confidence: median(strongConfs),
    minConfidence: Math.min(...winner.strong.map((r) => r.minConfidence)),
  };
}

function optionsKey(options?: ExtractInkOptions): string {
  if (!options) return 'default';
  const keys = Object.keys(options).sort() as Array<keyof ExtractInkOptions>;
  return keys.map((k) => `${String(k)}=${String(options[k])}`).join(',');
}

function familyOf(options?: ExtractInkOptions): string {
  if (!options) return 'default';
  if (options.badgeIsolation === false) return `plain:${options.background ?? 'columnMedian'}`;
  if (options.badgeInsetFraction !== undefined) return 'badgeInset';
  return options.background ?? 'default';
}

interface VariantSpec {
  id: string;
  family: string;
  options: ExtractInkOptions;
}

function variant(id: string, options: ExtractInkOptions): VariantSpec {
  return { id, family: familyOf(options), options };
}

const BASE_VARIANTS: Record<CellKind, Array<{ id: string; options: ExtractInkOptions }>> = {
  pos: [
    { id: 'localOpen4', options: { background: 'localOpen', openRadius: 4 } },
    { id: 'localOpen5', options: { background: 'localOpen', openRadius: 5 } },
    { id: 'polyFitAC', options: { background: 'polyFit', autoContrast: true } },
    { id: 'verticalInterpAC', options: { background: 'verticalInterp', autoContrast: true } },
    { id: 'columnMedianAC', options: { background: 'columnMedian', autoContrast: true } },
  ],
  number: [
    { id: 'badgeInset10', options: { badgeInsetFraction: 0.1 } },
    { id: 'badgeInset18', options: { badgeInsetFraction: 0.18 } },
    { id: 'badgeInset22', options: { badgeInsetFraction: 0.22 } },
  ],
  bestLap: [
    { id: 'localOpen3', options: { background: 'localOpen', openRadius: 3 } },
    { id: 'localOpen4', options: { background: 'localOpen', openRadius: 4 } },
    { id: 'edgeInterp', options: { background: 'edgeInterp' } },
    { id: 'columnMedianAC', options: { background: 'columnMedian', autoContrast: true } },
    { id: 'localMedian8', options: { background: 'localMedian', medianRadius: 8 } },
  ],
  result: [
    { id: 'localOpen3', options: { background: 'localOpen', openRadius: 3 } },
    { id: 'polyFit', options: { background: 'polyFit' } },
    { id: 'polyFitAC', options: { background: 'polyFit', autoContrast: true } },
    { id: 'edgeInterp', options: { background: 'edgeInterp' } },
    { id: 'localMedian8', options: { background: 'localMedian', medianRadius: 8 } },
    { id: 'columnMedianAC', options: { background: 'columnMedian', autoContrast: true } },
  ],
  driver: [
    { id: 'localOpen3', options: { background: 'localOpen', openRadius: 3 } },
    { id: 'polyFitAC', options: { background: 'polyFit', autoContrast: true } },
    { id: 'edgeInterpAC', options: { background: 'edgeInterp', autoContrast: true } },
    { id: 'localMedian8', options: { background: 'localMedian', medianRadius: 8 } },
    { id: 'columnMedianAC', options: { background: 'columnMedian', autoContrast: true } },
  ],
};

const M24_VARIANTS: Record<CellKind, Array<{ id: string; options: ExtractInkOptions }>> = {
  pos: [
    { id: 'polyFitAC', options: { background: 'polyFit', autoContrast: true } },
    { id: 'edgeInterpAC', options: { background: 'edgeInterp', autoContrast: true } },
    { id: 'localOpen4', options: { background: 'localOpen', openRadius: 4 } },
    { id: 'localMedian4AC', options: { background: 'localMedian', medianRadius: 4, autoContrast: true } },
    { id: 'verticalInterpAC', options: { background: 'verticalInterp', autoContrast: true } },
  ],
  number: [
    { id: 'badgeInset10', options: { badgeInsetFraction: 0.1 } },
    { id: 'badgeInset18', options: { badgeInsetFraction: 0.18 } },
    { id: 'badgeInset22', options: { badgeInsetFraction: 0.22 } },
  ],
  bestLap: [
    { id: 'polyFit', options: { background: 'polyFit' } },
    { id: 'localOpen4', options: { background: 'localOpen', openRadius: 4 } },
    { id: 'localMedian8', options: { background: 'localMedian', medianRadius: 8 } },
    { id: 'edgeInterp', options: { background: 'edgeInterp' } },
    { id: 'columnMedianAC', options: { background: 'columnMedian', autoContrast: true } },
  ],
  result: [
    { id: 'polyFit', options: { background: 'polyFit' } },
    { id: 'edgeInterp', options: { background: 'edgeInterp' } },
    { id: 'localOpen4', options: { background: 'localOpen', openRadius: 4 } },
    { id: 'localMedian8', options: { background: 'localMedian', medianRadius: 8 } },
    { id: 'columnMedianAC', options: { background: 'columnMedian', autoContrast: true } },
  ],
  driver: [
    { id: 'polyFitAC', options: { background: 'polyFit', autoContrast: true } },
    { id: 'edgeInterpAC', options: { background: 'edgeInterp', autoContrast: true } },
    { id: 'localOpen4', options: { background: 'localOpen', openRadius: 4 } },
    { id: 'localMedian8', options: { background: 'localMedian', medianRadius: 8 } },
    { id: 'columnMedianAC', options: { background: 'columnMedian', autoContrast: true } },
  ],
};

function inkOptionsFor(
  layout: LayoutResult,
  rowIndex: number,
  kind: CellKind,
): ExtractInkOptions | undefined {
  if (layout.game === 'motogp20') return motogp20InkOptions(rowIndex, kind);
  if (layout.fullscreen) return motogp24FullscreenInkOptions(kind);
  return undefined;
}

function candidateVariants(game: GameKind | undefined, kind: CellKind): VariantSpec[] {
  if (game === 'motogp20') {
    if (kind === 'pos') {
      return [
        variant('edgeInterpAC', { background: 'edgeInterp', autoContrast: true }),
        ...BASE_VARIANTS.pos.map((v) => variant(v.id, v.options)),
      ];
    }
    return BASE_VARIANTS[kind].map((v) => variant(v.id, v.options));
  }
  return M24_VARIANTS[kind].map((v) => variant(v.id, v.options));
}

function needsRefinement(
  cell: PreparedCell,
  recognition: Recognition,
  thresholds: DetectionThresholds,
  game: GameKind | undefined,
): boolean {
  // MotoGP 20 P1 sticker is always capped by policy; no need to spend passes.
  if (game === 'motogp20' && cell.row === 0 && cell.kind === 'number') return false;
  // Driver names are optional/indicative (never in review.fields): keep the
  // fast single pass instead of spending consensus batches on them.
  if (cell.kind === 'driver') return false;
  const text = recognition.text.trim();
  // The pole row in qualifying legitimately has an empty result cell.
  if (cell.kind === 'result' && cell.row === 0 && text === '') return false;
  const threshold = thresholdForKind(cell.kind, thresholds);
  if (text === '') return true;
  if (recognition.confidence < threshold) return true;
  return parseCandidate(cell.kind, text) === null;
}

function verticalShift(crop: InkCrop, dy: number): InkCrop {
  const { width, height, data } = crop;
  const out = new Float32Array(data.length);
  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    out.set(data.subarray(sy * width, (sy + 1) * width), y * width);
  }
  return { ...crop, data: out };
}

function ttaCrop(crop: InkCrop, pass: string): InkCrop {
  if (pass.startsWith('dx')) return shiftCrop(crop, Number(pass.slice(2)));
  return verticalShift(crop, Number(pass.slice(2)));
}

interface ModeEntry {
  modeId: string;
  family: string;
  crop: InkCrop;
  bestValidConfidence: number;
}

interface CellState {
  cell: PreparedCell;
  primary: Recognition;
  readings: ConsensusReading[];
  modes: Map<string, ModeEntry>;
  promoted: Recognition | null;
}

interface PendingReading {
  stateIndex: number;
  modeId: string;
  family: string;
  pass: string;
  crop: InkCrop;
}

function addReadings(
  states: CellState[],
  pending: PendingReading[],
  results: Recognition[],
): void {
  if (results.length !== pending.length) {
    throw new Error('Recognizer returned an unexpected number of consensus results');
  }
  pending.forEach((entry, i) => {
    const state = states[entry.stateIndex];
    const rec = results[i];
    const candidate = parseCandidate(state.cell.kind, rec.text);
    if (!candidate) return;
    state.readings.push({
      text: rec.text.trim(),
      confidence: rec.confidence,
      minConfidence: rec.minConfidence,
      modeId: entry.modeId,
      family: entry.family,
      pass: entry.pass,
    });
    const mode = state.modes.get(entry.modeId);
    if (mode && entry.pass === 'base') {
      mode.bestValidConfidence = Math.max(mode.bestValidConfidence, rec.confidence);
    }
  });
}

async function runPending(
  states: CellState[],
  pending: PendingReading[],
  recognize: RecognizeBatch,
): Promise<void> {
  if (pending.length === 0) return;
  const numeric = pending.filter((p) => states[p.stateIndex].cell.task === 'numeric');
  const names = pending.filter((p) => states[p.stateIndex].cell.task === 'names');
  const [numericResults, nameResults] = await Promise.all([
    numeric.length > 0
      ? recognize('numeric', numeric.map((p) => p.crop))
      : Promise.resolve([] as Recognition[]),
    names.length > 0
      ? recognize('names', names.map((p) => p.crop))
      : Promise.resolve([] as Recognition[]),
  ]);
  addReadings(states, numeric, numericResults);
  addReadings(states, names, nameResults);
}

/**
 * Refine uncertain cells in place. `recognitions` is keyed by `${row}:${kind}`.
 */
export async function refineUncertainCells(
  image: RGBAImage,
  layout: LayoutResult,
  cells: PreparedCell[],
  recognitions: Map<string, Recognition>,
  thresholds: DetectionThresholds,
  recognize: RecognizeBatch,
): Promise<void> {
  const states: CellState[] = [];
  for (const cell of cells) {
    const key = `${cell.row}:${cell.kind}`;
    const primary = recognitions.get(key);
    if (!primary) continue;
    if (!needsRefinement(cell, primary, thresholds, layout.game)) continue;
    const primaryOptions = inkOptionsFor(layout, cell.row, cell.kind);
    const state: CellState = {
      cell,
      primary,
      readings: [],
      modes: new Map(),
      promoted: null,
    };
    const primaryModeId = `primary:${optionsKey(primaryOptions)}`;
    if (!cell.crop.empty) {
      state.modes.set(primaryModeId, {
        modeId: primaryModeId,
        family: familyOf(primaryOptions),
        crop: cell.crop,
        bestValidConfidence: parseCandidate(cell.kind, primary.text) ? primary.confidence : -1,
      });
    }
    if (parseCandidate(cell.kind, primary.text)) {
      state.readings.push({
        text: primary.text.trim(),
        confidence: primary.confidence,
        minConfidence: primary.minConfidence,
        modeId: primaryModeId,
        family: familyOf(primaryOptions),
        pass: 'base',
      });
    }
    states.push(state);
  }
  if (states.length === 0) return;

  // Stage 1: alternative background extractions for every uncertain cell.
  const pending: PendingReading[] = [];
  states.forEach((state, stateIndex) => {
    const opts = inkOptionsFor(layout, state.cell.row, state.cell.kind);
    const task = state.cell.task;
    for (const spec of candidateVariants(layout.game, state.cell.kind)) {
      if (optionsKey(spec.options) === optionsKey(opts)) continue;
      const crop = extractCellInk(
        image,
        state.cell.box,
        state.cell.kind,
        INPUT_WIDTHS[task],
        undefined,
        spec.options,
      );
      if (crop.empty) continue;
      const modeId = `mode:${spec.id}`;
      state.modes.set(modeId, {
        modeId,
        family: spec.family,
        crop,
        bestValidConfidence: -1,
      });
      pending.push({ stateIndex, modeId, family: spec.family, pass: 'base', crop });
    }
  });
  await runPending(states, pending, recognize);

  // Evaluate promotion after stage 1.
  const unresolved: number[] = [];
  states.forEach((state, stateIndex) => {
    const threshold = thresholdForKind(state.cell.kind, thresholds);
    const promoted = resolveConsensus(state.cell.kind, threshold, state.readings);
    if (promoted) {
      state.promoted = promoted;
    } else {
      unresolved.push(stateIndex);
    }
  });

  // Stage 2: vertical/horizontal TTA on the two best extraction modes.
  const ttaPending: PendingReading[] = [];
  for (const stateIndex of unresolved) {
    const state = states[stateIndex];
    const modes = [...state.modes.values()].sort(
      (a, b) => b.bestValidConfidence - a.bestValidConfidence,
    );
    for (const mode of modes.slice(0, 2)) {
      if (mode.bestValidConfidence < 0) continue;
      for (const dx of TTA_HORIZONTAL) {
        const pass = `dx${dx > 0 ? '+' : ''}${dx}`;
        const crop = ttaCrop(mode.crop, pass);
        ttaPending.push({
          stateIndex,
          modeId: mode.modeId,
          family: mode.family,
          pass,
          crop,
        });
      }
      for (const dy of TTA_VERTICAL) {
        const pass = `dy${dy > 0 ? '+' : ''}${dy}`;
        const crop = ttaCrop(mode.crop, pass);
        ttaPending.push({
          stateIndex,
          modeId: mode.modeId,
          family: mode.family,
          pass,
          crop,
        });
      }
    }
  }
  await runPending(states, ttaPending, recognize);

  states.forEach((state) => {
    if (state.promoted) {
      recognitions.set(`${state.cell.row}:${state.cell.kind}`, state.promoted);
      return;
    }
    const threshold = thresholdForKind(state.cell.kind, thresholds);
    const promoted = resolveConsensus(state.cell.kind, threshold, state.readings);
    if (promoted) {
      recognitions.set(`${state.cell.row}:${state.cell.kind}`, promoted);
    }
  });
}
