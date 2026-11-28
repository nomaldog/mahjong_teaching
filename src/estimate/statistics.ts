import type { CandidateEstimate, Interval, Outcome, PairedDifference } from './types';

export const ESTIMATE_VERSION = 'public-worlds-v3/core-1.4.1/simple-cpu';
export const WIDTH_LIMIT = 500;
export const PRACTICAL_DIFFERENCE = 300;

/** Monotone display scale for net points, with 50 at a neutral result. */
export function balanceScore(net: number): number {
  if (net === Infinity) return 100;
  if (net === -Infinity) return 0;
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

const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.3234287776531,
  -176.6150291621406, 12.507343278686905, -0.13857109526572012,
  9.984369578019572e-6, 1.5056327351493116e-7,
];

function logGamma(x: number): number {
  // The beta parameters below are always >= 1/2, so no reflection is needed.
  const z = x - 1;
  const series = LANCZOS.reduce((sum, coefficient, i) => sum + coefficient / (z + i + 1), 0.99999999999980993);
  const t = z + 7.5;
  return Math.log(2 * Math.PI) / 2 + (z + 0.5) * Math.log(t) - t + Math.log(series);
}

function betaFraction(a: number, b: number, x: number): number {
  // Modified Lentz continued fraction for the regularized incomplete beta.
  const nonzero = (value: number) => Math.abs(value) < 1e-300 ? Math.sign(value || 1) * 1e-300 : value;
  const sum = a + b;
  let c = 1;
  let d = 1 / nonzero(1 - sum * x / (a + 1));
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const twice = 2 * m;
    let coefficient = m * (b - m) * x / ((a + twice - 1) * (a + twice));
    d = 1 / nonzero(1 + coefficient * d);
    c = nonzero(1 + coefficient / c);
    h *= c * d;
    coefficient = -(a + m) * (sum + m) * x / ((a + twice) * (a + twice + 1));
    d = 1 / nonzero(1 + coefficient * d);
    c = nonzero(1 + coefficient / c);
    const change = c * d;
    h *= change;
    if (Math.abs(change - 1) < 1e-13) break;
  }
  return h;
}

const criticalCache = new Map<string, number>();

function critical(n: number, pairCount: number): number {
  const dof = n - 1;
  if (dof <= 0) return Infinity;
  // Family-wise 95% intervals for the differences between candidates.
  const comparisons = Math.max(1, pairCount);
  const key = `${n}:${comparisons}`;
  const cached = criticalCache.get(key);
  if (cached !== undefined) return cached;
  const a = dof / 2;
  const b = 0.5;
  const logBeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const tail = (t: number) => {
    // P(|T| >= t) for Student's t, expressed via the incomplete beta.
    const x = dof / (dof + t * t);
    const scale = Math.exp(a * Math.log(x) + b * Math.log1p(-x) - logBeta);
    return x < (a + 1) / (a + b + 2)
      ? scale * betaFraction(a, b, x) / a
      : 1 - scale * betaFraction(b, a, 1 - x) / b;
  };
  const alpha = 0.05 / comparisons;
  let low = 0;
  let high = 1;
  while (tail(high) > alpha) high *= 2;
  for (let i = 0; i < 48; i++) {
    const mid = (low + high) / 2;
    if (tail(mid) > alpha) low = mid;
    else high = mid;
  }
  const value = (low + high) / 2;
  if (criticalCache.size >= 128) criticalCache.clear();
  criticalCache.set(key, value);
  return value;
}

export function meanInterval(samples: number[], pairCount = 1): { mean: number; interval: Interval } {
  const n = samples.length;
  if (n === 0) throw new Error('A mean requires at least one sample');
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1)) : 0;
  const half = n > 1 ? sd / Math.sqrt(n) * critical(n, pairCount) : Infinity;
  return { mean, interval: { low: mean - half, high: mean + half, half } };
}

function nonnegativeMeanInterval(samples: number[]): { mean: number; interval: Interval } {
  const result = meanInterval(samples);
  return { mean: result.mean, interval: { ...result.interval, low: Math.max(0, result.interval.low) } };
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
    const gains = samples.map(value => value.gain);
    const losses = samples.map(value => value.loss);
    const gain = nonnegativeMeanInterval(gains);
    const loss = nonnegativeMeanInterval(losses);
    const won = samples.filter(value => value.won).length;
    const dealtIn = samples.filter(value => value.dealtIn).length;
    return {
      id, ...meanInterval(samples.map(value => value.delta)), won, dealtIn,
      gainMean: gain.mean, gainInterval: gain.interval,
      lossMean: loss.mean, lossInterval: loss.interval,
      gainHits: gains.filter(value => value > 0).length,
      lossHits: losses.filter(value => value > 0).length,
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
