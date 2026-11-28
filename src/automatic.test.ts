import { expect, it } from 'vitest';
import { advanceAutomatic, visibleMove } from './automatic';
import { createMatch } from './engine/game';
import type { MatchConfig } from './engine/types';
import { replayMatch } from './replay';
import type { SavedEvent } from './storage/matches';

it('preserves presented CPU moves and individual replay records when grouping invisible work', async () => {
  const config: MatchConfig = { seed: 19_375, dealer: 1, human: 0,
    levels: ['beginner', 'beginner', 'beginner', 'beginner'] };
  const engine = createMatch(config);
  const initialWalls = engine.wallsSince(0);
  const events: SavedEvent[] = [];
  let wallCount = initialWalls.length;
  let savedBatches = 0;
  const opponentsWhoDrew = new Set<number>();
  for (let i = 0; i < 30; i++) {
    const before = engine.view();
    if (before.decision) break;
    const previousDiscards = before.players.reduce((total, player) => total + player.river.length, 0);
    const batch = advanceAutomatic(engine, before, wallCount);
    const currentDiscards = batch.view.players.reduce((total, player) => total + player.river.length, 0);
    expect(currentDiscards - previousDiscards).toBeLessThanOrEqual(1);
    expect(batch.events.every(event => event.operation.type === 'engine-step')).toBe(true);
    expect(batch.events.length).toBeGreaterThan(0);
    for (const player of batch.view.players) if (player.seat !== batch.view.human && player.concealedCount === 14) {
      opponentsWhoDrew.add(player.seat);
    }
    savedBatches++;
    events.push(...batch.events);
    wallCount = batch.wallCount;
  }
  expect(engine.view().decision).not.toBeNull();
  expect(events.length).toBeGreaterThan(savedBatches);
  expect(opponentsWhoDrew.size).toBeGreaterThan(0);
  const replayed = await replayMatch(config, initialWalls, events);
  expect(replayed.engine.view()).toEqual(engine.view());
  expect(replayed.engine.record()).toEqual(engine.record());
});

it('treats an upgraded meld as a visible move even without a new meld slot', () => {
  const engine = createMatch({ seed: 0, dealer: 0, human: 0, levels: ['beginner', 'beginner', 'beginner', 'beginner'] });
  const before = engine.view();
  before.players[1].meldCodes = ['p777+'];
  const after = engine.view();
  after.players[1].meldCodes = ['p777+7'];
  expect(visibleMove(before, after)).toBe(true);
});
