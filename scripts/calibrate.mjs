import { createServer } from 'vite';

// Independent live matches, not worlds drawn by the analysis sampler.
const size = Number(process.argv[2] ?? 8);
if (!Number.isInteger(size) || size < 2 || size > 256) throw new Error('Choose 2–256 held-out matches.');
const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
try {
  const { createMatch } = await vite.ssrLoadModule('/src/engine/game.ts');
  const { estimatePosition, selectCandidates } = await vite.ssrLoadModule('/src/estimate/position.ts');
  const { analyzeCoach } = await vite.ssrLoadModule('/src/coach/analyze.ts');
  const { runEstimate } = await vite.ssrLoadModule('/src/estimate/run.ts');
  const rows = [];
  const durations = [];
  let held = 0;
  for (let index = 0; index < size; index++) {
    if (size > 32 && index % 16 === 0) console.error(`Held-out matches: ${index}/${size}`);
    const actual = createMatch({
      seed: (0xa3f182e3 + Math.imul(index, 0x1c045a77)) >>> 0, dealer: index % 4, human: 0,
      levels: Array(4).fill('intermediate'),
    });
    let input;
    let roundEnd;
    for (let step = 0; step < 1600; step++) {
      const view = actual.view();
      if (view.phase !== 'playing') { roundEnd = view; break; }
      if (view.decision) {
        const choice = actual.referenceAction() ?? view.decision.actions[0];
        if (!input && view.remaining <= 62 && choice?.kind === 'discard') {
          const position = estimatePosition(view);
          const candidates = selectCandidates(position, analyzeCoach(position), choice.id);
          if (candidates.length >= 2) input = { position, candidates, chosen: choice.id };
        }
        if (!choice || !actual.apply({ type: 'action', decisionId: view.decision.id, actionId: choice.id })) {
          throw new Error('Reference action rejected');
        }
      } else if (!actual.step()) throw new Error('Reference play unexpectedly stopped');
    }
    if (!input || !roundEnd?.result) { held++; continue; }
    const actualEvents = actual.roundEvidence();
    const observed = roundEnd.players.find(player => player.seat === 0).score -
      input.position.players.find(player => player.seat === 0).score;
    const start = performance.now();
    const result = runEstimate({ position: input.position, candidates: input.candidates, seed: 0x7ac58d31, budget: 'quick' });
    durations.push(Math.round(performance.now() - start));
    const predicted = result.candidates.find(candidate => candidate.id === input.chosen);
    if (!predicted) { held++; continue; }
    rows.push({ predicted: [predicted.won / result.n, predicted.dealtIn / result.n], actual: [
      Number(actualEvents.won), Number(actualEvents.dealtIn),
    ], expected: predicted.mean, observed });
  }
  const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const score = index => ({
    brier: mean(rows.map(row => (row.predicted[index] - row.actual[index]) ** 2)),
    leaveOneOutFrequencyBrier: rows.length < 2 ? null : mean(rows.map((row, i) =>
      (mean(rows.filter((_, j) => i !== j).map(other => other.actual[index])) - row.actual[index]) ** 2)),
    bins: [0, .25, .5, .75].map(low => {
      const bin = rows.filter(row => row.predicted[index] >= low &&
        (low === .75 || row.predicted[index] < low + .25));
      return { low, n: bin.length, forecast: mean(bin.map(row => row.predicted[index])),
        observed: mean(bin.map(row => row.actual[index])) };
    }),
  });
  console.log(JSON.stringify({
    model: 'intermediate SimplePlayer / first eligible East 1 discard / fixed held-out seeds',
    completed: rows.length, held, durationsMs: durations, win: score(0), dealIn: score(1),
    meanForecastPoints: mean(rows.map(row => row.expected)), meanActualPoints: mean(rows.map(row => row.observed)),
    meanAbsolutePointError: mean(rows.map(row => Math.abs(row.expected - row.observed))),
    calibrationStatus: 'pilot only; not enough to show real probabilities',
  }, null, 2));
} finally {
  await vite.close();
}
