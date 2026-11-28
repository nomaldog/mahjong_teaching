import type { MatchConfig, MatchEvent } from '../engine/types';
import type { RoundWallRecord, StepRecord } from '../engine/game';

const DATABASE = 'mahjong-teaching';
const FORMAT = 'east-v1/core-1.4.1/ai-1.3.0';
const ACTIVE = 'active';

function makeId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface SavedMatch {
  id: string;
  format: typeof FORMAT;
  config: MatchConfig;
  owner: string;
  revision: number;
  /** Changes on undo, so reaching the same log length cannot validate an older read. */
  branch?: string;
  /** Discards before this index were already committed when undo was used. */
  undoFloor?: number;
  initialWalls: RoundWallRecord[];
}

export interface SavedEvent {
  operation: MatchEvent | { type: 'engine-step'; step: StepRecord };
  walls: RoundWallRecord[];
}

export class SaveConflict extends Error {}
export class UnreadableMatch extends Error {}

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  const result = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Save aborted'));
  });
  // A failing request may reject before the caller awaits the transaction.
  void result.catch(() => {});
  return result;
}

export function openMatches(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let blocked = false;
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('meta');
      opening.result.createObjectStore('matches', { keyPath: 'id' });
      opening.result.createObjectStore('events', { keyPath: ['id', 'seq'] });
    };
    opening.onblocked = () => {
      blocked = true;
      reject(new Error('Database upgrade blocked'));
    };
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      if (blocked) return database.close();
      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

export async function hasActiveMatch(database: IDBDatabase): Promise<boolean> {
  return (await request(database.transaction('meta').objectStore('meta').get(ACTIVE))) !== undefined;
}

export async function ownsMatch(database: IDBDatabase, match: SavedMatch): Promise<boolean> {
  const transaction = database.transaction(['meta', 'matches']);
  const [active, stored] = await Promise.all([
    request(transaction.objectStore('meta').get(ACTIVE)),
    request(transaction.objectStore('matches').get(match.id)),
  ]);
  return active === match.id && isSavedMatch(stored) && stored.owner === match.owner;
}

export async function startMatch(database: IDBDatabase, config: MatchConfig, initialWalls: RoundWallRecord[] = []): Promise<SavedMatch> {
  const transaction = database.transaction(['meta', 'matches'], 'readwrite');
  const done = completed(transaction);
  const match: SavedMatch = {
    id: makeId(),
    format: FORMAT,
    config,
    owner: makeId(),
    revision: 0,
    initialWalls,
  };
  transaction.objectStore('matches').add(match);
  transaction.objectStore('meta').put(match.id, ACTIVE);
  await done;
  return match;
}

const isSeat = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 4;
const isLevels = (value: unknown) => Array.isArray(value) && value.length === 4 &&
  value.every(item => ['beginner', 'intermediate', 'advanced'].includes(item));

function isSavedMatch(value: unknown): value is SavedMatch {
  const match = value as Partial<SavedMatch> | undefined;
  return !!match && match.format === FORMAT && typeof match.id === 'string' &&
    typeof match.owner === 'string' && Number.isSafeInteger(match.revision) && match.revision! >= 0 &&
    (match.branch === undefined || typeof match.branch === 'string') &&
    (match.undoFloor === undefined || (Number.isSafeInteger(match.undoFloor) && match.undoFloor >= 0 && match.undoFloor <= match.revision!)) &&
    Array.isArray(match.initialWalls) &&
    !!match.config && isSeat(match.config.human) && isSeat(match.config.dealer) &&
    Number.isInteger(match.config.seed) && match.config.seed >= 0 && match.config.seed <= 0xffffffff &&
    isLevels(match.config.levels);
}

function isEvent(value: unknown): value is SavedEvent {
  const record = value as Partial<SavedEvent> | undefined;
  if (!record || !Array.isArray(record.walls) || !record.operation) return false;
  const event = record.operation;
  switch (event.type) {
    case 'next': return true;
    case 'levels': return isLevels(event.levels);
    case 'action': return typeof event.decisionId === 'string' && typeof event.actionId === 'string' &&
      (event.assistance === undefined || ['none', 'live', 'hint'].includes(event.assistance));
    case 'engine-step': return !!event.step &&
      (event.step.kind === 'cpu' || event.step.kind === 'transition') && Number.isSafeInteger(event.step.sequence);
    default: return false;
  }
}

