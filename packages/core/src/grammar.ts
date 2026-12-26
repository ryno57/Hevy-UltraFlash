import type { CellKind } from './types';

/**
 * Field grammars used to constrain CTC decoding of numeric cells so a decoded
 * string is structurally valid for its column. They mirror the formats
 * accepted by `parse.ts` (same rules) — keep both files in sync.
 *
 * `isPrefix` lets a beam search prune paths that can no longer become valid;
 * `isAccepted` reports complete strings.
 */
export interface FieldGrammar {
  isPrefix(prefix: string): boolean;
  isAccepted(text: string): boolean;
}

interface Piece {
  chars: string;
  min: number;
  max: number;
}
type Pattern = Piece[];

interface NfaState {
  piece: number;
  count: number;
}

function piece(chars: string, min: number, max: number): Piece {
  return { chars, min, max };
}

function one(chars: string): Piece {
  return piece(chars, 1, 1);
}

const DIGITS = '0123456789';
/** Tens digit of a two-digit value below 60. */
const SEC_TENS = '012345';
const PLACEHOLDER_CHARS = '-:.';
const PLACEHOLDER_MAX = 16;

function sameState(a: NfaState, b: NfaState): boolean {
  return a.piece === b.piece && a.count === b.count;
}

function closure(pattern: Pattern, seeds: NfaState[]): NfaState[] {
  const out: NfaState[] = [];
  const stack = [...seeds];
  while (stack.length > 0) {
    const st = stack.pop()!;
    const p = pattern[st.piece];
    if (p ? st.count > p.max : st.count !== 0) continue;
    if (out.some((o) => sameState(o, st))) continue;
    out.push(st);
    // Epsilon transition once the current piece has satisfied its minimum.
    if (p && st.count >= p.min) stack.push({ piece: st.piece + 1, count: 0 });
  }
  return out;
}

function matchPattern(pattern: Pattern, text: string): { prefixOk: boolean; accepted: boolean } {
  let states = closure(pattern, [{ piece: 0, count: 0 }]);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next: NfaState[] = [];
    for (const st of states) {
      const p = pattern[st.piece];
      if (!p || st.count >= p.max || !p.chars.includes(ch)) continue;
      next.push({ piece: st.piece, count: st.count + 1 });
    }
    states = closure(pattern, next);
    if (states.length === 0) return { prefixOk: false, accepted: false };
  }
  return {
    prefixOk: true,
    accepted: states.some((st) => st.piece === pattern.length && st.count === 0),
  };
}

interface Check {
  prefixOk: boolean;
  accepted: boolean;
}

function cachedGrammar(check: (text: string) => Check): FieldGrammar {
  const cache = new Map<string, Check>();
  const get = (text: string): Check => {
    let hit = cache.get(text);
    if (!hit) {
      hit = check(text);
      cache.set(text, hit);
    }
    return hit;
  };
  return {
    isPrefix: (prefix) => get(prefix).prefixOk,
    isAccepted: (text) => get(text).accepted,
  };
}

function patternsGrammar(patterns: Pattern[]): FieldGrammar {
  return cachedGrammar((text) => {
    let prefixOk = false;
    let accepted = false;
    for (const pattern of patterns) {
      const m = matchPattern(pattern, text);
      if (m.prefixOk) prefixOk = true;
      if (m.accepted) accepted = true;
    }
    return { prefixOk, accepted };
  });
}

function placeholderGrammar(): FieldGrammar {
  return cachedGrammar((text) => {
    let dashes = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (!PLACEHOLDER_CHARS.includes(ch)) return { prefixOk: false, accepted: false };
      if (ch === '-') dashes++;
    }
    return {
      prefixOk: text.length <= PLACEHOLDER_MAX,
      accepted: text.length >= 3 && text.length <= PLACEHOLDER_MAX && dashes >= 2,
    };
  });
}

function unionGrammar(grammars: FieldGrammar[]): FieldGrammar {
  return {
    isPrefix: (prefix) => grammars.some((g) => g.isPrefix(prefix)),
    isAccepted: (text) => grammars.some((g) => g.isAccepted(text)),
  };
}

// Two digits below 60 (seconds / minutes of a time).
const BELOW_60: Piece[] = [piece(SEC_TENS, 1, 1), piece(DIGITS, 1, 1)];
const FRACTION = piece(DIGITS, 2, 3);

// `m:ss.mmm` / `mm:ss.mmm` / `mmm:ss.mmm`
const TIME_MS: Pattern = [piece(DIGITS, 1, 3), one(':'), ...BELOW_60, one('.'), FRACTION];
// `h:mm:ss.mmm` / `hh:mm:ss.mmm`
const TIME_HMS: Pattern = [
  piece(DIGITS, 1, 2),
  one(':'),
  ...BELOW_60,
  one(':'),
  ...BELOW_60,
  one('.'),
  FRACTION,
];
const GAP_MS: Pattern = [one('+'), piece(DIGITS, 1, 2), one(':'), ...BELOW_60, one('.'), FRACTION];
const GAP_SEC_ONE_DIGIT: Pattern = [one('+'), piece(DIGITS, 1, 1), one('.'), FRACTION];
const GAP_SEC_TWO_DIGITS: Pattern = [one('+'), ...BELOW_60, one('.'), FRACTION];
const LAP_GAP: Pattern = [
  one('+'),
  piece(DIGITS, 1, 2),
  one('L'),
  one('A'),
  one('P'),
  piece('S', 0, 1),
];
const STATUS_CODES = ['NC', 'DNF', 'DNS', 'DSQ', 'DQ', 'RET', 'OUT', 'WD'];
const STATUSES: Pattern[] = STATUS_CODES.map((code) => [...code].map((ch) => one(ch)));

const GRAMMARS: Record<CellKind, FieldGrammar | null> = {
  pos: patternsGrammar([[piece(DIGITS, 1, 2)]]),
  number: patternsGrammar([[piece(DIGITS, 1, 3)]]),
  driver: null,
  result: unionGrammar([
    patternsGrammar([TIME_MS, TIME_HMS, GAP_MS, GAP_SEC_ONE_DIGIT, GAP_SEC_TWO_DIGITS, LAP_GAP, ...STATUSES]),
    placeholderGrammar(),
  ]),
  bestLap: unionGrammar([patternsGrammar([TIME_MS, TIME_HMS]), placeholderGrammar()]),
};

/** Grammar for a numeric column, or null when the column is free text. */
export function cellGrammar(kind: CellKind): FieldGrammar | null {
  return GRAMMARS[kind] ?? null;
}
