import { expect, test } from 'vitest';
import { createPracticeView } from '../coach/practice';
import { analyzeCoach } from '../coach/analyze';
import { estimatePosition, selectCandidates } from './position';
import { simulate } from './rollout';
import { balanceScore, summarize, wilson } from './statistics';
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
  expect(estimate).toMatchObject({ gainMean: 4_500, lossMean: 3_000, riichiPaidMean: 1_000, mean: 1_500 });
  expect(estimate.gainMean - estimate.lossMean).toBe(estimate.mean);
});

test('maps net points monotonically onto a bounded score with a neutral midpoint', () => {
  const nets = [-Number.MAX_VALUE, -8_000, -4_000, 0, 4_000, 8_000, Number.MAX_VALUE];
  expect(nets.map(balanceScore)).toEqual([0, 17, 25, 50, 75, 83, 100]);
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
