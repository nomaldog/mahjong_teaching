import type { CandidateEstimate, Interval, Outcome, PairedDifference } from './types';

export const ESTIMATE_VERSION = 'public-worlds-v2/core-1.4.1/simple-cpu';
export const WIDTH_LIMIT = 500;
export const PRACTICAL_DIFFERENCE = 300;

/** Monotone display scale for net points, with 50 at a neutral result. */
export function balanceScore(net: number): number {
  return Math.round(50 + 50 * (net / (4_000 + Math.abs(net))));
}

export function wilson(count: number, n: number): Interval {
  if (!n) return { low: 0, high: 1, half: 0.5 };
  const p = count / n;
  const z = 1.959963984540054;
  const denominator = 1 + z * z / n;
  const centre = (p + z * z / (2 * n)) / denominator;
  const half = z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / denominator;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half), half };
}

function critical(n: number, pairCount: number): number {
  // Inverse-normal critical values for 1, 3, and 6 two-sided tests, then
  // Student-t correction. Fixed production budgets have at least 127 d.f.
  const z = pairCount <= 1 ? 1.95996398454 : pairCount <= 3 ? 2.39397979982 : 2.63825727348;
  const dof = n - 1;
  if (dof <= 0) return Infinity;
  return z + (z ** 3 + z) / (4 * dof) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * dof * dof);
}

export function meanInterval(samples: number[], pairCount = 1): { mean: number; interval: Interval } {
  const n = samples.length;
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1)) : 0;
  const half = n > 1 ? sd / Math.sqrt(n) * critical(n, pairCount) : Infinity;
  return { mean, interval: { low: mean - half, high: mean + half, half } };
}

export function summarize(ids: string[], worlds: Outcome[][]): {
  candidates: CandidateEstimate[];
  differences: PairedDifference[];
} {
  if (!worlds.length || worlds.some(world => world.length !== ids.length)) {
    throw new Error('Paired analysis requires complete worlds');
  }
  const n = worlds.length;
  const candidates = ids.map((id, index) => {
    const samples = worlds.map(world => world[index]);
    const won = samples.filter(value => value.won).length;
    const dealtIn = samples.filter(value => value.dealtIn).length;
    return {
      id, ...meanInterval(samples.map(value => value.delta)), won, dealtIn,
      gainMean: samples.reduce((sum, value) => sum + value.gain, 0) / n,
      lossMean: samples.reduce((sum, value) => sum + value.loss, 0) / n,
      riichiPaidMean: samples.reduce((sum, value) => sum + value.riichiPaid, 0) / n,
      immediate: samples.filter(value => value.immediateRon.length).length,
      immediateSeats: Array.from({ length: 4 }, (_, seat) =>
        samples.filter(value => value.immediateRon.some(ron => ron === seat)).length),
      winInterval: wilson(won, n), dealInInterval: wilson(dealtIn, n),
    };
  });
  const pairCount = ids.length * (ids.length - 1) / 2;
  const differences = ids.flatMap((a, index) => ids.slice(index + 1).map((b, rest) => {
    const other = index + rest + 1;
    return {
      a, b,
      ...meanInterval(worlds.map(world => world[index].delta - world[other].delta), pairCount),
      winRateDelta: (candidates[index].won - candidates[other].won) / n,
      dealInRateDelta: (candidates[index].dealtIn - candidates[other].dealtIn) / n,
    };
  }));
  return { candidates, differences };
}
