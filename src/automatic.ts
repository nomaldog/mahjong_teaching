import type { RecordedMatchEngine } from './engine/game';
import type { MatchView } from './engine/types';
import type { SavedEvent } from './storage/matches';

const MAX_AUTOMATIC_STEPS = 24;
const FRAME_BUDGET_MS = 20;

/** Do not collapse the observable cadence of a discard, a call or a revealed indicator. */
export function visibleMove(before: MatchView, after: MatchView) {
  return before.dora.length !== after.dora.length || before.dora.some((tile, i) => tile.code !== after.dora[i]?.code) || before.players.some((player, index) => {
    const next = after.players[index];
    const last = player.river.at(-1);
    const nextLast = next?.river.at(-1);
    const melds = player.meldCodes ?? [];
    const nextMelds = next?.meldCodes ?? [];
    return !next || player.river.length !== next.river.length || last?.called !== nextLast?.called ||
      player.melds.length !== next.melds.length || melds.length !== nextMelds.length || melds.some((meld, i) => meld !== nextMelds[i]);
  });
}

/**
 * Collect consecutive bookkeeping operations up to a visible move or human
 * input. Keep every individual step, in order, for replay and one-discard undo.
 */
export function advanceAutomatic(engine: RecordedMatchEngine, before: MatchView, initialWallCount: number) {
  const events: SavedEvent[] = [];
  let view = before;
  let wallCount = initialWallCount;
  const until = performance.now() + FRAME_BUDGET_MS;
  while (view.phase === 'playing' && !view.decision && events.length < MAX_AUTOMATIC_STEPS) {
    if (!engine.step()) throw new Error('No CPU action or transition');
    const step = engine.lastStep();
    if (!step) throw new Error('Unrecorded CPU action or transition');
    const walls = engine.wallsSince(wallCount);
    wallCount += walls.length;
    events.push({ operation: { type: 'engine-step', step }, walls });
    const next = engine.view();
    const shown = visibleMove(view, next) || view.players.some((player, index) =>
      player.concealedCount !== next.players[index]?.concealedCount);
    view = next;
    if (shown || performance.now() >= until) break;
  }
  return { events, view, wallCount };
}
