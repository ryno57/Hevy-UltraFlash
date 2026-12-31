import { INPUT_WIDTHS, extractCellInk } from './ink';
import { refineUncertainCells } from './consensus';
import { detectLayout } from './layout';
import { motogp24FullscreenInkOptions } from './layoutMotogp24Fullscreen';
import { motogp20InkOptions } from './layoutMotogp20';
import {
  parseBestLap,
  parseDriver,
  parseNumber,
  parsePosition,
  parseResult,
} from './parse';
import type {
  CellKind,
  DetectionThresholds,
  InkCrop,
  PipelineOptions,
  PipelineResult,
  PreparedCell,
  Recognition,
  RecognizeBatch,
  RGBAImage,
  ScoreboardResult,
  ScoreboardRow,
  Session,
} from './types';
import { CELL_KINDS } from './types';
import { assessInputQuality } from './quality';
import { applyAdaptiveTta } from './tta';
import { validateScoreboard } from './validate';

/**
 * Per-field confidence thresholds, calibrated on the small real golden set
 * (5 MotoGP 24 captures) + 6 synthetic fixtures:
 *  - badges are short digits, often on highlighted/player rows: correct reads
 *    scored 0.628–0.777 → 0.60 keeps a margin while accepting them;
 *  - single-digit positions scored 0.670–0.740 when correct → 0.65;
 *  - times/gaps/best laps stayed ≥ 0.90 when correct → conservative 0.80.
 * Every threshold must stay above 0.5: grammar-repaired decodings cap at 0.5.
 */
/** MotoGP 20 P1 custom sticker number is never auto-accepted (0.5 < every threshold). */
export const STICKER_MAX_CONFIDENCE = 0.5;

export const DEFAULT_THRESHOLDS: DetectionThresholds = {
  posConfidence: 0.65,
  numberConfidence: 0.6,
  resultConfidence: 0.8,
  bestLapConfidence: 0.8,
  nameConfidence: 0.75,
};

const now = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

const EMPTY_RECOGNITION: Recognition = { text: '', confidence: 0, minConfidence: 0 };

/**
 * Full inference pipeline: layout → per-cell ink → input-quality guard →
 * batched OCR → parsing → validation. The heavy OCR step is injected as
 * `recognize`, making this module pure and testable with fakes.
 */
export async function recognizeScoreboard(
  image: RGBAImage,
  recognize: RecognizeBatch,
  options: PipelineOptions = {},
): Promise<PipelineResult> {
  const t0 = now();
  const thresholds: DetectionThresholds = { ...DEFAULT_THRESHOLDS, ...(options.thresholds ?? {}) };
  const session: Session = options.session ?? null;
  const layout = detectLayout(image, options.profile, options.game ?? 'auto');
  const tLayout = now();

  if (!layout.ok || layout.rows.length === 0) {
    const scoreboard: ScoreboardResult = {
      schema: 1,
      session,
      rows: [],
      review: {
        needed: true,
        fields: [{ row: -1, field: 'pos', reason: 'layout_not_found' }],
      },
    };
    const tEnd = now();
    return {
      scoreboard,
      layout,
      quality: null,
      cells: [],
      timingsMs: { layout: tLayout - t0, ink: 0, ocr: 0, total: tEnd - t0 },
    };
  }

  // 1) Per-cell ink extraction (local per-column backgrounds).
  const prepared: PreparedCell[] = [];
  for (const row of layout.rows) {
    for (const kind of CELL_KINDS) {
      const task = kind === 'driver' ? 'names' : 'numeric';
      // MotoGP 20 shows P1's number as a custom sticker on the left card,
      // not as a clean badge: use plain ink extraction for it.
      const extraction =
        layout.game === 'motogp20'
          ? motogp20InkOptions(row.index, kind)
          : layout.fullscreen
            ? motogp24FullscreenInkOptions(kind)
            : undefined;
      const crop: InkCrop = extractCellInk(
        image,
        row.cells[kind],
        kind,
        INPUT_WIDTHS[task],
        undefined,
        extraction,
      );
      prepared.push({ row: row.index, kind, task, crop, box: row.cells[kind] });
    }
  }
  const tInk = now();

  // 1b) Input-quality guard (resolution / sharpness), computed before OCR.
  const quality = assessInputQuality(
    layout,
    prepared.filter((c) => c.task === 'numeric' && !c.crop.empty).map((c) => c.crop),
  );

  // 2) Batched OCR: one call per task, both run concurrently.
  const numericCells = prepared.filter((c) => c.task === 'numeric' && !c.crop.empty);
  const nameCells = prepared.filter((c) => c.task === 'names' && !c.crop.empty);
  const [numericResults, nameResults] = await Promise.all([
    numericCells.length > 0
      ? recognize('numeric', numericCells.map((c) => c.crop))
      : Promise.resolve([] as Recognition[]),
    nameCells.length > 0
      ? recognize('names', nameCells.map((c) => c.crop))
      : Promise.resolve([] as Recognition[]),
  ]);
  if (numericResults.length !== numericCells.length || nameResults.length !== nameCells.length) {
    throw new Error('Recognizer returned an unexpected number of results');
  }
  // 2b) Adaptive TTA: one extra batch only for borderline numeric cells.
  await applyAdaptiveTta(numericCells, numericResults, thresholds, recognize);
  const recByCell = new Map<string, Recognition>();
  const key = (row: number, kind: CellKind) => `${row}:${kind}`;
  numericCells.forEach((c, i) => recByCell.set(key(c.row, c.kind), numericResults[i]));
  nameCells.forEach((c, i) => recByCell.set(key(c.row, c.kind), nameResults[i]));
  // 2c) Consensus refinement for cells that would still be flagged: alternative
  // extraction modes + vertical/horizontal TTA, promoted only on agreement.
  await refineUncertainCells(image, layout, prepared, recByCell, thresholds, recognize);
  const tOcr = now();

  // 3) Parse every cell into typed fields.
  const rows: ScoreboardRow[] = layout.rows.map((rowGeo) => {
    const index = rowGeo.index;
    const get = (kind: CellKind): Recognition => recByCell.get(key(index, kind)) ?? EMPTY_RECOGNITION;

    const posRec = get('pos');
    const numberRec = get('number');
    const driverRec = get('driver');
    const resultRec = get('result');
    const bestLapRec = get('bestLap');

    // MotoGP 20 P1 shows its number as a custom sticker on the left card:
    // never auto-trust it (cap below every threshold); raw stays as suggestion.
    const stickerNumber = layout.game === 'motogp20' && rowGeo.index === 0;
    const numberConfidence = stickerNumber
      ? Math.min(numberRec.confidence, STICKER_MAX_CONFIDENCE)
      : numberRec.confidence;
    return {
      index,
      pos: parsePosition(posRec.text, posRec.confidence, thresholds.posConfidence),
      number: parseNumber(numberRec.text, numberConfidence, thresholds.numberConfidence),
      driver: parseDriver(driverRec.text, driverRec.confidence, thresholds.nameConfidence, options.roster),
      result: parseResult(resultRec.text, resultRec.confidence, thresholds.resultConfidence),
      bestLap: parseBestLap(bestLapRec.text, bestLapRec.confidence, thresholds.bestLapConfidence),
    };
  });

  const scoreboard = validateScoreboard(rows, session);
  const tEnd = now();

  return {
    scoreboard,
    layout,
    quality,
    cells: prepared,
    timingsMs: {
      layout: tLayout - t0,
      ink: tInk - tLayout,
      ocr: tOcr - tInk,
      total: tEnd - t0,
    },
  };
}
