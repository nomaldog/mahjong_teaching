import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';

import { createServer } from 'vite';

const FOUR_HOURS_SECONDS = 4 * 60 * 60;
const MAX_OPERATIONS = 50_000;
const PROGRESS_INTERVAL_MS = 30_000;
const RATING_INTERVAL_MS = 5 * 60_000;
const WINDOWS = ['draw', 'discard', 'after-call', 'kan'];
const LEVEL_PATTERNS = [
  ['beginner', 'beginner', 'beginner', 'beginner'],
  ['intermediate', 'intermediate', 'intermediate', 'intermediate'],
  ['advanced', 'advanced', 'advanced', 'advanced'],
  ['beginner', 'intermediate', 'advanced', 'intermediate'],
  ['advanced', 'beginner', 'intermediate', 'beginner'],
  ['intermediate', 'advanced', 'beginner', 'advanced'],
];
const VIEW_KEYS = new Set([
  'human', 'phase', 'roundWind', 'round', 'honba', 'sticks', 'remaining', 'player',
  'players', 'hand', 'dora', 'decision', 'ronRestricted', 'publicEvents', 'result', 'final',
]);
const PLAYER_KEYS = new Set([
  'seat', 'wind', 'score', 'river', 'melds', 'meldCodes', 'concealedCount', 'riichi',
]);
const ACTION_KEYS = new Set(['id', 'kind', 'tileId', 'tiles', 'meld', 'label']);
const DECISION_KEYS = new Set(['id', 'seat', 'actions', 'offered', 'from', 'window']);
const EVENT_KEYS = new Set(['type', 'seat', 'code', 'replacement', 'drawn', 'riichi', 'meld']);

function usage() {
  return [
    'Usage: node scripts/release-soak.mjs [options]',
    `  --duration-seconds <n>  Active soak duration (default: ${FOUR_HOURS_SECONDS})`,
    '  --log-path <path>      Append JSONL to this path (default: test-results/release-soak.jsonl)',
    '  --start-index <n>      Start at this deterministic case index (default: 0)',
    '  --help                 Show this message',
  ].join('\n');
}

function parseArgs(argv) {
  const options = {
    durationSeconds: FOUR_HOURS_SECONDS,
    logPath: path.resolve('test-results/release-soak.jsonl'),
    startIndex: 0,
  };
  const readValue = (arg, index) => {
    const equals = arg.indexOf('=');
    if (equals >= 0) return { value: arg.slice(equals + 1), next: index };
    if (index + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
    return { value: argv[index + 1], next: index + 1 };
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--duration-seconds' || arg === '--duration' || arg.startsWith('--duration-seconds=')) {
      const read = readValue(arg, index);
      options.durationSeconds = Number(read.value);
      index = read.next;
    }
    else if (arg === '--log-path' || arg === '--log' || arg.startsWith('--log-path=')) {
      const read = readValue(arg, index);
      options.logPath = read.value === '-' ? '-' : path.resolve(read.value);
      index = read.next;
    }
    else if (arg === '--start-index' || arg.startsWith('--start-index=')) {
      const read = readValue(arg, index);
      options.startIndex = Number(read.value);
      index = read.next;
    }
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isFinite(options.durationSeconds) || options.durationSeconds <= 0) {
    throw new Error('--duration-seconds must be a positive number');
  }
  if (!Number.isSafeInteger(options.startIndex) || options.startIndex < 0) {
    throw new Error('--start-index must be a non-negative safe integer');
  }
  return options;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function same(actual, expected, message) {
  if (!isDeepStrictEqual(actual, expected)) throw new Error(`${message}: ${firstDifference(actual, expected)}`);
}

function firstDifference(actual, expected, location = '$') {
  if (Object.is(actual, expected)) return 'unknown difference';
  if (typeof actual !== typeof expected || actual === null || expected === null) {
    return `${location} actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`;
  }
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) {
      return `${location}.length actual=${actual?.length} expected=${expected?.length}`;
    }
    for (let index = 0; index < actual.length; index += 1) {
      if (!isDeepStrictEqual(actual[index], expected[index])) {
        return firstDifference(actual[index], expected[index], `${location}[${index}]`);
      }
    }
  }
  if (typeof actual === 'object') {
    const actualKeys = Reflect.ownKeys(actual);
    const expectedKeys = Reflect.ownKeys(expected);
    if (!isDeepStrictEqual(actualKeys, expectedKeys)) {
      return `${location}.keys actual=${JSON.stringify(actualKeys)} expected=${JSON.stringify(expectedKeys)}`;
    }
    for (const key of actualKeys) {
      if (!isDeepStrictEqual(actual[key], expected[key])) {
        return firstDifference(actual[key], expected[key], `${location}.${String(key)}`);
      }
    }
  }
  return `${location} actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`;
}

