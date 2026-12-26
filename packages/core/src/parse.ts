import type {
  BestLapField,
  BestLapStatus,
  DriverField,
  NumberField,
  PositionField,
  ResultField,
  ResultKind,
} from './types';

export const STATUS_CODES: Record<string, string> = {
  NC: 'nc',
  DNF: 'dnf',
  DNS: 'dns',
  DSQ: 'dsq',
  DQ: 'dsq',
  RET: 'ret',
  OUT: 'out',
  WD: 'wd',
};

function cleanNumericText(raw: string): string {
  return raw.trim().replace(/\s+/g, '').replace(/,/g, '.');
}

function parseMsFraction(frac: string): number {
  return frac.length === 2 ? Number(frac) * 10 : Number(frac.padEnd(3, '0').slice(0, 3));
}

/**
 * Parse `H:MM:SS.mmm`, `M:SS.mmm` or `MM:SS.mmm` into integer milliseconds.
 * Seconds must be < 60. Returns null when the text is not a valid time.
 */
export function parseTimeMs(raw: string): number | null {
  const text = cleanNumericText(raw);
  let m = /^(\d{1,2}):(\d{2}):(\d{2})\.(\d{2,3})$/.exec(text);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    const sec = Number(m[3]);
    if (min >= 60 || sec >= 60) return null;
    return ((h * 60 + min) * 60 + sec) * 1000 + parseMsFraction(m[4]);
  }
  m = /^(\d{1,3}):(\d{2})\.(\d{2,3})$/.exec(text);
  if (m) {
    const min = Number(m[1]);
    const sec = Number(m[2]);
    if (sec >= 60) return null;
    return (min * 60 + sec) * 1000 + parseMsFraction(m[3]);
  }
  return null;
}

/** Parse a gap like `+0.034`, `+12.559`, `+1:02.345` into milliseconds. */
export function parseGapMs(raw: string): number | null {
  const text = cleanNumericText(raw);
  if (!text.startsWith('+')) return null;
  const rest = text.slice(1);
  let m = /^(\d{1,2}):(\d{2})\.(\d{2,3})$/.exec(rest);
  if (m) {
    const min = Number(m[1]);
    const sec = Number(m[2]);
    if (sec >= 60) return null;
    return (min * 60 + sec) * 1000 + parseMsFraction(m[3]);
  }
  m = /^(\d{1,2})\.(\d{2,3})$/.exec(rest);
  if (m) {
    const sec = Number(m[1]);
    if (sec >= 60) return null;
    return sec * 1000 + parseMsFraction(m[2]);
  }
  return null;
}

/** Parse a lap gap like `+1LAP` / `+2LAPS`. */
export function parseLapGap(raw: string): number | null {
  const text = cleanNumericText(raw).toUpperCase();
  const m = /^\+?(\d{1,2})LAPS?$/.exec(text);
  if (!m) return null;
  const laps = Number(m[1]);
  return laps > 0 && laps < 100 ? laps : null;
}

/** True for placeholders made only of dashes/colons/dots, e.g. `--:--.---`. */
export function isPlaceholder(raw: string): boolean {
  const text = cleanNumericText(raw);
  if (text.length < 3) return false;
  if (!/^[-:.]+$/.test(text)) return false;
  return (text.match(/-/g)?.length ?? 0) >= 2;
}

function cleanResultRaw(raw: string): string {
  return raw.trim();
}

export function parseResult(raw: string, confidence: number, threshold: number): ResultField {
  const cleaned = cleanResultRaw(raw);
  const upper = cleanNumericText(cleaned).toUpperCase();
  const low = confidence < threshold;

  if (cleaned === '') {
    return { raw: '', kind: 'empty', ms: null, confidence, status: 'empty' };
  }
  if (isPlaceholder(cleaned)) {
    return {
      raw: cleaned,
      kind: 'status',
      ms: null,
      code: 'no_time',
      confidence,
      status: low ? 'low_confidence' : 'ok',
    };
  }
  if (upper in STATUS_CODES) {
    return {
      raw: cleaned,
      kind: 'status',
      ms: null,
      code: STATUS_CODES[upper],
      confidence,
      status: low ? 'low_confidence' : 'ok',
    };
  }
  if (upper.startsWith('+')) {
    const laps = parseLapGap(cleaned);
    if (laps !== null) {
      return {
        raw: cleaned,
        kind: 'lap_gap',
        ms: null,
        laps: low ? null : laps,
        confidence,
        status: low ? 'low_confidence' : 'ok',
      };
    }
    const gap = parseGapMs(cleaned);
    if (gap !== null) {
      return {
        raw: cleaned,
        kind: 'gap',
        ms: low ? null : gap,
        confidence,
        status: low ? 'low_confidence' : 'ok',
      };
    }
  } else {
    const time = parseTimeMs(cleaned);
    if (time !== null) {
      return {
        raw: cleaned,
        kind: 'time',
        ms: low ? null : time,
        confidence,
        status: low ? 'low_confidence' : 'ok',
      };
    }
  }
  const kind: ResultKind = 'unknown';
  return { raw: cleaned, kind, ms: null, confidence, status: low ? 'low_confidence' : 'invalid' };
}

