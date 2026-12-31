/** Shared types for the scoreboard OCR pipeline. */

export interface RGBAImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major. */
  data: Uint8ClampedArray;
}

export type CellKind = 'pos' | 'number' | 'driver' | 'result' | 'bestLap';
export const CELL_KINDS: CellKind[] = ['pos', 'number', 'driver', 'result', 'bestLap'];

export type FieldStatus = 'ok' | 'low_confidence' | 'unreadable' | 'empty' | 'invalid';
export type Session = 'race' | 'quali' | 'sprint' | null;

export type ResultKind = 'time' | 'gap' | 'lap_gap' | 'status' | 'empty' | 'unknown';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PositionField {
  value: number | null;
  raw: string;
  confidence: number;
  status: FieldStatus;
}

export interface NumberField {
  value: string | null;
  raw: string;
  confidence: number;
  status: FieldStatus;
}

export interface DriverMatch {
  driverId?: string;
  name: string;
  method: 'roster';
  distance: number;
}

export interface DriverField {
  value: string | null;
  raw: string;
  confidence: number;
  status: FieldStatus;
  match: DriverMatch | null;
}

export interface ResultField {
  raw: string;
  kind: ResultKind;
  /** Parsed milliseconds for `time` and `gap`; null otherwise or when not trusted. */
  ms: number | null;
  /** Number of laps for `+N LAP(S)` gaps. */
  laps?: number | null;
  /** Canonical status code (`nc`, `dnf`, `dns`, `dsq`, ...), for kind = status. */
  code?: string | null;
  confidence: number;
  status: FieldStatus;
}

export type BestLapStatus = 'ok' | 'no_lap' | 'low_confidence' | 'unreadable' | 'empty' | 'invalid';

export interface BestLapField {
  raw: string;
  ms: number | null;
  status: BestLapStatus;
  confidence: number;
  /** True for the smallest valid best lap among the visible rows. */
  fastestVisible: boolean;
}

export interface ScoreboardRow {
  index: number;
  pos: PositionField;
  number: NumberField;
  driver: DriverField;
  result: ResultField;
  bestLap: BestLapField;
}

export type ReviewFieldName = CellKind;

export interface ReviewIssue {
  row: number;
  field: ReviewFieldName;
  reason: string;
}

export interface ScoreboardResult {
  schema: 1;
  session: Session;
  rows: ScoreboardRow[];
  review: {
    needed: boolean;
    fields: ReviewIssue[];
  };
}

export interface DetectionThresholds {
  posConfidence: number;
  numberConfidence: number;
  resultConfidence: number;
  bestLapConfidence: number;
  nameConfidence: number;
}

export type PipelineOptions = {
  session?: Session;
  /** Force a layout family; 'auto' (default) tries MotoGP 20 then MotoGP 24. */
  game?: 'auto' | GameKind;
  /** Override layout profile constants (mostly for tests / re-calibration). */
  profile?: Partial<LayoutProfile>;
  thresholds?: Partial<DetectionThresholds>;
  roster?: string[];
};

// ---------------------------------------------------------------------------
// Layout / geometry
// ---------------------------------------------------------------------------

export interface LayoutProfile {
  referenceBadgeWidth: number;
  referenceRowPitch: number;
  /** Column x-ranges in reference pixels, relative to the badge centre. */
  columns: Record<Exclude<CellKind, 'number'>, [number, number]>;
  numberPadding: number;
  /** How many pixels around a detected row are used for its background median. */
  rowBackgroundInset: number;
}

export interface RowBand {
  index: number;
  top: number;
  bottom: number;
  centerY: number;
}

export interface RowGeometry extends RowBand {
  cells: Record<CellKind, Box>;
}

export type GameKind = 'motogp24' | 'motogp20';

export interface LayoutResult {
  ok: boolean;
  warnings: string[];
  /** Layout family that matched the image. */
  game?: GameKind;
  /** True when a fullscreen results screen matched (MotoGP 24 only). */
  fullscreen?: boolean;
  rows: RowGeometry[];
  rowPitch: number;
  scale: number;
  badgeCenterX: number;
  badgeWidth: number;
  imageWidth: number;
  imageHeight: number;
}

// ---------------------------------------------------------------------------
// OCR crops & recognizer contract
// ---------------------------------------------------------------------------

export interface InkCrop {
  /** Row-major float32 ink map, 0 = background, 1 = ink. */
  data: Float32Array;
  width: number;
  height: number;
  empty: boolean;
  /** Tight text bbox in source-image pixels (for diagnostics / overlays). */
  tightBox: Box | null;
  /** True when the cell was too dark / blank to contain ink. */
  textRatio: number;
  /** Source column, when known: drives format-constrained decoding. */
  kind?: CellKind;
}

export interface PreparedCell {
  row: number;
  kind: CellKind;
  task: 'numeric' | 'names';
  crop: InkCrop;
  box: Box;
}

export interface Recognition {
  text: string;
  /**
   * Mean per-character probability (0..1). For a grammar-repaired decoding
   * (greedy string was not structurally valid) it is the minimum selected
   * frame probability instead, so a repair never looks more certain than it is.
   */
  confidence: number;
  /** Minimum per-character probability (0..1). */
  minConfidence: number;
}

export type RecognizeBatch = (task: 'numeric' | 'names', crops: InkCrop[]) => Promise<Recognition[]>;

export type QualityIssueCode = 'low_resolution' | 'blurry';

export interface InputQuality {
  ok: boolean;
  issues: QualityIssueCode[];
  /** Median row pitch in source pixels. */
  rowPitch: number;
  /** Mean ink gradient per ink pixel (higher = sharper); null when no ink. */
  sharpness: number | null;
}

export interface PipelineResult {
  scoreboard: ScoreboardResult;
  layout: LayoutResult;
  /** Input-quality guard (resolution / sharpness); null when layout failed. */
  quality: InputQuality | null;
  cells: PreparedCell[];
  timingsMs: {
    layout: number;
    ink: number;
    ocr: number;
    total: number;
  };
}

// ---------------------------------------------------------------------------
// Ground truth / evaluation
// ---------------------------------------------------------------------------

export interface GroundTruthRow {
  pos: number | string;
  number: string;
  driver: string;
  result: { raw: string; kind: 'time' | 'gap' | 'status' | 'lap_gap' | 'empty' };
  bestLap: { raw: string; status: 'ok' | 'no_lap'; fastest?: boolean };
}

export interface GroundTruth {
  session?: Session;
  rows: GroundTruthRow[];
}
