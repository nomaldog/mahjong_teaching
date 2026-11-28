import type { MatchView } from '../engine/types';
import type { ReviewItem } from '../estimate/types';

/** A public snapshot for a one-discard exercise, not a branch of the saved match. */
export function createRehearsalView(item: ReviewItem): MatchView | null {
  const {
    hand, decision, dora, events, honba, human, player, players,
    remaining, ronRestricted, round, roundWind, sticks,
  } = item.position;
  if (!decision) return null;
  const codesById = new Map(hand.map(tile => [tile.id, tile.code]));
  const actions = decision.actions.filter(action => action.kind === 'discard' &&
    action.tileId != null && codesById.has(action.tileId));
  if (!actions.some(action => action.id === item.actionId) ||
    new Set(actions.map(action => codesById.get(action.tileId!))).size < 2) return null;

  return {
    phase: 'playing', hand, decision: { ...decision, actions }, dora,
    publicEvents: events, honba, human, player, players, remaining, ronRestricted,
    round, roundWind, sticks, result: null, final: null,
  };
}
