import type { Assistance } from '../engine/types';
import type { ReviewItem } from '../estimate/types';

const STORAGE_KEY = 'mahjong:rehearsals:v1';
const MAX_POSITIONS = 64;
const isAssistance = (value: unknown): value is Assistance => value === 'none' || value === 'hint' || value === 'live';

export interface RehearsalAttempt {
  actionId: string;
  assistance: Assistance;
  count: number;
}

type Entry = RehearsalAttempt & { key: string };
type StorageAdapter = Pick<Storage, 'getItem' | 'setItem'>;

function rehearsalKey(matchId: string, reference: ReviewItem) {
  const { decision, hand, roundWind, round, honba, remaining } = reference.position;
  return JSON.stringify([matchId, decision?.id, reference.actionId, roundWind, round, honba, remaining,
    hand.map(tile => [tile.id, tile.code])]);
}

function read(storage: StorageAdapter): Entry[] {
  const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]');
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is Entry => typeof entry?.key === 'string' &&
    typeof entry.actionId === 'string' && isAssistance(entry.assistance) &&
    Number.isSafeInteger(entry.count) && entry.count > 0).slice(0, MAX_POSITIONS);
}

function accepts(reference: ReviewItem, actionId: string, assistance: unknown): assistance is Assistance {
  return isAssistance(assistance) && reference.position.decision?.actions.some(action =>
    action.kind === 'discard' && action.id === actionId) === true;
}

/** Stores attempts separately from the match event log. Not shared or used to score the live match. */
export function saveRehearsal(matchId: string, reference: ReviewItem, attempt: ReviewItem, storage?: StorageAdapter) {
  if (reference.position.decision?.id !== attempt.position.decision?.id ||
    !accepts(reference, attempt.actionId, attempt.assistance)) return;
  try {
    const store = storage ?? localStorage;
    const key = rehearsalKey(matchId, reference);
    const entries = read(store);
    const count = Math.min(Number.MAX_SAFE_INTEGER, (entries.find(entry => entry.key === key)?.count ?? 0) + 1);
    const next: Entry = { key, actionId: attempt.actionId, assistance: attempt.assistance!, count };
    store.setItem(STORAGE_KEY, JSON.stringify([next, ...entries.filter(entry => entry.key !== key)].slice(0, MAX_POSITIONS)));
  } catch { /* The exercise remains usable when storage is unavailable. */ }
}

export function lastRehearsal(matchId: string, reference: ReviewItem, storage?: StorageAdapter): RehearsalAttempt | undefined {
  try {
    const key = rehearsalKey(matchId, reference);
    const entry = read(storage ?? localStorage).find(candidate => candidate.key === key);
    if (entry && accepts(reference, entry.actionId, entry.assistance)) {
      return { actionId: entry.actionId, assistance: entry.assistance, count: entry.count };
    }
  } catch { /* Missing, disabled or corrupted local history. */ }
}
