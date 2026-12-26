import { describe, expect, it } from 'vitest';
import { decodeCtcBatch, decodeCtcGreedy } from './ctc';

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
