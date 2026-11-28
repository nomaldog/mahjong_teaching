import { createMatch } from './engine/game';
import type { RoundWallRecord } from './engine/game';
import type { ActionKind, MatchConfig, MatchView } from './engine/types';
import { recordReview } from './estimate/position';
import type { ReviewItem } from './estimate/types';
import { UnreadableMatch } from './storage/matches';
import type { SavedEvent } from './storage/matches';

export function remember(items: ReviewItem[], item: ReviewItem | null) {
  if (item) {
    items.unshift(item);
    if (items.length > 32) items.pop();
  }
}

function verifyWalls(actual: RoundWallRecord[], expected: RoundWallRecord[]) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new UnreadableMatch('Wall replay mismatch');
}

export function actionKind(view: MatchView, operation: SavedEvent['operation']): ActionKind | undefined {
  if (operation.type !== 'action' || view.decision?.id !== operation.decisionId) return undefined;
  return view.decision.actions.find(action => action.id === operation.actionId)?.kind;
}

/** CPU and bookkeeping steps do not close the one-discard undo slot. */
export function nextUndoIndex(previous: number | null, index: number, operation: SavedEvent['operation'],
  kind?: ActionKind): number | null {
  if (operation.type === 'engine-step') return previous;
  return operation.type === 'action' && kind === 'discard' ? index : null;
}

export async function replayMatch(config: MatchConfig, initialWalls: RoundWallRecord[], events: SavedEvent[], undoFloor = 0) {
  const engine = createMatch(config);
  const review: ReviewItem[] = [];
  let levels = config.levels;
  verifyWalls(engine.wallsSince(0), initialWalls);
  let wallCount = initialWalls.length;
  let undoIndex: number | null = null;
  for (let i = 0; i < events.length; i++) {
    const { operation, walls } = events[i];
    const before = operation.type === 'action' ? engine.view() : undefined;
    if (operation.type === 'action' && before) remember(review, recordReview(before, operation.actionId, operation.assistance));
    if (i >= undoFloor) undoIndex = nextUndoIndex(undoIndex, i, operation, before ? actionKind(before, operation) : undefined);
    const ok = operation.type === 'engine-step' ? engine.step(operation.step) : engine.apply(operation);
    if (!ok) throw new UnreadableMatch('Invalid replay action');
    if (operation.type === 'levels') levels = operation.levels;
    verifyWalls(engine.wallsSince(wallCount), walls);
    wallCount += walls.length;
    if (i % 64 === 63) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return { engine, levels, wallCount, review, undoIndex };
}