function assertOnlyKeys(value, allowed, label) {
  check(value && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  const unexpected = Object.keys(value).filter(key => !allowed.has(key));
  check(unexpected.length === 0, `${label} exposes unexpected keys: ${unexpected.join(', ')}`);
}

function mix32(value) {
  let mixed = (value ^ 0xa3f182e3) >>> 0;
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x21f0aaad) >>> 0;
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x735a2d97) >>> 0;
  return (mixed ^ (mixed >>> 15)) >>> 0;
}

function configFor(index) {
  const pattern = LEVEL_PATTERNS[index % LEVEL_PATTERNS.length];
  const rotation = Math.floor(index / LEVEL_PATTERNS.length) % 4;
  return {
    seed: mix32(index),
    dealer: Math.floor(index / 4) % 4,
    human: index % 4,
    levels: Array.from({ length: 4 }, (_, seat) => pattern[(seat + rotation) % 4]),
  };
}

function policyFor(index) {
  return ['reference', 'varied-discard', 'call-exploration'][index % 3];
}

function makeMetric() {
  return { count: 0, total: 0, min: Infinity, max: 0 };
}

function observe(metric, value) {
  metric.count += 1;
  metric.total += value;
  metric.min = Math.min(metric.min, value);
  metric.max = Math.max(metric.max, value);
}

function metricView(metric) {
  if (!metric.count) return { count: 0, meanMs: null, minMs: null, maxMs: null };
  return {
    count: metric.count,
    meanMs: Math.round(metric.total / metric.count * 100) / 100,
    minMs: Math.round(metric.min * 100) / 100,
    maxMs: Math.round(metric.max * 100) / 100,
  };
}

function makeLogger(logPath, startedAt, runId) {
  let descriptor = null;
  if (logPath !== '-') {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    descriptor = fs.openSync(logPath, 'a');
  }
  const emit = (event, fields = {}) => {
    const elapsedMs = performance.now() - startedAt;
    const line = `${JSON.stringify({
      runId,
      event,
      at: new Date().toISOString(),
      elapsedMs: Math.round(elapsedMs * 100) / 100,
      ...fields,
    })}\n`;
    process.stdout.write(line);
    if (descriptor !== null) fs.writeSync(descriptor, line);
  };
  return {
    emit,
    close() {
      if (descriptor !== null) {
        fs.fsyncSync(descriptor);
        fs.closeSync(descriptor);
        descriptor = null;
      }
    },
  };
}

function expectedPhysicalTiles() {
  const expected = new Map();
  for (const suit of ['m', 'p', 's', 'z']) {
    const maximum = suit === 'z' ? 7 : 9;
    for (let rank = 1; rank <= maximum; rank += 1) {
      for (let copy = 0; copy < 4; copy += 1) {
        const id = `${suit}${rank}-${copy}`;
        expected.set(id, `${suit}${suit !== 'z' && rank === 5 && copy === 0 ? 0 : rank}`);
      }
    }
  }
  return expected;
}

const EXPECTED_TILES = expectedPhysicalTiles();

function verifyWalls(walls) {
  for (const wall of walls) {
    check(Number.isSafeInteger(wall.index) && wall.index >= 0, 'Wall has an invalid index');
    check((wall.roundWind === 0 || wall.roundWind === 1) && wall.round >= 1 && wall.round <= 4,
      `Wall ${wall.index} has invalid round metadata`);
    check(Number.isSafeInteger(wall.honba) && wall.honba >= 0, `Wall ${wall.index} has invalid honba`);
    check(Array.isArray(wall.tiles) && wall.tiles.length === 136, `Wall ${wall.index} does not contain 136 tiles`);
    const ids = new Set();
    for (const tile of wall.tiles) {
      check(!ids.has(tile.id), `Wall ${wall.index} repeats physical tile ${tile.id}`);
      ids.add(tile.id);
      check(EXPECTED_TILES.get(tile.id) === tile.code,
        `Wall ${wall.index} has invalid physical tile ${tile.id}:${tile.code}`);
    }
    check(ids.size === EXPECTED_TILES.size, `Wall ${wall.index} is missing physical tiles`);
  }
}