export async function readActiveMatch(database: IDBDatabase): Promise<{
  match: SavedMatch;
  events: SavedEvent[];
} | null> {
  const transaction = database.transaction(['meta', 'matches', 'events']);
  const id = await request(transaction.objectStore('meta').get(ACTIVE));
  if (id === undefined) return null;
  if (typeof id !== 'string') throw new UnreadableMatch('Invalid active match');
  const match = await request(transaction.objectStore('matches').get(id));
  if (!isSavedMatch(match)) throw new UnreadableMatch('Unknown record version or invalid match');
  const records: { id: string; seq: number; event: unknown }[] = await request(
    transaction.objectStore('events').getAll(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])),
  );
  if (records.length !== match.revision ||
      records.some((record, index) => record.seq !== index + 1 || !isEvent(record.event))) {
    throw new UnreadableMatch('Invalid event sequence');
  }
  return { match, events: records.map(record => record.event as SavedEvent) };
}

/** Take over only after the caller validated replay. Reject if the log changed during replay. */
export async function claimMatch(database: IDBDatabase, expected: SavedMatch): Promise<SavedMatch> {
  const transaction = database.transaction(['meta', 'matches'], 'readwrite');
  const done = completed(transaction);
  const store = transaction.objectStore('matches');
  const [activeId, saved] = await Promise.all([
    request(transaction.objectStore('meta').get(ACTIVE)),
    request(store.get(expected.id)),
  ]);
  if (activeId !== expected.id || !isSavedMatch(saved) || saved.revision !== expected.revision || saved.branch !== expected.branch) {
    await done;
    throw new SaveConflict('The active match changed during replay');
  }
  const match = { ...saved, owner: makeId() };
  store.put(match);
  await done;
  return match;
}

/** Only the latest tab may append. A whole ordered batch and its revision commit together. */
export async function appendEvents(database: IDBDatabase, expected: SavedMatch, events: readonly SavedEvent[]): Promise<SavedMatch> {
  const batch = [...events];
  const transaction = database.transaction(['meta', 'matches', 'events'], 'readwrite');
  const done = completed(transaction);
  const store = transaction.objectStore('matches');
  const activeRequest = transaction.objectStore('meta').get(ACTIVE);
  const savedRequest = store.get(expected.id);
  const match = await new Promise<SavedMatch>((resolve, reject) => {
    const queueWrites = () => {
      if (activeRequest.readyState !== 'done' || savedRequest.readyState !== 'done') return;
      const saved = savedRequest.result;
      if (activeRequest.result !== expected.id || !isSavedMatch(saved) ||
          saved.owner !== expected.owner || saved.revision !== expected.revision || saved.branch !== expected.branch) {
        reject(new SaveConflict('The active match has a newer owner or revision'));
        return;
      }
      if (!batch.length) { resolve(saved); return; }
      const revision = saved.revision + batch.length;
      if (!Number.isSafeInteger(revision)) { reject(new RangeError('Invalid saved revision')); return; }
      const updated = { ...saved, revision };
      // Queue all writes inside the last request callback. A browser may
      // deactivate a transaction across an awaited continuation.
      try {
        const log = transaction.objectStore('events');
        batch.forEach((event, index) => log.add({ id: updated.id, seq: saved.revision + index + 1, event }));
        store.put(updated);
      } catch (error) {
        // A synchronous DataCloneError after earlier adds would otherwise
        // let those writes commit when the callback returns.
        transaction.abort();
        reject(error);
        return;
      }
      resolve(updated);
    };
    activeRequest.onsuccess = savedRequest.onsuccess = queueWrites;
    activeRequest.onerror = () => reject(activeRequest.error);
    savedRequest.onerror = () => reject(savedRequest.error);
  }).catch(async error => {
    await done.catch(() => {});
    throw error;
  });
  await done;
  return match;
}

export function appendEvent(database: IDBDatabase, expected: SavedMatch, event: SavedEvent): Promise<SavedMatch> {
  return appendEvents(database, expected, [event]);
}

/** Remove the abandoned branch and update the active revision in the same transaction. */
export async function truncateEvents(database: IDBDatabase, expected: SavedMatch, keep: number): Promise<SavedMatch> {
  if (!Number.isSafeInteger(keep) || keep < (expected.undoFloor ?? 0) || keep >= expected.revision) {
    throw new RangeError('Invalid undo revision');
  }
  const transaction = database.transaction(['meta', 'matches', 'events'], 'readwrite');
  const done = completed(transaction);
  const store = transaction.objectStore('matches');
  const [activeId, saved] = await Promise.all([
    request(transaction.objectStore('meta').get(ACTIVE)),
    request(store.get(expected.id)),
  ]);
  if (activeId !== expected.id || !isSavedMatch(saved) || saved.owner !== expected.owner ||
      saved.revision !== expected.revision || saved.branch !== expected.branch) {
    await done;
    throw new SaveConflict('Cannot undo a newer or differently owned branch');
  }
  const match = { ...saved, revision: keep, branch: makeId(), undoFloor: keep };
  transaction.objectStore('events').delete(IDBKeyRange.bound([match.id, keep + 1], [match.id, saved.revision]));
  store.put(match);
  await done;
  return match;
}
