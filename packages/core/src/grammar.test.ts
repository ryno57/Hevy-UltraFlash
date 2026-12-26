import { describe, expect, it } from 'vitest';
import { cellGrammar } from './grammar';

function expectAllPrefixes(grammar: NonNullable<ReturnType<typeof cellGrammar>>, text: string) {
  for (let i = 0; i <= text.length; i++) {
    expect(grammar.isPrefix(text.slice(0, i)), `prefix ${i} of ${text}`).toBe(true);
  }
}

describe('cellGrammar', () => {
  it('accepts every valid result shape and all of its prefixes', () => {
    const g = cellGrammar('result')!;
    const valid = [
      '14:51.623',
      '01:33.733',
      '1:02:03.456',
      '12:00:00.000',
      '+0.084',
      '+59.999',
      '+1:02.345',
      '+12:59.999',
      '+1LAP',
      '+2LAPS',
      'NC',
      'DNF',
      'DNS',
      'DSQ',
      'DQ',
      'RET',
      'OUT',
      'WD',
      '--:--.---',
      '-:--.---',
    ];
    for (const text of valid) {
      expect(g.isAccepted(text), text).toBe(true);
      expectAllPrefixes(g, text);
    }
  });

  it('rejects invalid result strings and dead prefixes', () => {
    const g = cellGrammar('result')!;
    for (const bad of ['', '0:356', '01:60.000', '+61.000', '+0.034x', 'NCX', '+1LAPX', '--', '-', '+', '01:26']) {
      expect(g.isAccepted(bad), bad).toBe(false);
    }
    // "0:35" is a valid prefix, "0:356" can no longer become a time.
    expect(g.isPrefix('0:35')).toBe(true);
    expect(g.isPrefix('0:356')).toBe(false);
    expect(g.isPrefix('01:26.')).toBe(true);
    expect(g.isPrefix('01:26.4')).toBe(true);
    expect(g.isPrefix('01:26.4385')).toBe(false);
    expect(g.isPrefix('--:--.')).toBe(true);
  });

  it('best lap accepts times and placeholders only', () => {
    const g = cellGrammar('bestLap')!;
    expect(g.isAccepted('01:28.090')).toBe(true);
    expect(g.isAccepted('1:02:03.456')).toBe(true);
    expect(g.isAccepted('--:--.---')).toBe(true);
    expect(g.isAccepted('+0.123')).toBe(false);
    expect(g.isAccepted('NC')).toBe(false);
    expect(g.isAccepted('0:356')).toBe(false);
    expect(g.isPrefix('0:356')).toBe(false);
  });

  it('digits-only grammars bound pos and number', () => {
    const pos = cellGrammar('pos')!;
    expect(pos.isAccepted('1')).toBe(true);
    expect(pos.isAccepted('12')).toBe(true);
    expect(pos.isAccepted('')).toBe(false);
    expect(pos.isAccepted('123')).toBe(false);
    expect(pos.isPrefix('123')).toBe(false);
    expect(pos.isPrefix('1a')).toBe(false);

    const number = cellGrammar('number')!;
    expect(number.isAccepted('4')).toBe(true);
    expect(number.isAccepted('88')).toBe(true);
    expect(number.isAccepted('123')).toBe(true);
    expect(number.isAccepted('1234')).toBe(false);
    expect(number.isAccepted('8B')).toBe(false);
    expect(number.isPrefix('123')).toBe(true);
    expect(number.isPrefix('1234')).toBe(false);
  });

  it('has no grammar for the free-text driver column', () => {
    expect(cellGrammar('driver')).toBeNull();
  });
});
