import { simulate } from './rollout';
import { ESTIMATE_VERSION, summarize } from './statistics';
import { sampleWorld } from './world';
import { BUDGET_SAMPLES } from './types';
import type { Budget, EstimateRequest, EstimateResult, Outcome } from './types';

export const TARGET = BUDGET_SAMPLES;
// A slow browser can request the larger analysis explicitly; wall time is a hard
// cancellation, never a license to publish fewer or only fast samples.
export const ESTIMATE_TIMEOUT_MS = { quick: 8_000, deep: 48_000, precise: 210_000 } as const satisfies Record<Budget, number>;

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
  const deadline = start + ESTIMATE_TIMEOUT_MS[budget];
  const worlds: Outcome[][] = [];
  let attempts = 0;
  let simulated = false;
  let lastProgress = 0;
  let lastProgressAt = start;
  try {
    while (worlds.length < target && attempts < target * 5) {
      if (performance.now() >= deadline) return held('time', worlds.length, attempts);
      const world = sampleWorld(position, mixed(seed, attempts++));
      if (performance.now() >= deadline) return held('time', worlds.length, attempts);
      if (!world) continue;
      simulated = true;
      const outcomes: Outcome[] = [];
      for (const candidate of candidates) {
        const outcome = simulate(position, world, candidate);
        if (performance.now() >= deadline) return held('time', worlds.length, attempts);
        if (outcome === null) break;
        outcomes.push(outcome);
      }
      // An unsuccessful candidate discards the whole paired world. Never
      // count independent candidate completions as matched samples.
      if (outcomes.length !== candidates.length) continue;
      worlds.push(outcomes);
      if (progress) {
        const now = performance.now();
        if (worlds.length === target || worlds.length - lastProgress >= 16 || now - lastProgressAt >= 250) {
          lastProgress = worlds.length;
          lastProgressAt = now;
          progress(worlds.length, attempts);
        }
      }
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