function scoresBySeat(view) {
  const scores = [null, null, null, null];
  for (const player of view.players) scores[player.seat] = player.score;
  return scores;
}

function verifyPublicView(view) {
  assertOnlyKeys(view, VIEW_KEYS, 'MatchView');
  check(Array.isArray(view.players) && view.players.length === 4, 'MatchView must expose four players');
  check(new Set(view.players.map(player => player.seat)).size === 4, 'Player seats are not unique');
  check(new Set(view.players.map(player => player.wind)).size === 4, 'Player winds are not unique');
  for (const player of view.players) {
    assertOnlyKeys(player, PLAYER_KEYS, `PlayerView(${player.seat})`);
    check(Number.isSafeInteger(player.concealedCount) && player.concealedCount >= 0 && player.concealedCount <= 14,
      `Player ${player.seat} has invalid concealed count`);
    check(Array.isArray(player.river) && Array.isArray(player.melds), `Player ${player.seat} has invalid public tiles`);
  }
  const own = view.players.find(player => player.seat === view.human);
  check(own && own.concealedCount === view.hand.length, 'Own concealed count differs from the visible own hand');
  check(new Set(view.hand.map(tile => tile.id)).size === view.hand.length, 'Own hand contains duplicate physical IDs');
  if (view.decision) {
    assertOnlyKeys(view.decision, DECISION_KEYS, 'Decision');
    check(view.decision.seat === view.human, 'A private decision for another seat was exposed');
    check(WINDOWS.includes(view.decision.window), `Unknown estimate window ${view.decision.window}`);
    for (const action of view.decision.actions) {
      assertOnlyKeys(action, ACTION_KEYS, `Action(${action.id})`);
      if ((action.kind === 'discard' || action.kind === 'riichi') && action.tileId !== undefined) {
        check(view.hand.some(tile => tile.id === action.tileId), `Action ${action.id} points outside the own hand`);
      }
    }
  }
  for (const event of view.publicEvents ?? []) {
    assertOnlyKeys(event, EVENT_KEYS, `PublicEvent(${event.type})`);
    if (event.type === 'draw') {
      if (event.seat === view.human) check(typeof event.code === 'string', 'Own draw omitted its observed tile');
      else check(!Object.prototype.hasOwnProperty.call(event, 'code'), 'Opponent draw leaked a tile code');
    }
  }
}

function newRoundAccounting(view) {
  return {
    key: `${view.roundWind}:${view.round}:${view.honba}`,
    scores: scoresBySeat(view),
    sticks: view.sticks,
  };
}

function verifySettlement(view, roundStart) {
  const result = view.result;
  check(result && result.settlement, 'Round end omitted settlement accounting');
  const settlement = result.settlement;
  const scores = scoresBySeat(view);
  same(settlement.after, scores, 'Settlement after-scores differ from MatchView scores');
  check(settlement.roundWind === view.roundWind && settlement.round === view.round && settlement.honba === view.honba,
    'Settlement round identity differs from MatchView');
  check(roundStart.key === `${settlement.roundWind}:${settlement.round}:${settlement.honba}`,
    'Settlement identity differs from the round-start wall');
  for (let seat = 0; seat < 4; seat += 1) {
    check(settlement.before[seat] + settlement.delta[seat] === settlement.after[seat],
      `Settlement payout does not balance for seat ${seat}`);
    check(result.delta[seat] === settlement.after[seat] - roundStart.scores[seat],
      `Round delta differs from the round-start snapshot for seat ${seat}`);
    check(settlement.riichiPaid[seat] === roundStart.scores[seat] - settlement.before[seat],
      `Riichi accounting differs from the round-start snapshot for seat ${seat}`);
  }
  const roundDelta = result.delta.reduce((sum, value) => sum + value, 0);
  check(roundDelta + (view.sticks - roundStart.sticks) * 1000 === 0,
    'Round scores and table deposits do not conserve 100,000 points');
  if (settlement.wins.length) {
    const combined = [0, 0, 0, 0];
    for (const win of settlement.wins) {
      for (let seat = 0; seat < 4; seat += 1) combined[seat] += win.delta[seat];
      check(win.delta.reduce((sum, value) => sum + value, 0) === win.depositPoints,
        'A win delta does not isolate its table-deposit award');
    }
    same(combined, settlement.delta, 'Multiple-win payouts do not add up to the settlement delta');
  }
}