export function parseBestLap(raw: string, confidence: number, threshold: number): BestLapField {
  const cleaned = cleanResultRaw(raw);
  const base: BestLapField = {
    raw: cleaned,
    ms: null,
    status: 'invalid',
    confidence,
    fastestVisible: false,
  };
  if (cleaned === '') return { ...base, status: 'empty' };
  if (isPlaceholder(cleaned)) {
    return {
      ...base,
      status: (confidence < threshold ? 'low_confidence' : 'no_lap') as BestLapStatus,
    };
  }
  const ms = parseTimeMs(cleaned);
  if (ms === null) return { ...base, status: confidence < threshold ? 'low_confidence' : 'invalid' };
  if (confidence < threshold) return { ...base, status: 'low_confidence' };
  return { ...base, ms, status: 'ok' };
}

export function parsePosition(raw: string, confidence: number, threshold: number): PositionField {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (cleaned === '') return { value: null, raw: cleaned, confidence, status: 'empty' };
  if (!/^\d{1,2}$/.test(cleaned)) {
    return {
      value: null,
      raw: cleaned,
      confidence,
      status: confidence < threshold ? 'low_confidence' : 'invalid',
    };
  }
  const value = Number(cleaned);
  if (value < 1 || value > 30) return { value: null, raw: cleaned, confidence, status: 'invalid' };
  if (confidence < threshold) return { value: null, raw: cleaned, confidence, status: 'low_confidence' };
  return { value, raw: cleaned, confidence, status: 'ok' };
}

export function parseNumber(raw: string, confidence: number, threshold: number): NumberField {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (cleaned === '') return { value: null, raw: cleaned, confidence, status: 'empty' };
  if (!/^\d{1,3}$/.test(cleaned)) {
    return {
      value: null,
      raw: cleaned,
      confidence,
      status: confidence < threshold ? 'low_confidence' : 'invalid',
    };
  }
  if (confidence < threshold) return { value: null, raw: cleaned, confidence, status: 'low_confidence' };
  return { value: cleaned, raw: cleaned, confidence, status: 'ok' };
}

export function normalizeNameForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur.push(
        Math.min(
          prev[j] + 1,
          cur[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

export function parseDriver(
  raw: string,
  confidence: number,
  threshold: number,
  roster?: string[],
): DriverField {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (cleaned === '') return { value: null, raw: cleaned, confidence, status: 'empty', match: null };
  if (confidence < threshold) {
    return { value: null, raw: cleaned, confidence, status: 'low_confidence', match: null };
  }
  let value = cleaned;
  let match: DriverField['match'] = null;

  if (roster && roster.length > 0) {
    const normRaw = normalizeNameForMatch(cleaned);
    if (normRaw) {
      let best: { name: string; distance: number } | null = null;
      let tie = false;
      for (const candidate of roster) {
        const normCand = normalizeNameForMatch(candidate);
        if (!normCand) continue;
        if (normCand === normRaw) {
          best = { name: candidate, distance: 0 };
          tie = false;
          break;
        }
        // Fuzzy matching only for reasonably long names: short ones are too
        // easy to "correct" into a different real driver.
        if (normCand.length < 5 || normRaw.length < 4) continue;
        const maxDist = Math.min(3, Math.floor(normCand.length * 0.25));
        const d = levenshtein(normRaw, normCand);
        if (d <= maxDist) {
          if (!best || d < best.distance) {
            best = { name: candidate, distance: d };
            tie = false;
          } else if (d === best.distance) {
            tie = true;
          }
        }
      }
      if (best && !tie) {
        if (best.name !== cleaned) {
          match = { name: best.name, method: 'roster', distance: best.distance };
          value = best.name;
        }
      }
    }
  }

  return { value, raw: cleaned, confidence, status: 'ok', match };
}

/** Canonical status code → human-facing label for exports. */
export function statusLabel(code: string): string {
  return code.toUpperCase();
}
