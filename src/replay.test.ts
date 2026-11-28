import { expect, it } from 'vitest';
import { createMatch } from './engine/game';
import type { MatchConfig } from './engine/types';
import { nextUndoIndex, replayMatch } from './replay';
import type { SavedEvent } from './storage/matches';

const config: MatchConfig = { seed: 19375, human: 0, dealer: 0, levels: ['beginner', 'beginner', 'beginner', 'beginner'] };

function localRun() {
  const engine = createMatch(config);
  const initialWalls = engine.wallsSince(0);
  let wallCount = initialWalls.length;
  const events: SavedEvent[] = [];
  const record = (operation: SavedEvent['operation']) => {
    const walls = engine.wallsSince(wallCount);
    wallCount += walls.length;
    events.push({ operation, walls });
  };
  const advance = () => {
    for (let attempts = 0; !engine.view().decision && attempts < 64; attempts++) {
      expect(engine.step()).toBe(true);
      record({ type: 'engine-step', step: engine.lastStep()! });
    }
    expect(engine.view().decision).not.toBeNull();
  };
  const discard = (index = 0) => {
    const decision = engine.view().decision!;
    const action = decision.actions.filter(candidate => candidate.kind === 'discard')[index];
    expect(action).toBeDefined();
    const operation = { type: 'action', decisionId: decision.id, actionId: action.id } as const;
    expect(engine.apply(operation)).toBe(true);
    record(operation);
  };
  return { engine, initialWalls, events, advance, discard };
}

it('replays the saved checkpoint before a discard after intervening CPU turns and a new draw', async () => {
  const { engine, initialWalls, events, advance, discard } = localRun();
  advance();
  const before = engine.view();
  const index = events.length;
  discard();
  advance();
  expect(engine.view().decision!.id).not.toBe(before.decision!.id);

  const resumed = await replayMatch(config, initialWalls, events);
  expect(resumed.engine.view()).toEqual(engine.view());
  expect(resumed.undoIndex).toBe(index);
  expect(resumed.review).toHaveLength(1);
  const restored = await replayMatch(config, initialWalls, events.slice(0, index), index);
  expect(restored.engine.view()).toEqual(before);
  expect(restored.review).toEqual([]);
  expect(restored.undoIndex).toBeNull();
});

it('does not re-open an older discard for undo after resume, and accepts a different replacement', async () => {
  const { engine, initialWalls, events, advance, discard } = localRun();
  advance();
  const first = events.length;
  discard();
  advance();
  const second = events.length;
  const before = engine.view();
  discard();
  advance();
  const prefix = events.slice(0, second);
  expect((await replayMatch(config, initialWalls, prefix)).undoIndex).toBe(first);
  const resumed = await replayMatch(config, initialWalls, prefix, second);
  expect(resumed.undoIndex).toBeNull();
  expect(resumed.review).toHaveLength(1);

  const alternative = before.decision!.actions.filter(action => action.kind === 'discard')[1];
  const operation = { type: 'action', decisionId: before.decision!.id, actionId: alternative.id } as const;
  expect(resumed.engine.apply(operation)).toBe(true);
  const revised = await replayMatch(config, initialWalls, [...prefix, { operation, walls: [] }], second);
  expect(revised.engine.view()).toEqual(resumed.engine.view());
  expect(revised.undoIndex).toBe(second);
  expect(revised.review).toHaveLength(2);
});

it('keeps only the latest normal discard and clears the slot for another committed decision', () => {
  const turn = { type: 'action', decisionId: 'turn', actionId: 'action' } as const;
  expect(nextUndoIndex(4, 8, turn, 'discard')).toBe(8);
  for (const kind of ['riichi', 'chi', 'pon', 'pass', 'kan', 'ron', 'tsumo', 'abort'] as const) {
    expect(nextUndoIndex(4, 8, turn, kind)).toBeNull();
  }
  expect(nextUndoIndex(4, 8, { type: 'next' })).toBeNull();
});
