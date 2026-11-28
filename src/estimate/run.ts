import { simulate } from './rollout';
import { ESTIMATE_VERSION, summarize } from './statistics';
import { sampleWorld } from './world';
import type { EstimateRequest, EstimateResult, Outcome } from './types';

export const TARGET = { quick: 128, deep: 1024 } as const;
// A slow browser can request the larger analysis explicitly; wall time is a hard
// cancellation, never a license to publish fewer or only fast samples.
const MAX_MS = { quick: 8_000, deep: 48_000 };

function mixed(seed: number, index: number) {
  let x = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ x >>> 16, 0x21f0aaad);
  x = Math.imul(x ^ x >>> 15, 0x735a2d97);
  return (x ^ x >>> 15) >>> 0;
}

export function runEstimate(request: EstimateRequest, progress?: (n: number, attempts: number) => void): EstimateResult {
  const { position, candidates, seed, budget } = request;
  const target = TARGET[budget];
  const held = (reason: EstimateResult['reason'], n = 0, attempts = 0): EstimateResult => ({
    status: 'held', version: ESTIMATE_VERSION, n, attempts, target, candidates: [], differences: [], reason,
  });
  if (candidates.length < 2 || candidates.length > 4 || !position.decision) return held('candidates');
  const start = performance.now();
  const worlds: Outcome[][] = [];
  let attempts = 0;
  let simulated = false;
  try {
    while (worlds.length < target && attempts < target * 5) {
      if (performance.now() - start > MAX_MS[budget]) return held('time', worlds.length, attempts);
      const world = sampleWorld(position, mixed(seed, attempts++));
      if (!world) continue;
      simulated = true;
      const outcomes = candidates.map(candidate => simulate(position, world, candidate));
      if (outcomes.every(outcome => outcome !== null)) worlds.push(outcomes as Outcome[]);
      if (attempts % 16 === 0) progress?.(worlds.length, attempts);
    }
    if (worlds.length !== target) return held(simulated && !worlds.length ? 'error' : 'not-enough-worlds', worlds.length, attempts);
    return {
      status: 'complete', version: ESTIMATE_VERSION, n: worlds.length, attempts, target,
      ...summarize(candidates.map(candidate => candidate.action.id), worlds),
    };
  } catch {
    return held('error', worlds.length, attempts);
  }
}
