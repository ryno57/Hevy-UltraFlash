import type { FieldGrammar, Recognition } from '@hevy/core';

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

/**
 * Grammar-constrained Viterbi CTC decoding. Explores the most probable paths
 * whose collapsed prefix can still become a valid string for `grammar` and
 * returns the best accepted one, or null when no path is accepted.
 *
 * A path that differs from the greedy argmax necessarily chooses a non-argmax
 * class somewhere (probability <= 0.5), so `confidence` is the minimum
 * selected frame probability: a "repaired" string is never auto-trusted.
 */
export function decodeCtcConstrained(
  data: Float32Array | readonly number[],
  timeSteps: number,
  batchSize: number,
  numClasses: number,
  batchIndex: number,
  chars: string,
  grammar: FieldGrammar,
  beamWidth = 32,
): Recognition | null {
  interface Beam {
    prefix: string;
    lastBlank: boolean;
    score: number;
    charSum: number;
    charCount: number;
    charMin: number;
    minSelected: number;
  }

  const probs = new Float64Array(numClasses);
  const logProbs = new Float64Array(numClasses);
  let beams: Beam[] = [
    { prefix: '', lastBlank: true, score: 0, charSum: 0, charCount: 0, charMin: 1, minSelected: 1 },
  ];

  for (let t = 0; t < timeSteps; t++) {
    const base = (t * batchSize + batchIndex) * numClasses;
    let maxVal = -Infinity;
    for (let c = 0; c < numClasses; c++) {
      const v = data[base + c];
      if (v > maxVal) maxVal = v;
    }
    let denom = 0;
    for (let c = 0; c < numClasses; c++) {
      probs[c] = Math.exp(data[base + c] - maxVal);
      denom += probs[c];
    }
    for (let c = 0; c < numClasses; c++) {
      probs[c] /= denom;
      logProbs[c] = probs[c] > 0 ? Math.log(probs[c]) : -Infinity;
    }

    const next = new Map<string, Beam>();
    const push = (beam: Beam) => {
      const key = `${beam.lastBlank ? 'B' : 'C'}|${beam.prefix}`;
      const prev = next.get(key);
      if (!prev || beam.score > prev.score) next.set(key, beam);
    };

    for (const beam of beams) {
      for (let c = 0; c < numClasses; c++) {
        const p = probs[c];
        if (p <= 0) continue;
        const delta = logProbs[c];
        const minSelected = Math.min(beam.minSelected, p);
        if (c === 0) {
          // Blank: keep the prefix, mark the previous frame as blank.
          push({ ...beam, lastBlank: true, score: beam.score + delta, minSelected });
          continue;
        }
        const ch = chars[c - 1];
        if (ch === undefined) continue;
        if (!beam.lastBlank && beam.prefix.endsWith(ch)) {
          // Collapse: repeating the last character without a blank in between.
          push({ ...beam, lastBlank: false, score: beam.score + delta, minSelected });
          continue;
        }
        const candidate = beam.prefix + ch;
        if (!grammar.isPrefix(candidate)) continue;
        push({
          prefix: candidate,
          lastBlank: false,
          score: beam.score + delta,
          charSum: beam.charSum + p,
          charCount: beam.charCount + 1,
          charMin: Math.min(beam.charMin, p),
          minSelected,
        });
      }
    }

    beams = [...next.values()];
    if (beams.length > beamWidth) {
      beams.sort((a, b) => b.score - a.score);
      beams.length = beamWidth;
    }
  }

  let best: Beam | null = null;
  for (const beam of beams) {
    if (beam.prefix.length === 0 || !grammar.isAccepted(beam.prefix)) continue;
    if (!best || beam.score > best.score) best = beam;
  }
  if (!best) return null;
  return {
    text: best.prefix,
    confidence: best.minSelected,
    minConfidence: best.charMin,
  };
}

/**
 * Decode a whole batch of `[T, B, C]` logits. When a per-item grammar is
 * provided and the greedy string is not accepted by it, the item is decoded
 * again under the grammar (never inventing a string when no valid path exists).
 */
export function decodeCtcBatch(
  data: Float32Array | readonly number[],
  dims: readonly number[],
  chars: string,
  grammars?: ReadonlyArray<FieldGrammar | null>,
): Recognition[] {
  const [timeSteps, batchSize, numClasses] = dims;
  const out: Recognition[] = [];
  for (let b = 0; b < batchSize; b++) {
    const greedy = decodeCtcGreedy(data, timeSteps, batchSize, numClasses, b, chars);
    const grammar = grammars?.[b];
    if (grammar && greedy.text !== '' && !grammar.isAccepted(greedy.text)) {
      const repaired = decodeCtcConstrained(
        data,
        timeSteps,
        batchSize,
        numClasses,
        b,
        chars,
        grammar,
      );
      out.push(repaired ?? greedy);
      continue;
    }
    out.push(greedy);
  }
  return out;
}
