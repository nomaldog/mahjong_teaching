import { beforeAll, describe, expect, it } from 'vitest';

import { createMatch } from './game';
import type { RecordedMatchEngine, RoundWallRecord, StepRecord } from './game';
import type { Action, ActionKind, Levels, MatchConfig, MatchEvent, MatchView, RoundResult } from './types';

const CONFIG: MatchConfig = {
  seed: 0x4d_41_48_4a,
  dealer: 0,
  human: 0,
  levels: ['beginner', 'beginner', 'beginner', 'beginner'],
};

const NEXT_LEVELS: Levels = ['beginner', 'intermediate', 'beginner', 'intermediate'];
const MAX_OPERATIONS = 30_000;

type RecordedOperation =
  | { type: 'event'; event: MatchEvent }
  | { type: 'step'; step: StepRecord };

interface CompletedRun {
  finalView: MatchView;
  operations: RecordedOperation[];
  initialWalls: RoundWallRecord[];
  results: RoundResult[];
  chosenKinds: ActionKind[];
  record: ReturnType<RecordedMatchEngine['record']>;
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function chooseAction(actions: Action[]): Action {
  const priority: ActionKind[] = [
    'ron',
    'tsumo',
    'riichi',
    'kan',
    'pon',
    'chi',
    'discard',
    'abort',
    'pass',
  ];
  for (const kind of priority) {
    const action = actions.find((candidate) => candidate.kind === kind);
    if (action) return action;
  }
  throw new Error('The engine exposed an empty decision');
}

function applyAndRecord(
  engine: RecordedMatchEngine,
  event: MatchEvent,
  operations: RecordedOperation[],
): void {
  if (!engine.apply(event)) throw new Error(`Engine rejected ${event.type}`);
  operations.push({ type: 'event', event: copy(event) });
}

function completeMatch(engine: RecordedMatchEngine): CompletedRun {
  const operations: RecordedOperation[] = [];
  const results: RoundResult[] = [];
  const chosenKinds: ActionKind[] = [];
  const initialWalls = copy(engine.record().walls);
  let changedLevels = false;

  for (let count = 0; count < MAX_OPERATIONS; count += 1) {
    const view = engine.view();
    if (view.phase === 'match-end') {
      return {
        finalView: copy(view),
        operations,
        initialWalls,
        results,
        chosenKinds,
        record: copy(engine.record()),
      };
    }

    if (view.phase === 'round-end') {
      if (view.result) results.push(copy(view.result));
      if (!changedLevels) {
        applyAndRecord(engine, { type: 'levels', levels: NEXT_LEVELS }, operations);
        changedLevels = true;
      }
      applyAndRecord(engine, { type: 'next' }, operations);
      continue;
    }

    if (view.decision) {
      if (view.decision.seat !== view.human) {
        throw new Error('Only the human seat may be exposed as a UI decision');
      }
      const action = chooseAction(view.decision.actions);
      chosenKinds.push(action.kind);
      applyAndRecord(engine, {
        type: 'action',
        decisionId: view.decision.id,
        actionId: action.id,
      }, operations);
      continue;
    }

    if (!engine.step()) throw new Error('Engine stalled without a decision');
    const step = engine.lastStep();
    if (!step) throw new Error('An automatic step was not recorded');
    operations.push({ type: 'step', step: copy(step) });
  }

  throw new Error(`Match exceeded ${MAX_OPERATIONS} operations`);
}

function replay(config: MatchConfig, operations: RecordedOperation[]): RecordedMatchEngine {
  const engine = createMatch(copy(config));
  for (const operation of operations) {
    const accepted = operation.type === 'event'
      ? engine.apply(copy(operation.event))
      : engine.step(copy(operation.step));
    if (!accepted) throw new Error(`Replay rejected ${operation.type}`);
  }
  return engine;
}

function firstDecision(engine: RecordedMatchEngine): MatchView {
  for (let count = 0; count < 5_000; count += 1) {
    const view = engine.view();
    if (view.phase === 'playing' && view.decision) return view;
    if (view.phase === 'round-end') {
      if (!engine.apply({ type: 'next' })) throw new Error('Could not leave a CPU-only round');
    }
    else if (!engine.step()) {
      throw new Error('Engine stalled before the first human decision');
    }
  }
  throw new Error('No human decision was reached');
}

describe('match engine integration', () => {
  let completed: CompletedRun;

  beforeAll(() => {
    completed = completeMatch(createMatch(copy(CONFIG)));
  }, 60_000);

  it('plays a fixed-seed east match against three CPUs to completion', () => {
    expect(completed.finalView.phase).toBe('match-end');
    expect(completed.finalView.final).not.toBeNull();
    expect(completed.finalView.final?.order).toHaveLength(4);
    expect(new Set(completed.finalView.final?.order).size).toBe(4);
    expect(completed.finalView.final?.scores.reduce((sum, score) => sum + score, 0)).toBe(100_000);
    expect(completed.results.length).toBeGreaterThan(0);
    expect(completed.results.every((result) => result.title.length > 0)).toBe(true);
    expect(completed.chosenKinds.length).toBeGreaterThan(0);
    expect(completed.operations.some(
      (operation) => operation.type === 'event' && operation.event.type === 'levels',
    )).toBe(true);
    expect(completed.record.walls.length).toBeGreaterThan(0);
    expect(completed.record.walls.every((wall) => wall.tiles.length === 136)).toBe(true);
    expect(completed.record.walls.every(
      (wall) => new Set(wall.tiles.map((tile) => tile.id)).size === 136,
    )).toBe(true);
  });

  it('replays the saved inputs and CPU steps to the identical final result', () => {
    const restored = replay(CONFIG, completed.operations);
    expect(restored.view()).toEqual(completed.finalView);
    expect(restored.record()).toEqual(completed.record);
    expect(restored.record().walls).toEqual(completed.record.walls);
  }, 60_000);

  it('generates the same physical wall for the same seed and a different wall for another seed', () => {
    const first = createMatch(copy(CONFIG)).record().walls;
    const second = createMatch(copy(CONFIG)).record().walls;
    const other = createMatch({ ...copy(CONFIG), seed: CONFIG.seed + 1 }).record().walls;
    expect(first).toEqual(second);
    expect(first[0]?.tiles).not.toEqual(other[0]?.tiles);
  });

  it('rejects a consumed decision id without changing state or the event log', () => {
    const engine = createMatch(copy(CONFIG));
    const view = firstDecision(engine);
    const decision = view.decision!;
    const action = chooseAction(decision.actions);
    const event: MatchEvent = {
      type: 'action',
      decisionId: decision.id,
      actionId: action.id,
    };

    expect(engine.apply(event)).toBe(true);
    const afterView = copy(engine.view());
    const afterRecord = copy(engine.record());

    expect(engine.apply(event)).toBe(false);
    expect(engine.view()).toEqual(afterView);
    expect(engine.record()).toEqual(afterRecord);
  });
});
