import type { Recognition } from '@hevy/core';

/**
 * Greedy CTC decoding for a single example from a `[T, B, C]` logits tensor.
 * `data` is row-major: index = (t * batch + b) * classes + c.
 * Charset convention: index 0 = blank, index i+1 = chars[i].
 */
export function decodeCtcGreedy(
  data: Float32Array | readonly number[],
  timeSteps: number,
  batchSize: number,
  numClasses: number,
  batchIndex: number,
  chars: string,
): Recognition {
  let prev = 0;
  let text = '';
  let probSum = 0;
  let minProb = 1;
  let emitted = 0;

  for (let t = 0; t < timeSteps; t++) {
    const base = (t * batchSize + batchIndex) * numClasses;
    let best = 0;
    let maxVal = -Infinity;
    for (let c = 0; c < numClasses; c++) {
      const v = data[base + c];
      if (v > maxVal) {
        maxVal = v;
        best = c;
      }
    }
    let denom = 0;
    for (let c = 0; c < numClasses; c++) {
      denom += Math.exp(data[base + c] - maxVal);
    }
    const prob = 1 / denom;
    if (best !== 0 && best !== prev) {
      const ch = chars[best - 1];
      if (ch !== undefined) {
        text += ch;
        probSum += prob;
        if (prob < minProb) minProb = prob;
        emitted++;
      }
    }
    prev = best;
  }

  return {
    text: text.trim(),
    confidence: emitted > 0 ? probSum / emitted : 0,
    minConfidence: emitted > 0 ? minProb : 0,
  };
}

/** Decode a whole batch of `[T, B, C]` logits. */
export function decodeCtcBatch(
  data: Float32Array | readonly number[],
  dims: readonly number[],
  chars: string,
): Recognition[] {
  const [timeSteps, batchSize, numClasses] = dims;
  const out: Recognition[] = [];
  for (let b = 0; b < batchSize; b++) {
    out.push(decodeCtcGreedy(data, timeSteps, batchSize, numClasses, b, chars));
  }
  return out;
}