function verifyAccounting(view, state) {
  const scores = scoresBySeat(view);
  check(scores.every(Number.isSafeInteger), 'A player score is not an integer');
  check(Number.isSafeInteger(view.sticks) && view.sticks >= 0, 'Table deposit count is invalid');
  check(scores.reduce((sum, value) => sum + value, 0) + view.sticks * 1000 === 100_000,
    'Scores plus table deposits do not conserve 100,000 points');
  if (!state.round) state.round = newRoundAccounting(view);
  if (view.phase === 'round-end') verifySettlement(view, state.round);
  if (view.phase === 'match-end') {
    check(view.final && view.final.order.length === 4, 'Match end omitted a final result');
    check(new Set(view.final.order).size === 4, 'Final placement is not a four-seat permutation');
    same(view.final.scores, scores, 'Final scores differ from MatchView scores');
  }
}

function chooseAction(engine, view, policy, ordinal) {
  const actions = view.decision.actions;
  const winning = actions.find(action => action.kind === 'ron' || action.kind === 'tsumo');
  if (winning) return winning;
  const reference = engine.referenceAction();
  if (policy === 'call-exploration') {
    const call = actions.find(action => action.kind === 'kan')
      ?? actions.find(action => action.kind === 'pon')
      ?? actions.find(action => action.kind === 'chi');
    if (call) return call;
  }
  if (policy === 'varied-discard' && ordinal % 7 === 3) {
    const discards = actions.filter(action => action.kind === 'discard');
    if (discards.length > 1) return discards[(ordinal + view.human) % discards.length];
  }
  return reference ?? actions.find(action => action.kind === 'riichi') ?? actions[0];
}

function validateEstimate(result, candidates) {
  check(result && (result.status === 'complete' || result.status === 'held'), 'Quick estimate returned an invalid status');
  check(Number.isSafeInteger(result.n) && result.n >= 0 && result.n <= result.target,
    'Quick estimate returned an invalid sample count');
  check(Number.isSafeInteger(result.attempts) && result.attempts >= result.n,
    'Quick estimate returned an invalid attempt count');
  if (result.status === 'complete') {
    check(result.n === result.target, 'Complete quick estimate did not reach its target');
    same(new Set(result.candidates.map(candidate => candidate.id)),
      new Set(candidates.map(candidate => candidate.action.id)),
      'Quick estimate candidates differ from the legal public candidates');
    const expectedPairs = candidates.length * (candidates.length - 1) / 2;
    check(result.differences.length === expectedPairs, 'Quick estimate omitted paired differences');
  }
  else check(['candidates', 'not-enough-worlds', 'time', 'error'].includes(result.reason),
    'Held quick estimate omitted its documented reason');
}

function statsSnapshot(state, startedAt) {
  const elapsedSeconds = Math.max((performance.now() - startedAt) / 1000, 0.001);
  const memory = process.memoryUsage();
  return {
    counts: clone(state.counts),
    performance: {
      operationsPerSecond: Math.round(state.counts.operations / elapsedSeconds * 100) / 100,
      matches: metricView(state.metrics.match),
      replays: metricView(state.metrics.replay),
      undoReplays: metricView(state.metrics.undo),
      quickRatings: metricView(state.metrics.rating),
      rssMiB: Math.round(memory.rss / 1024 / 1024 * 100) / 100,
      heapUsedMiB: Math.round(memory.heapUsed / 1024 / 1024 * 100) / 100,
    },
  };
}

