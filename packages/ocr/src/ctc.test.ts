import { describe, expect, it } from 'vitest';
import { cellGrammar } from '@hevy/core';
import { decodeCtcBatch, decodeCtcConstrained, decodeCtcGreedy } from './ctc';

/** Build logits [T, B, C] where each timestep peaks on `classes[t]` (+1e-3 noise). */
function makeLogits(seqs: number[][], numClasses: number): { data: Float32Array; dims: number[] } {
  const T = Math.max(...seqs.map((s) => s.length));
  const B = seqs.length;
  const data = new Float32Array(T * B * numClasses);
  // Small deterministic offset per class so probabilities are not degenerate 1-hot.
  for (let t = 0; t < T; t++) {
    for (let b = 0; b < B; b++) {
      const cls = seqs[b][t] ?? 0;
      for (let c = 0; c < numClasses; c++) {
        data[(t * B + b) * numClasses + c] = c === cls ? 8 : 0;
      }
    }
  }
  return { data, dims: [T, B, numClasses] };
}

describe('CTC greedy decoding', () => {
  const chars = 'AB C'; // index 0 = blank, 1=A, 2=B, 3=space, 4=C

  it('collapses repeats and drops blanks', () => {
    const { data, dims } = makeLogits([[0, 1, 1, 0, 2, 2, 0, 3, 4, 4]], chars.length + 1);
    const out = decodeCtcBatch(data, dims, chars);
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe('AB C');
    expect(out[0].confidence).toBeGreaterThan(0.99);
    expect(out[0].minConfidence).toBeGreaterThan(0.99);
  });

  it('keeps repeated characters separated by a blank', () => {
    const { data, dims } = makeLogits([[1, 0, 1]], chars.length + 1);
    expect(decodeCtcBatch(data, dims, chars)[0].text).toBe('AA');
  });

  it('trims emitted spaces', () => {
    const { data, dims } = makeLogits([[3, 1, 2, 3]], chars.length + 1);
    expect(decodeCtcBatch(data, dims, chars)[0].text).toBe('AB');
  });

  it('decodes multiple batch elements independently', () => {
    const { data, dims } = makeLogits(
      [
        [1, 0, 2, 0, 4],
        [4, 4, 0, 3, 1],
      ],
      chars.length + 1,
    );
    const out = decodeCtcBatch(data, dims, chars);
    // Emitted spaces inside the string are kept, outer ones are trimmed.
    expect(out.map((o) => o.text)).toEqual(['ABC', 'C A']);
  });

  it('returns zero confidence when nothing is emitted', () => {
    const { data, dims } = makeLogits([[0, 0, 0]], chars.length + 1);
    const out = decodeCtcBatch(data, dims, chars);
    expect(out[0].text).toBe('');
    expect(out[0].confidence).toBe(0);
  });

  it('single example helper matches batch decode', () => {
    const { data } = makeLogits([[1, 1, 0, 2]], chars.length + 1);
    const single = decodeCtcGreedy(data, 4, 1, chars.length + 1, 0, chars);
    expect(single.text).toBe('AB');
  });
});

describe('CTC grammar-constrained decoding', () => {
  const CHARS = '0123456789:+-.ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const CLASSES = CHARS.length + 1;
  const cls = (ch: string) => CHARS.indexOf(ch) + 1;

  /**
   * One frame per character with a peaky distribution. `tweaks` adds
   * runner-up logits at given frame indices (below the 8.0 argmax).
   */
  function spell(text: string, tweaks: Record<number, Record<number, number>> = {}) {
    const T = text.length;
    const data = new Float32Array(T * CLASSES).fill(-20);
    for (let t = 0; t < T; t++) {
      data[t * CLASSES + cls(text[t])] = 8;
      for (const [c, logit] of Object.entries(tweaks[t] ?? {})) {
        data[t * CLASSES + Number(c)] = logit;
      }
    }
    return { data, dims: [T, 1, CLASSES] as number[] };
  }

  it('leaves a structurally valid greedy string untouched', () => {
    const { data, dims } = spell('01:26.438');
    const out = decodeCtcBatch(data, dims, CHARS, [cellGrammar('bestLap')]);
    expect(out[0].text).toBe('01:26.438');
    expect(out[0].confidence).toBeGreaterThan(0.99);
  });

  it('repairs an invalid greedy string to the best valid path, flagged low confidence', () => {
    // Greedy reads "01:26438" (missing decimal point). The same frame has
    // '.' as a strong runner-up and yields the valid time "01:26.38".
    const { data, dims } = spell('01:26438', { 5: { [cls('.')]: 7.7 } });
    const out = decodeCtcBatch(data, dims, CHARS, [cellGrammar('bestLap')]);
    expect(out[0].text).toBe('01:26.38');
    // The repair picked a non-argmax class, so it must never pass 0.8.
    expect(out[0].confidence).toBeLessThan(0.5);
  });

  it('repairs a badge reading that contains a stray letter', () => {
    // Greedy "8B" -> valid "86" using the B-frame runner-up digit 6.
    const { data, dims } = spell('8B', { 1: { [cls('6')]: 7.5 } });
    const out = decodeCtcBatch(data, dims, CHARS, [cellGrammar('number')]);
    expect(out[0].text).toBe('86');
    expect(out[0].confidence).toBeLessThan(0.8);
  });

  it('falls back to greedy when no valid path exists', () => {
    const { data, dims } = spell('ABC');
    const grammar = cellGrammar('bestLap')!;
    expect(decodeCtcConstrained(data, 3, 1, CLASSES, 0, CHARS, grammar)).toBeNull();
    expect(decodeCtcBatch(data, dims, CHARS, [grammar])[0].text).toBe('ABC');
  });

  it('collapses repeated characters like greedy CTC', () => {
    const grammar = cellGrammar('number')!;
    const { data } = spell('112');
    const out = decodeCtcConstrained(data, 3, 1, CLASSES, 0, CHARS, grammar);
    expect(out?.text).toBe('12');
  });
});
