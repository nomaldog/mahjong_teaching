import { expect, test } from 'vitest';
import { createPracticeView } from '../coach/practice';
import { analyzeCoach } from '../coach/analyze';
import { estimatePosition, selectCandidates } from './position';
import { simulate } from './rollout';
import { balanceScore, meanInterval, summarize, wilson } from './statistics';
import { sampleWorld } from './world';

const outcome = (delta: number) => ({
  delta, gain: Math.max(0, delta), loss: Math.max(0, -delta), riichiPaid: 0,
  won: delta > 0, dealtIn: delta < 0, immediateRon: [],
});

test('computes the documented paired point difference', () => {
  const actual = summarize(['A', 'B'],
    [[3900, 2000], [-1000, -1000], [-2000, -3900], [1000, 1000]]
      .map(values => values.map(outcome)));
  expect(actual.candidates.map(candidate => candidate.mean)).toEqual([475, -475]);
  expect(actual.differences[0].mean).toBe(950);
});

test('reports means of paid and received points even when both occur in the same world', () => {
  const { candidates: [estimate] } = summarize(['riichi'], [
    [{ ...outcome(8_000), gain: 9_000, loss: 1_000, riichiPaid: 1_000 }],
    [{ ...outcome(-5_000), gain: 0, loss: 5_000, riichiPaid: 1_000 }],
  ]);
  expect(estimate).toMatchObject({
    gainMean: 4_500, lossMean: 3_000, riichiPaidMean: 1_000, mean: 1_500, gainHits: 1, lossHits: 2,
  });
  expect(estimate.gainMean - estimate.lossMean).toBe(estimate.mean);
  expect(estimate.gainInterval.low).toBe(0);
  expect(estimate.lossInterval.low).toBe(0);
  expect(estimate.gainInterval.high).toBeGreaterThan(estimate.gainMean);
  expect(estimate.lossInterval.high).toBeGreaterThan(estimate.lossMean);
});

test('uses the exact finite-sample Student interval and adjusts simultaneously for all pairs', () => {
  // With these two points the standard error is 1. Student t(1) is a
  // standard Cauchy, with closed-form inverse CDF tan(pi * (p - 1/2)).
  const ordinary = meanInterval([0, 2]).interval;
  const simultaneous = meanInterval([0, 2], 6).interval;
  expect(ordinary.half).toBeCloseTo(Math.tan(0.475 * Math.PI), 10);
  expect(simultaneous.half).toBeCloseTo(Math.tan((0.5 - 0.025 / 6) * Math.PI), 9);
  expect(simultaneous.low).toBeLessThan(ordinary.low);
  expect(simultaneous.high).toBeGreaterThan(ordinary.high);
  expect(meanInterval([1]).interval.half).toBe(Infinity);
  expect(() => meanInterval([])).toThrow(/at least one sample/);
});

test('zero observations of a payment can be distinguished from nonzero payment samples', () => {
  const { candidates: [a, b] } = summarize(['A', 'B'], [[outcome(0), outcome(-3_900)], [outcome(7_000), outcome(0)]]);
  expect(a.lossHits).toBe(0);
  expect(b.lossHits).toBe(1);
  expect(a.gainHits).toBe(1);
  expect(b.gainHits).toBe(0);
});

test('maps net points monotonically onto a bounded score with a neutral midpoint', () => {
  const nets = [-Infinity, -Number.MAX_VALUE, -8_000, -4_000, 0, 4_000, 8_000, Number.MAX_VALUE, Infinity];
  expect(nets.map(balanceScore)).toEqual([0, 0, 17, 25, 50, 75, 83, 100, 100]);
});

test('identical actions have zero difference, and reversing candidates reverses the result', () => {
  const samples = [1500, -8000, 0, 7700];
  expect(summarize(['A', 'copy'], samples.map(delta => [outcome(delta), outcome(delta)]))
    .differences[0]).toMatchObject({ mean: 0, interval: { low: 0, high: 0, half: 0 } });
  const a = summarize(['A', 'B'], samples.map(delta => [outcome(delta), outcome(0)])).differences[0];
  const b = summarize(['B', 'A'], samples.map(delta => [outcome(0), outcome(delta)])).differences[0];
  expect(b.mean).toBe(-a.mean);
  expect(b.interval.low).toBe(-a.interval.high);
});

test('does not turn zero samples of a rare event into a certainty', () => {
  expect(wilson(0, 128).low).toBe(0);
  expect(wilson(0, 128).high).toBeGreaterThan(0);
  expect(wilson(128, 128).high).toBe(1);
  expect(() => summarize(['A', 'B'], [[outcome(0)]])).toThrow(/complete worlds/);
});

test('the worker input is independent of actual walls, other draws, seeds and later outcomes', () => {
  const view = createPracticeView();
  const clean = estimatePosition(view);
  const foreign = {
    ...view,
    publicEvents: view.publicEvents?.map(event =>
      event.type === 'draw' && event.seat !== view.human ? { ...event, code: 'z7' } : event),
    seed: 100900,
    wall: ['p9'],
    laterOutcome: 'not observed',
  };
  expect(estimatePosition(foreign)).toEqual(clean);
});

test('branch order and repeated simulations do not change or mutate their shared world', () => {
  const position = estimatePosition(createPracticeView());
  const shapes = analyzeCoach(position);
  const four = shapes.discards.find(shape => shape.code === 'p4')!;
  const [a, b] = selectCandidates(position, shapes, four.action.id);
  const world = sampleWorld(position, 8193)!;
  const before = structuredClone(world);
  const first = simulate(position, world, a);
  const second = simulate(position, world, b);
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect(first!.immediateRon).not.toContain(2); // Four-pin is North's genbutsu.
  expect(simulate(position, world, b)).toEqual(second);
  expect(simulate(position, world, a)).toEqual(first);
  expect(world).toEqual(before);
});
