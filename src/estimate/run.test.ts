import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPracticeView } from '../coach/practice';
import { estimatePosition } from './position';
import { simulate } from './rollout';
import { ESTIMATE_TIMEOUT_MS, runEstimate, TARGET } from './run';
import type { EstimateRequest, Outcome, World } from './types';
import { sampleWorld } from './world';

vi.mock('./rollout', () => ({ simulate: vi.fn() }));
vi.mock('./world', () => ({ sampleWorld: vi.fn() }));

const sample = vi.mocked(sampleWorld);
const settle = vi.mocked(simulate);
const world: World = { hands: [[], [], [], []], live: [], dead: [] };
const position = estimatePosition(createPracticeView());
const candidates = position.decision!.actions.filter(action => action.kind === 'discard').slice(0, 2).map(action => ({ action }));
const request: EstimateRequest = { position, candidates, seed: 17, budget: 'quick' };
const positive: Outcome = { delta: 600, gain: 600, loss: 0, riichiPaid: 0, won: true, dealtIn: false, immediateRon: [] };
const negative: Outcome = { delta: -200, gain: 0, loss: 200, riichiPaid: 0, won: false, dealtIn: true, immediateRon: [] };

describe('paired estimate budgets', () => {
  beforeEach(() => {
    sample.mockReset().mockReturnValue(world);
    settle.mockReset().mockImplementation((_position, _world, candidate) =>
      candidate === candidates[0] ? positive : negative);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requires 4096 complete precise samples and preserves the deterministic sample sequence', () => {
    const quick = runEstimate(request);
    const prefix = sample.mock.calls.map(([, seed]) => seed);
    sample.mockClear();
    const precise = runEstimate({ ...request, budget: 'precise' });
    expect(TARGET).toEqual({ quick: 128, deep: 1024, precise: 4096 });
    expect(ESTIMATE_TIMEOUT_MS.precise).toBe(210_000);
    expect(quick).toMatchObject({ status: 'complete', n: 128 });
    expect(precise).toMatchObject({ status: 'complete', n: 4096, attempts: 4096, target: 4096 });
    expect(precise.candidates.map(candidate => candidate.mean)).toEqual([600, -200]);
    expect(sample.mock.calls.slice(0, TARGET.quick).map(([, seed]) => seed)).toEqual(prefix);
  });

  it('reports only matched completions, even when sampling or one candidate fails', () => {
    let count = 0;
    const invalid: World = { ...world, dead: ['z1'] };
    sample.mockImplementation(() => {
      count++;
      return count % 4 === 0 ? world : count % 2 === 0 ? invalid : null;
    });
    settle.mockImplementation((_position, sampled, candidate) => {
      if (sampled === invalid) return candidate === candidates[0] ? negative : null;
      return candidate === candidates[0] ? positive : negative;
    });
    const progress = vi.fn<(n: number, attempts: number) => void>();
    const result = runEstimate(request, progress);
    expect(result).toMatchObject({ status: 'complete', n: 128, attempts: 512 });
    expect(result.candidates.map(candidate => candidate.mean)).toEqual([600, -200]);
    const updates = progress.mock.calls;
    expect(updates.length).toBeGreaterThanOrEqual(8);
    expect(updates.at(-1)).toEqual([128, 512]);
    for (const [index, [n, attempts]] of updates.entries()) {
      expect(n).toBeGreaterThan(updates[index - 1]?.[0] ?? 0);
      expect(attempts).toBe(n * 4);
    }
  });

  it('does not publish a partial result when the last candidate runs past the deadline', () => {
    let now = 0;
    let secondRuns = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    settle.mockImplementation((_position, _world, candidate) => {
      if (candidate === candidates[0]) return positive;
      if (++secondRuns === TARGET.quick) now = ESTIMATE_TIMEOUT_MS.quick;
      return negative;
    });
    const progress = vi.fn<(n: number, attempts: number) => void>();
    const result = runEstimate(request, progress);
    expect(result).toMatchObject({ status: 'held', reason: 'time', n: 127, attempts: 128, candidates: [], differences: [] });
    expect(progress.mock.calls.some(([n]) => n === TARGET.quick)).toBe(false);
  });
});
