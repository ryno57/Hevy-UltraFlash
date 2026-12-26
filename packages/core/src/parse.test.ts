import { describe, expect, it } from 'vitest';
import {
  isPlaceholder,
  parseBestLap,
  parseDriver,
  parseGapMs,
  parseNumber,
  parsePosition,
  parseResult,
  parseTimeMs,
} from './parse';

describe('parseTimeMs', () => {
  it('parses mm:ss.mmm', () => {
    expect(parseTimeMs('14:51.623')).toBe(891_623);
    expect(parseTimeMs('01:36.759')).toBe(96_759);
    expect(parseTimeMs('1:36.759')).toBe(96_759);
    expect(parseTimeMs('00:00.000')).toBe(0);
  });

  it('parses h:mm:ss.mmm', () => {
    expect(parseTimeMs('1:02:03.456')).toBe(3_723_456);
  });

  it('accepts comma decimals and surrounding spaces', () => {
    expect(parseTimeMs(' 01:36,759 ')).toBe(96_759);
  });

  it('accepts 2-digit milliseconds as centiseconds', () => {
    expect(parseTimeMs('01:36.75')).toBe(96_750);
  });

  it('rejects invalid seconds/minutes and garbage', () => {
    expect(parseTimeMs('01:60.000')).toBeNull();
    expect(parseTimeMs('1:60:00.000')).toBeNull();
    expect(parseTimeMs('+0.034')).toBeNull();
    expect(parseTimeMs('NC')).toBeNull();
    expect(parseTimeMs('01:36.7590')).toBeNull();
    expect(parseTimeMs('')).toBeNull();
  });
});

describe('parseGapMs / lap gaps', () => {
  it('parses second and minute gaps', () => {
    expect(parseGapMs('+0.034')).toBe(34);
    expect(parseGapMs('+12.559')).toBe(12_559);
    expect(parseGapMs('+59.999')).toBe(59_999);
    expect(parseGapMs('+1:02.345')).toBe(62_345);
  });

  it('rejects non-gap strings', () => {
    expect(parseGapMs('0.034')).toBeNull();
    expect(parseGapMs('+61.000')).toBeNull();
    expect(parseGapMs('+NC')).toBeNull();
  });

  it('parses +1 LAP into lap_gap', () => {
    const res = parseResult('+1LAP', 1, 0.8);
    expect(res.kind).toBe('lap_gap');
    expect(res.laps).toBe(1);
    expect(res.status).toBe('ok');
  });
});

describe('isPlaceholder', () => {
  it('recognises no-lap placeholders', () => {
    expect(isPlaceholder('--:--.---')).toBe(true);
    expect(isPlaceholder('-:--.---')).toBe(true);
    expect(isPlaceholder('--.--.---')).toBe(true);
    expect(isPlaceholder('-.--.---')).toBe(true);
    expect(isPlaceholder('---')).toBe(true);
  });

  it('does not flag real values', () => {
    expect(isPlaceholder('01:36.759')).toBe(false);
    expect(isPlaceholder('NC')).toBe(false);
    expect(isPlaceholder('-1.234')).toBe(false);
  });
});

describe('parseResult', () => {
  it('classifies times, gaps, statuses, placeholders', () => {
    expect(parseResult('14:51.623', 0.99, 0.8)).toMatchObject({ kind: 'time', ms: 891_623, status: 'ok' });
    expect(parseResult('+0.034', 0.99, 0.8)).toMatchObject({ kind: 'gap', ms: 34, status: 'ok' });
    expect(parseResult('NC', 0.99, 0.8)).toMatchObject({ kind: 'status', code: 'nc', status: 'ok' });
    expect(parseResult('dnf', 0.99, 0.8)).toMatchObject({ kind: 'status', code: 'dnf', status: 'ok' });
    expect(parseResult('--:--.---', 0.99, 0.8)).toMatchObject({ kind: 'status', code: 'no_time', status: 'ok' });
    expect(parseResult('', 0, 0.8)).toMatchObject({ kind: 'empty', status: 'empty' });
  });

  it('flags low confidence and withholds numeric values', () => {
    const res = parseResult('14:51.623', 0.4, 0.8);
    expect(res.status).toBe('low_confidence');
    expect(res.ms).toBeNull();
    expect(res.kind).toBe('time');
    expect(res.raw).toBe('14:51.623');
  });

  it('flags garbage as invalid', () => {
    const res = parseResult('14:5l.623', 0.99, 0.8);
    expect(res.status).toBe('invalid');
    expect(res.kind).toBe('unknown');
  });
});

describe('parseBestLap', () => {
  it('parses valid laps', () => {
    const res = parseBestLap('01:36.759', 0.99, 0.8);
    expect(res).toMatchObject({ status: 'ok', ms: 96_759, fastestVisible: false });
  });

  it('maps placeholder to no_lap', () => {
    const res = parseBestLap('--:--.---', 0.99, 0.8);
    expect(res.status).toBe('no_lap');
    expect(res.ms).toBeNull();
  });

  it('abstains on low confidence or invalid text', () => {
    expect(parseBestLap('01:36.759', 0.3, 0.8).status).toBe('low_confidence');
    expect(parseBestLap('01:36.759', 0.3, 0.8).ms).toBeNull();
    expect(parseBestLap('O1:36.759', 0.99, 0.8).status).toBe('invalid');
  });
});

describe('parsePosition / parseNumber / parseDriver', () => {
  it('parses positions', () => {
    expect(parsePosition('1', 0.99, 0.8)).toMatchObject({ value: 1, status: 'ok' });
    expect(parsePosition('12', 0.99, 0.8)).toMatchObject({ value: 12, status: 'ok' });
    expect(parsePosition('0', 0.99, 0.8).status).toBe('invalid');
    expect(parsePosition('l', 0.99, 0.8).status).toBe('invalid');
    expect(parsePosition('1', 0.2, 0.8)).toMatchObject({ value: null, status: 'low_confidence' });
  });

  it('parses numbers as strings', () => {
    expect(parseNumber('86', 0.99, 0.8)).toMatchObject({ value: '86', status: 'ok' });
    expect(parseNumber('7', 0.99, 0.8)).toMatchObject({ value: '7', status: 'ok' });
    expect(parseNumber('8B', 0.99, 0.8).status).toBe('invalid');
  });

  it('normalises driver whitespace and keeps unicode', () => {
    const res = parseDriver('  Duży   Dym ', 0.99, 0.75);
    expect(res).toMatchObject({ value: 'Duży Dym', raw: 'Duży Dym', status: 'ok', match: null });
  });

  it('fuzzy-corrects against a roster only when unambiguous', () => {
    const roster = ['Fadlur', 'Magnussen Cube', 'Péterminátor', 'tiktok ema2over'];
    // OCR dropped an accent -> unambiguous correction.
    const fixed = parseDriver('Peterminator', 0.99, 0.75, roster);
    expect(fixed.value).toBe('Péterminátor');
    expect(fixed.match).toMatchObject({ method: 'roster' });
    // Short names are never fuzzy-rewritten.
    const short = parseDriver('Kaj', 0.99, 0.75, ['Kai']);
    expect(short.value).toBe('Kaj');
    expect(short.match).toBeNull();
    // Ambiguous candidates are left untouched.
    const ambiguous = parseDriver('AdrianShadaw', 0.99, 0.75, ['AdrianShadow', 'AdrianShadew']);
    expect(ambiguous.value).toBe('AdrianShadaw');
    expect(ambiguous.match).toBeNull();
  });
});
