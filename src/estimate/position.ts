import { coachObservation } from '../coach/analyze';
import type { CoachAnalysis, CoachDiscard } from '../coach/types';
import type { Action, Assistance, MatchView } from '../engine/types';
import type { Candidate, EstimatePosition, ReviewItem } from './types';

export function estimatePosition(view: MatchView): EstimatePosition {
  const observation = coachObservation(view);
  return {
    ...observation,
    player: view.player,
    sticks: view.sticks,
    window: view.decision?.window ?? (view.decision?.offered ? 'discard' : 'draw'),
    events: view.publicEvents?.map(event => event.type === 'draw' && event.seat !== view.human
      ? { type: 'draw', seat: event.seat, replacement: event.replacement }
      : { ...event }),
  };
}

export type PinnedPair = readonly [string, string];

export function selectCandidates(position: EstimatePosition, analysis: CoachAnalysis, selectedId?: string,
  forcedActionIds?: PinnedPair): Candidate[] {
  const actions = position.decision?.actions ?? [];
  const tileFor = (action: Action) => position.hand.find(tile => tile.id === action.tileId);
  if (forcedActionIds) {
    // The qualitative panel pins decisions by physical action ID, preserving
    // even intentionally equivalent copies and the explicit A/B order.
    if (forcedActionIds[0] === forcedActionIds[1] ||
      (position.window !== 'draw' && position.window !== 'after-call')) return [];
    const a = actions.find(action => action.id === forcedActionIds[0]);
    const b = actions.find(action => action.id === forcedActionIds[1]);
    const legal = (action?: Action): action is Action => !!action &&
      (action.kind === 'discard' || action.kind === 'riichi') && !!tileFor(action);
    return legal(a) && legal(b) ? [{ action: a }, { action: b }] : [];
  }
  const selected = actions.find(action => action.id === selectedId);
  const choices: Candidate[] = [];
  const seen = new Set<string>();
  const add = (action?: Action) => {
    if (!action || choices.length === 4) return;
    const tile = tileFor(action);
    const signature = [action.kind, tile?.code, tile?.drawn, action.meld].join(':');
    if (seen.has(signature)) return;
    seen.add(signature);
    const afterDiscard = analysis.calls.find(candidate => candidate.action.id === action.id)?.afterDiscard;
    choices.push({ action, afterDiscard });
  };
  if (selected?.kind === 'riichi') {
    add(selected);
    add(actions.find(action => action.kind === 'discard' && action.tileId === selected.tileId));
    return choices;
  }
  if (position.window === 'discard' || position.window === 'kan' || selected?.kind === 'kan') {
    add(selected);
    add(actions.find(action => action.kind === 'pass'));
    for (const candidate of analysis.calls) add(candidate.action);
    return choices;
  }
  const discards = analysis.discards.filter(candidate => candidate.action.kind === 'discard');
  const efficiency = (a: CoachDiscard, b: CoachDiscard) =>
    a.shape.shanten - b.shape.shanten || b.shape.total - a.shape.total;
  const present = (d: CoachDiscard) => d.risks.filter(risk => risk.riichi && risk.kind === 'genbutsu').length;
  const ordered = [...discards].sort(efficiency);
  add(selected?.kind === 'discard' ? selected : undefined);
  add(ordered[0]?.action);
  add([...ordered].sort((a, b) => present(b) - present(a) || efficiency(a, b))
    .find(candidate => present(candidate) > 0)?.action);
  if (choices.length < 2) {
    const first = choices[0] && tileFor(choices[0].action);
    add(ordered.find(candidate => candidate.code !== first?.code)?.action ?? ordered[1]?.action);
  }
  if (choices.length < 2) {
    // A forced discard can still be compared to a distinct legal action such as kan.
    for (const candidate of analysis.calls) add(candidate.action);
  }
  return choices;
}

export function recordReview(view: MatchView, actionId: string, assistance?: Assistance): ReviewItem | null {
  const action = view.decision?.actions.find(candidate => candidate.id === actionId);
  if (!action || view.decision!.actions.length < 2 || action.kind === 'abort' ||
    action.kind === 'ron' || action.kind === 'tsumo') return null;
  return { position: estimatePosition(view), actionId, label: action.label,
    ...(assistance ? { assistance } : {}) };
}
