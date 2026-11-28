import type { MatchView } from '../engine/types';

export type SeenAssistance = 'live' | 'hint';
type StorageAdapter = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'mahjong:recent-hint-exposure:v1';
const LIMIT = 32;

export function exposureKey(view: MatchView) {
  if (!view.decision) return undefined;
  // A rewind can reuse the next decision ID after a different discard. Include
  // the visible position so a different branch cannot inherit old hints.
  return JSON.stringify([view.decision.id, view.human, view.roundWind, view.round, view.honba, view.player,
    view.remaining, view.decision.window, view.decision.offered?.code, view.hand.map(tile => [tile.code, !!tile.drawn]),
    view.players.map(player => [player.riichi, player.river.map(tile => [tile.code, !!tile.called]), player.meldCodes]),
    view.dora.map(tile => tile.code)]);
}

export function chooseExposure(...values: (SeenAssistance | undefined)[]): SeenAssistance | undefined {
  return values.includes('live') ? 'live' : values.includes('hint') ? 'hint' : undefined;
}

function readRecords(id: string, storage: StorageAdapter): [string, SeenAssistance][] {
  const value = JSON.parse(storage.getItem(KEY) ?? 'null');
  if (value?.id !== id || !Array.isArray(value.records)) return [];
  return value.records.filter((entry: unknown): entry is [string, SeenAssistance] => Array.isArray(entry) &&
    typeof entry[0] === 'string' && (entry[1] === 'hint' || entry[1] === 'live')).slice(0, LIMIT);
}

export function loadExposure(id: string, position: string, storage?: StorageAdapter): SeenAssistance | undefined {
  try {
    return readRecords(id, storage ?? localStorage).find(([key]) => key === position)?.[1];
  } catch { /* Optional local coaching provenance. */ }
}

export function storeExposure(id: string, position: string, next: SeenAssistance, storage?: StorageAdapter) {
  try {
    const store = storage ?? localStorage;
    const records = readRecords(id, store);
    const current = records.find(([key]) => key === position)?.[1];
    const combined = chooseExposure(current, next);
    if (current !== combined) store.setItem(KEY, JSON.stringify({ id,
      records: [[position, combined], ...records.filter(([key]) => key !== position)].slice(0, LIMIT) }));
  } catch { /* Game input must continue without storage. */ }
}
