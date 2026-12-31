import { describe, expect, it } from 'vitest';
import { parseCandidate, resolveConsensus, type ConsensusReading } from './consensus';

function r(
  text: string,
  confidence: number,
  modeId: string,
  family = modeId,
  pass = 'base',
  minConfidence = confidence,
): ConsensusReading {
  return { text, confidence, minConfidence, modeId, family, pass };
}

describe('consensus candidate parsing', () => {
  it('groups equivalent times and flags full three-decimal formats', () => {
    expect(parseCandidate('bestLap', '1:23.231')).toEqual({ key: 'ms:83231', fullFormat: true });
    expect(parseCandidate('bestLap', '01:23.231')).toEqual({ key: 'ms:83231', fullFormat: true });
    expect(parseCandidate('bestLap', '01:24.59')).toEqual({ key: 'ms:84590', fullFormat: false });
    expect(parseCandidate('bestLap', '--:--.---')).not.toBeNull();
    expect(parseCandidate('bestLap', 'not a time')).toBeNull();
  });

  it('canonicalizes result formats and validates positions/numbers', () => {
    expect(parseCandidate('result', '+1:02.345')).toEqual({ key: 'gap:62345', fullFormat: true });
    expect(parseCandidate('result', 'NC')).toEqual({ key: 'status:nc', fullFormat: true });
    expect(parseCandidate('result', '+2LAPS')).toEqual({ key: 'lap:2', fullFormat: true });
    expect(parseCandidate('pos', '30')).toEqual({ key: 'pos:30', fullFormat: true });
    expect(parseCandidate('pos', '31')).toBeNull();
    expect(parseCandidate('number', '07')).toEqual({ key: 'number:7', fullFormat: true });
  });
});

describe('consensus promotion rules', () => {
  it('promotes a position when two strong extraction modes agree', () => {
    const promoted = resolveConsensus('pos', 0.65, [
      r('6', 0.73, 'localOpen4', 'localOpen'),
      r('6', 0.74, 'localOpen5', 'localOpen'),
    ]);
    expect(promoted).not.toBeNull();
    expect(promoted?.text).toBe('6');
    expect(promoted?.confidence).toBeCloseTo(0.735);
  });

  it('does not promote repeated passes from a single extraction mode for digits', () => {
    const promoted = resolveConsensus('pos', 0.65, [
      r('6', 0.9, 'localOpen4', 'localOpen', 'dx-2'),
      r('6', 0.91, 'localOpen4', 'localOpen', 'dx+2'),
      r('6', 0.92, 'localOpen4', 'localOpen', 'dy+2'),
    ]);
    expect(promoted).toBeNull();
  });

  it('promotes semantic time agreement and prefers the full three-decimal display', () => {
    const promoted = resolveConsensus('bestLap', 0.8, [
      r('01:52.92', 0.93, 'localOpen3', 'localOpen'),
      r('01:52.920', 1.0, 'columnMedianAC', 'columnMedian'),
    ]);
    expect(promoted).not.toBeNull();
    expect(promoted?.text).toBe('01:52.920');
    expect(promoted?.confidence).toBeCloseTo(0.965);
  });

  it('never promotes a truncated two-decimal time, even with many strong votes', () => {
    const promoted = resolveConsensus('bestLap', 0.8, [
      r('01:24.59', 0.98, 'localOpen3', 'localOpen'),
      r('01:24.59', 0.95, 'localMedian4AC', 'localMedian'),
      r('01:24.59', 0.93, 'localOpen4', 'localOpen'),
    ]);
    expect(promoted).toBeNull();
  });

  it('abstains when two different plausible values are both promoted-eligible', () => {
    const promoted = resolveConsensus('bestLap', 0.8, [
      r('01:52.920', 1.0, 'm1', 'f1'),
      r('01:52.920', 0.9, 'm2', 'f2'),
      r('01:53.920', 0.95, 'm3', 'f3'),
      r('01:53.920', 0.91, 'm4', 'f4'),
    ]);
    expect(promoted).toBeNull();
  });

  it('requires at least one reading above the field threshold', () => {
    expect(
      resolveConsensus('bestLap', 0.8, [
        r('01:27.360', 0.5, 'm1', 'f1'),
        r('01:27.360', 0.4, 'm2', 'f2'),
      ]),
    ).toBeNull();
  });

  it('promotes agreeing status codes and driver names', () => {
    const status = resolveConsensus('result', 0.8, [
      r('NC', 0.9, 'm1', 'columnMedian'),
      r('NC', 0.85, 'm2', 'localOpen'),
    ]);
    expect(status?.text).toBe('NC');
    expect(status?.confidence).toBeCloseTo(0.875);

    const driver = resolveConsensus('driver', 0.75, [
      r('Fadlur', 0.9, 'm1', 'polyFit'),
      r('fadlur', 0.8, 'm2', 'edgeInterp'),
    ]);
    expect(driver?.text).toBe('Fadlur');
  });
});
