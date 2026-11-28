import { expect, test } from 'vitest';
import type { Action, MatchView } from '../engine/types';
import { createPracticeView } from './practice';
import { tenpaiDistance } from './shapes';

function hand(codes: string[], kinds: Action['kind'][], meldCodes: string[] = []): MatchView {
  const view = createPracticeView();
  view.players[view.human].meldCodes = meldCodes;
  view.hand = codes.map((code, index) => ({ id: `tile-${index}`, code }));
  view.decision = {
    id: 'decision', seat: view.human,
    actions: kinds.map((kind, index) => ({ id: `action-${index}`, kind, label: kind, tileId: view.hand[index].id })),
  };
  return view;
}

test('shows only legal outcomes after a call, and returns to the settled shape on discard', () => {
  const view = hand('m3 z1 m1 m2 p1 p2 p3 s1 s2 z1 z1'.split(' '), ['discard', 'discard'], ['m789-']);
  expect(tenpaiDistance(view)).toEqual({ distance: 0, preview: false });
  expect(tenpaiDistance(view, 'action-0')).toEqual({ distance: 1, preview: true });
  expect(tenpaiDistance(view, 'action-1')).toEqual({ distance: 0, preview: true });
  const restricted = { ...view, decision: { ...view.decision!, actions: [view.decision!.actions[0]] } };
  expect(tenpaiDistance(restricted, 'action-1')).toEqual({ distance: 1, preview: false });
  expect(tenpaiDistance({ ...view, decision: null, hand: view.hand.slice(1) })).toEqual({ distance: 1, preview: false });
});

test('reports a legal tsumo distinctly from zero shanten, and does not show a pre-deal count', () => {
  const view = hand('m1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 z1 z1'.split(' '), ['discard', 'tsumo']);
  expect(tenpaiDistance(view)).toEqual({ distance: -1, preview: false });
  expect(tenpaiDistance(view, 'action-0')).toEqual({ distance: 0, preview: true });
  expect(tenpaiDistance({ ...view, hand: [], decision: null })).toBeNull();
});
