import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MatchConfig } from '../engine/types';
import { appendEvent, appendEvents, claimMatch, hasActiveMatch, openMatches, readActiveMatch, SaveConflict, startMatch, truncateEvents, UnreadableMatch } from './matches';
import type { SavedEvent } from './matches';

const config: MatchConfig = { seed: 12345, dealer: 1, human: 0, levels: ['beginner', 'beginner', 'intermediate', 'advanced'] };
let database: IDBDatabase;

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase('mahjong-teaching');
    deletion.onsuccess = () => resolve();
    deletion.onerror = () => reject(deletion.error);
  });
  database = await openMatches();
});
afterEach(() => database.close());

function discard(index: number, name = 'discard'): SavedEvent {
  return { operation: { type: 'action', decisionId: `d${index}`, actionId: name, assistance: 'hint' }, walls: [] };
}

function accept<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

describe('IndexedDB session log', () => {
  it('restores config and ordered durable events after reopening', async () => {
    expect(await hasActiveMatch(database)).toBe(false);
    const start = await startMatch(database, config);
    const action = { operation: { type: 'action', decisionId: 'd1', actionId: 'discard' } as const, walls: [] };
    const next = { operation: { type: 'next' } as const, walls: [] };
    const first = await appendEvent(database, start, action);
    await appendEvent(database, first, next);
    database.close();
    database = await openMatches();
    expect(await hasActiveMatch(database)).toBe(true);
    expect(await readActiveMatch(database)).toMatchObject({
      match: { config, revision: 2 }, events: [action, next],
    });
  });

  it('rejects an old tab and duplicate revision without changing the log', async () => {
    const first = await startMatch(database, config);
    const otherTab = await openMatches();
    try {
      const claimed = await claimMatch(otherTab, first);
      const next = { operation: { type: 'next' } as const, walls: [] };
      await expect(appendEvent(database, first, next)).rejects.toBeInstanceOf(SaveConflict);
      await appendEvent(otherTab, claimed, next);
      await expect(appendEvent(otherTab, claimed, next)).rejects.toBeInstanceOf(SaveConflict);
      await expect(claimMatch(database, first)).rejects.toBeInstanceOf(SaveConflict);
      expect((await readActiveMatch(database))?.events).toEqual([next]);
    } finally {
      otherTab.close();
    }
  });

  it('accepts exactly one concurrent append to the same revision', async () => {
    const match = await startMatch(database, config);
    const next = { operation: { type: 'next' } as const, walls: [] };
    const results = await Promise.allSettled([
      appendEvent(database, match, next), appendEvent(database, match, next),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({
      reason: expect.any(SaveConflict),
    });
    expect((await readActiveMatch(database))?.events).toHaveLength(1);
  });

  it('commits the exact batch order and advances revision by the number written', async () => {
    const start = await startMatch(database, config);
    const first = discard(1);
    const next: SavedEvent = {
      operation: { type: 'next' },
      walls: [{ index: 1, roundWind: 0, round: 2, honba: 0, tiles: [] }],
    };
    const batch = [discard(2), next, discard(3)] as const;
    const initial = await appendEvent(database, start, first);
    const saved = await appendEvents(database, initial, batch);
    expect(saved.revision).toBe(initial.revision + batch.length);
    expect(await appendEvents(database, saved, [])).toEqual(saved);
    database.close();
    database = await openMatches();
    expect(await readActiveMatch(database)).toEqual({ match: saved, events: [first, ...batch] });
    const keys = await accept(database.transaction('events').objectStore('events').getAllKeys());
    expect(keys).toEqual([1, 2, 3, 4].map(sequence => [start.id, sequence]));
  });

  it('rejects a competing batch or no-op from a stale tab without mixing any events', async () => {
    const start = await startMatch(database, config);
    const tab = await openMatches();
    try {
      const owner = await claimMatch(tab, start);
      await expect(appendEvents(database, start, [discard(1), discard(2)])).rejects.toBeInstanceOf(SaveConflict);
      await expect(appendEvents(database, start, [])).rejects.toBeInstanceOf(SaveConflict);

      const left = [discard(1, 'left-a'), discard(2, 'left-b')];
      const right = [discard(1, 'right-a'), discard(2, 'right-b'), discard(3, 'right-c')];
      const results = await Promise.allSettled([
        appendEvents(database, owner, left), appendEvents(tab, owner, right),
      ]);
      const winner = results.findIndex(result => result.status === 'fulfilled');
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(results[1 - winner]).toMatchObject({ reason: expect.any(SaveConflict) });
      const committed = winner === 0 ? left : right;
      expect(await readActiveMatch(database)).toMatchObject({ match: { revision: committed.length }, events: committed });
    } finally {
      tab.close();
    }
  });

  it('rolls back already queued writes when a later event cannot be cloned', async () => {
    const start = await startMatch(database, config);
    const uncloneable = { ...discard(2), invalid: () => null };
    await expect(appendEvents(database, start, [discard(1), uncloneable, discard(3)]))
      .rejects.toMatchObject({ name: 'DataCloneError' });
    expect(await readActiveMatch(database)).toEqual({ match: start, events: [] });
  });

  it('rolls back the entire batch when a later IndexedDB key conflicts', async () => {
    const start = await startMatch(database, config);
    const collision = database.transaction('events', 'readwrite');
    await accept(collision.objectStore('events').add({ id: start.id, seq: 2, event: discard(9) }));
    await expect(appendEvents(database, start, [discard(1), discard(2)]))
      .rejects.toMatchObject({ name: 'ConstraintError' });
    const keys = await accept(database.transaction('events').objectStore('events').getAllKeys());
    const saved = await accept(database.transaction('matches').objectStore('matches').get(start.id));
    expect(keys).toEqual([[start.id, 2]]);
    expect(saved).toEqual(start);
  });

  it('rejects an incomplete log instead of replaying it at the wrong turn', async () => {
    const match = await startMatch(database, config);
    const next = { operation: { type: 'next' } as const, walls: [] };
    await appendEvent(database, match, next);
    const transaction = database.transaction('events', 'readwrite');
    transaction.objectStore('events').delete([match.id, 1]);
    await expect(readActiveMatch(database)).rejects.toBeInstanceOf(UnreadableMatch);
  });

  it('atomically removes the suffix, and rejects stale readers even at the same log length again', async () => {
    const start = await startMatch(database, config);
    const first = { operation: { type: 'action', decisionId: 'd1', actionId: 'first' } as const, walls: [] };
    const abandoned = { operation: { type: 'action', decisionId: 'd2', actionId: 'discard-a' } as const, walls: [] };
    const replacement = { operation: { type: 'action', decisionId: 'd2', actionId: 'discard-b' } as const, walls: [] };
    const stale = await appendEvent(database, await appendEvent(database, start, first), abandoned);
    const undo = await truncateEvents(database, stale, 1);
    expect(await readActiveMatch(database)).toMatchObject({ match: { revision: 1, undoFloor: 1 }, events: [first] });

    const replaced = await appendEvent(database, undo, replacement);
    expect(replaced.revision).toBe(stale.revision);
    await expect(appendEvent(database, stale, abandoned)).rejects.toBeInstanceOf(SaveConflict);
    await expect(claimMatch(database, stale)).rejects.toBeInstanceOf(SaveConflict);
    await expect(truncateEvents(database, stale, 1)).rejects.toBeInstanceOf(SaveConflict);
    await expect(truncateEvents(database, replaced, 0)).rejects.toBeInstanceOf(RangeError);
    expect(await readActiveMatch(database)).toEqual({ match: replaced, events: [first, replacement] });
  });

  it('can undo into the middle of a batch and rejects the abandoned batch at the same revision', async () => {
    const start = await startMatch(database, config);
    const retained = discard(1);
    const previous = await appendEvents(database, start, [retained, discard(2), discard(3)]);
    const truncated = await truncateEvents(database, previous, 1);
    expect(await readActiveMatch(database)).toEqual({ match: truncated, events: [retained] });
    const newEvents = [discard(2, 'new-a'), discard(3, 'new-b')];
    const branched = await appendEvents(database, truncated, newEvents);
    expect(branched).toMatchObject({ revision: previous.revision, undoFloor: 1 });
    expect(branched.branch).not.toBe(previous.branch);
    await expect(appendEvents(database, previous, [discard(4), discard(5)])).rejects.toBeInstanceOf(SaveConflict);
    expect(await readActiveMatch(database)).toEqual({ match: branched, events: [retained, ...newEvents] });
  });

  it('uses the same tab ownership rule as appending to a match', async () => {
    const start = await startMatch(database, config);
    const discard = { operation: { type: 'action', decisionId: 'd1', actionId: 'discard' } as const, walls: [] };
    const oldOwner = await appendEvent(database, start, discard);
    const newOwner = await claimMatch(database, oldOwner);
    await expect(truncateEvents(database, oldOwner, 0)).rejects.toBeInstanceOf(SaveConflict);
    expect(await readActiveMatch(database)).toEqual({ match: newOwner, events: [discard] });
  });

  it('keeps an unfamiliar archive intact when starting a new match', async () => {
    const old = await startMatch(database, config);
    const tx = database.transaction('matches', 'readwrite');
    tx.objectStore('matches').put({ ...old, format: 'future-format' });
    await expect(readActiveMatch(database)).rejects.toBeInstanceOf(UnreadableMatch);
    const current = await startMatch(database, { ...config, seed: 2 });
    expect((await readActiveMatch(database))?.match).toEqual(current);
    const archived = database.transaction('matches').objectStore('matches').get(old.id);
    await expect(new Promise(resolve => { archived.onsuccess = () => resolve(archived.result); }))
      .resolves.toMatchObject({ format: 'future-format' });
  });
});