let parsed;
try {
  parsed = parseArgs(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error.message}\n${usage()}\n`);
  process.exitCode = 2;
}

if (parsed?.help) {
  process.stdout.write(`${usage()}\n`);
}
else if (parsed) {
  const startedAt = performance.now();
  const runId = `${Date.now().toString(36)}-${process.pid}`;
  const logger = makeLogger(parsed.logPath, startedAt, runId);
  let vite;
  let stopRequested = false;
  let nextProgressAt = startedAt + PROGRESS_INTERVAL_MS;
  let active = { stage: 'startup', matchIndex: parsed.startIndex };
  const state = {
    counts: {
      matchesStarted: 0,
      matchesCompleted: 0,
      roundsCompleted: 0,
      operations: 0,
      engineSteps: 0,
      humanInputs: 0,
      viewsChecked: 0,
      wallsChecked: 0,
      fullReplays: 0,
      undoSnapshotsCaptured: 0,
      undoSnapshotsVerified: 0,
      quickRatings: 0,
      quickRatingsComplete: 0,
      quickRatingsHeld: 0,
      windowsSeen: Object.fromEntries(WINDOWS.map(window => [window, 0])),
      windowsRated: Object.fromEntries(WINDOWS.map(window => [window, 0])),
      actionKinds: {},
      failures: 0,
    },
    metrics: {
      match: makeMetric(),
      replay: makeMetric(),
      undo: makeMetric(),
      rating: makeMetric(),
    },
    ratingBuffers: new Map(),
    nextRatingAt: startedAt,
  };

  const requestStop = signal => {
    stopRequested = true;
    active = { ...active, signal };
  };
  process.once('SIGINT', () => requestStop('SIGINT'));
  process.once('SIGTERM', () => requestStop('SIGTERM'));

  const progress = force => {
    const now = performance.now();
    if (!force && now < nextProgressAt) return;
    while (nextProgressAt <= now) nextProgressAt += PROGRESS_INTERVAL_MS;
    logger.emit('progress', {
      active,
      targetDurationSeconds: parsed.durationSeconds,
      ...statsSnapshot(state, startedAt),
    });
  };

  try {
    logger.emit('start', {
      monotonicClock: 'performance.now',
      targetDurationSeconds: parsed.durationSeconds,
      logPath: parsed.logPath,
      startIndex: parsed.startIndex,
    });
    vite = await createServer({
      logLevel: 'error',
      clearScreen: false,
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
      appType: 'custom',
    });
    const [gameModule, replayModule, positionModule, coachModule, estimateModule] = await Promise.all([
      vite.ssrLoadModule('/src/engine/game.ts'),
      vite.ssrLoadModule('/src/replay.ts'),
      vite.ssrLoadModule('/src/estimate/position.ts'),
      vite.ssrLoadModule('/src/coach/analyze.ts'),
      vite.ssrLoadModule('/src/estimate/run.ts'),
    ]);
    const { createMatch } = gameModule;
    const { replayMatch, nextUndoIndex } = replayModule;
    const { estimatePosition, selectCandidates } = positionModule;
    const { analyzeCoach } = coachModule;
    const { runEstimate } = estimateModule;

    const maybeRate = (engine, view, selected, source, force = false) => {
      if (!view.decision || !WINDOWS.includes(view.decision.window)) return;
      const window = view.decision.window;
      state.counts.windowsSeen[window] += 1;
      const position = estimatePosition(view);
      const candidates = selectCandidates(position, analyzeCoach(position), selected?.id);
      if (candidates.length >= 2 && candidates.length <= 4) {
        state.ratingBuffers.set(window, {
          position: clone(position),
          candidates: clone(candidates),
          source: { ...source, decisionId: view.decision.id, window },
        });
      }
      const due = force || state.counts.quickRatings === 0 || performance.now() >= state.nextRatingAt;
      if (!due || state.ratingBuffers.size === 0) return;
      const available = [...state.ratingBuffers.entries()].sort((left, right) => {
        const count = state.counts.windowsRated[left[0]] - state.counts.windowsRated[right[0]];
        return count || WINDOWS.indexOf(left[0]) - WINDOWS.indexOf(right[0]);
      });
      const [ratingWindow, input] = available[0];
      const before = clone(engine.view());
      const ratingSeed = mix32(input.source.seed ^ state.counts.quickRatings ^ 0x7ac58d31);
      active = { stage: 'quick-rating', ...input.source, ratingSeed };
      const ratingStarted = performance.now();
      const result = runEstimate({
        position: input.position,
        candidates: input.candidates,
        seed: ratingSeed,
        budget: 'quick',
      });
      const durationMs = performance.now() - ratingStarted;
      observe(state.metrics.rating, durationMs);
      validateEstimate(result, input.candidates);
      same(clone(engine.view()), before, 'Offline quick estimate mutated the live match');
      state.counts.quickRatings += 1;
      state.counts.windowsRated[ratingWindow] += 1;
      if (result.status === 'complete') state.counts.quickRatingsComplete += 1;
      else state.counts.quickRatingsHeld += 1;
      state.nextRatingAt = performance.now() + RATING_INTERVAL_MS;
      logger.emit('quick-rating', {
        source: input.source,
        ratingSeed,
        window: ratingWindow,
        durationMs: Math.round(durationMs * 100) / 100,
        status: result.status,
        samples: result.n,
        attempts: result.attempts,
        target: result.target,
        candidateCount: input.candidates.length,
        ...(result.reason ? { reason: result.reason } : {}),
      });
    };

    const runMatch = async matchIndex => {
      const config = configFor(matchIndex);
      const policy = policyFor(matchIndex);
      const matchStarted = performance.now();
      active = { stage: 'create-match', matchIndex, config, policy };
      state.counts.matchesStarted += 1;
      const engine = createMatch(clone(config));
      const initialWalls = clone(engine.wallsSince(0));
      verifyWalls(initialWalls);
      state.counts.wallsChecked += initialWalls.length;
      let wallCount = initialWalls.length;
      let expectedUndo = null;
      let decisionOrdinal = 0;
      let roundCount = 0;
      const events = [];
      const undoSnapshots = [];
      const accounting = { round: null };

      const inspect = view => {
        verifyPublicView(view);
        verifyAccounting(view, accounting);
        state.counts.viewsChecked += 1;
        return view;
      };
      const record = operation => {
        const walls = clone(engine.wallsSince(wallCount));
        verifyWalls(walls);
        state.counts.wallsChecked += walls.length;
        wallCount += walls.length;
        if (walls.length) {
          const view = engine.view();
          const wall = walls.at(-1);
          check(`${wall.roundWind}:${wall.round}:${wall.honba}` === `${view.roundWind}:${view.round}:${view.honba}`,
            'New wall metadata differs from the public round identity');
          accounting.round = newRoundAccounting(view);
        }
        events.push({ operation: clone(operation), walls });
        state.counts.operations += 1;
        progress(false);
      };

      for (let ordinal = 0; ordinal < MAX_OPERATIONS; ordinal += 1) {
        const view = inspect(engine.view());
        active = {
          stage: 'play-match', matchIndex, config, policy, operation: ordinal,
          phase: view.phase, roundWind: view.roundWind, round: view.round,
          decisionId: view.decision?.id, window: view.decision?.window,
        };
        if (view.phase === 'match-end') {
          check(view.final.scores.reduce((sum, score) => sum + score, 0) + view.sticks * 1000 === 100_000,
            'Final result does not conserve 100,000 points');
          break;
        }
        if (view.phase === 'round-end') {
          roundCount += 1;
          state.counts.roundsCompleted += 1;
          const operation = { type: 'next' };
          expectedUndo = nextUndoIndex(expectedUndo, events.length, operation);
          check(engine.apply(operation), 'Engine rejected next round');
          record(operation);
          state.counts.humanInputs += 1;
          continue;
        }
        if (view.decision) {
          const action = chooseAction(engine, view, policy, decisionOrdinal++);
          check(action, 'Engine exposed an empty human decision');
          maybeRate(engine, view, action, { matchIndex, seed: config.seed, human: config.human, dealer: config.dealer });
          if (action.kind === 'discard') {
            const snapshot = { index: events.length, view: clone(view) };
            if (undoSnapshots.length < 2) undoSnapshots.push(snapshot);
            else undoSnapshots[1] = snapshot;
            state.counts.undoSnapshotsCaptured += 1;
          }
          const operation = {
            type: 'action',
            decisionId: view.decision.id,
            actionId: action.id,
            assistance: 'none',
          };
          expectedUndo = nextUndoIndex(expectedUndo, events.length, operation, action.kind);
          check(engine.apply(operation), `Engine rejected legal ${action.kind} action ${action.id}`);
          record(operation);
          state.counts.humanInputs += 1;
          state.counts.actionKinds[action.kind] = (state.counts.actionKinds[action.kind] ?? 0) + 1;
          continue;
        }
        check(engine.step(), 'Engine stalled without a human decision');
        const step = engine.lastStep();
        check(step, 'Successful engine step did not expose a StepRecord');
        const operation = { type: 'engine-step', step: clone(step) };
        expectedUndo = nextUndoIndex(expectedUndo, events.length, operation);
        record(operation);
        state.counts.engineSteps += 1;
      }

      const finalView = inspect(engine.view());
      check(finalView.phase === 'match-end', `Match exceeded ${MAX_OPERATIONS} operations`);
      check(roundCount > 0, 'Complete East match contained no completed rounds');
      same(engine.wallsSince(0), engine.record().walls, 'Incremental walls differ from the private match record');

      active = { stage: 'full-replay', matchIndex, config, policy, operations: events.length };
      const replayStarted = performance.now();
      const restored = await replayMatch(clone(config), clone(initialWalls), clone(events));
      const replayDuration = performance.now() - replayStarted;
      observe(state.metrics.replay, replayDuration);
      same(restored.engine.view(), finalView, 'Full event replay produced a different final public view');
      same(restored.engine.record(), engine.record(), 'Full event replay produced a different private record');
      check(restored.wallCount === wallCount, 'Full replay consumed a different number of walls');
      check(restored.undoIndex === expectedUndo, 'Full replay produced a different undo checkpoint');
      state.counts.fullReplays += 1;

      if (undoSnapshots.length) {
        const snapshot = undoSnapshots[matchIndex % undoSnapshots.length];
        active = {
          stage: 'undo-replay', matchIndex, config, policy,
          checkpoint: snapshot.index, operations: events.length,
        };
        const undoStarted = performance.now();
        const undone = await replayMatch(clone(config), clone(initialWalls), clone(events.slice(0, snapshot.index)), snapshot.index);
        const undoDuration = performance.now() - undoStarted;
        observe(state.metrics.undo, undoDuration);
        same(clone(undone.engine.view()), snapshot.view, 'Undo replay did not restore the exact pre-discard snapshot');
        check(undone.undoIndex === null, 'Undo replay incorrectly reopened an older discard');
        state.counts.undoSnapshotsVerified += 1;
      }

      const matchDuration = performance.now() - matchStarted;
      observe(state.metrics.match, matchDuration);
      state.counts.matchesCompleted += 1;
      logger.emit('match-complete', {
        matchIndex,
        config,
        policy,
        durationMs: Math.round(matchDuration * 100) / 100,
        operations: events.length,
        rounds: roundCount,
        walls: wallCount,
        replayMs: Math.round(replayDuration * 100) / 100,
        undoCheckpoint: undoSnapshots.length ? undoSnapshots[matchIndex % undoSnapshots.length].index : null,
      });
    };

    let matchIndex = parsed.startIndex;
    do {
      await runMatch(matchIndex);
      matchIndex += 1;
      progress(false);
    } while (!stopRequested && performance.now() - startedAt < parsed.durationSeconds * 1000);

    active = { stage: stopRequested ? 'stopped' : 'complete', nextMatchIndex: matchIndex };
    progress(true);
    logger.emit(stopRequested ? 'stopped' : 'complete', {
      actualDurationSeconds: Math.round((performance.now() - startedAt) / 10) / 100,
      targetDurationSeconds: parsed.durationSeconds,
      nextMatchIndex: matchIndex,
      ...statsSnapshot(state, startedAt),
    });
  } catch (error) {
    state.counts.failures += 1;
    logger.emit('failure', {
      active,
      actualDurationSeconds: Math.round((performance.now() - startedAt) / 10) / 100,
      targetDurationSeconds: parsed.durationSeconds,
      error: {
        name: error?.name ?? 'Error',
        message: error?.message ?? String(error),
        stack: error?.stack,
      },
      ...statsSnapshot(state, startedAt),
    });
    process.exitCode = 1;
  } finally {
    if (vite) await vite.close();
    logger.close();
  }
}
