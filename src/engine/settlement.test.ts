import { expect, it } from 'vitest';
import { createMatch } from './game';
import type { MatchView } from './types';

function play(seed: number, inspect: (view: MatchView) => boolean) {
  const engine = createMatch({ seed, dealer: 2, human: 0, levels: ['beginner', 'beginner', 'beginner', 'beginner'] });
  for (let i = 0; i < 20_000; i++) {
    const view = engine.view();
    if (view.phase !== 'playing' && inspect(view)) return view;
    if (view.phase === 'match-end') return null;
    if (view.phase === 'round-end') {
      expect(engine.apply({ type: 'next' })).toBe(true);
    } else if (view.decision) {
      const action = engine.referenceAction() ?? view.decision.actions[0];
      expect(engine.apply({ type: 'action', decisionId: view.decision.id, actionId: action.id })).toBe(true);
    } else {
      expect(engine.step()).toBe(true);
    }
  }
  throw new Error('no match result');
}

it('distinguishes the hand value, honba and the paid riichi stick on a real ron', () => {
  const view = play(0, view => view.result?.settlement.wins.some(win => win.winner === 0 && win.honbaPoints > 0) === true);
  const data = view!.result!.settlement;
  expect(view?.result?.title).toBe('あなたのロン');
  expect(data.before).toEqual([24_000, 25_000, 28_900, 21_100]);
  expect(data.after).toEqual([33_300, 16_700, 28_900, 21_100]);
  expect(data.riichiPaid).toEqual([1_000, 0, 0, 0]);
  expect(data.wins[0]).toMatchObject({
    winner: 0, from: 1, fu: 40, han: 5, limit: '満貫', handPoints: 8_000,
    honbaPoints: 300, depositPoints: 1_000, delta: [9_300, -8_300, 0, 0],
  });
  const win = data.wins[0];
  expect(win.yaku).toContainEqual({ name: '立直', han: 1 });
  expect(win.yaku.reduce((sum, yaku) => sum + ('han' in yaku ? yaku.han : 0), 0)).toBe(5);
  expect(win.hand.filter(tile => tile.drawn)).toEqual([win.hand.at(-1)]);
});

it('maps a dealer tsumo from wind order to permanent seat scores', () => {
  const data = play(3, view => view.result?.settlement.wins.some(win => win.from === null) === true)!.result!.settlement;
  expect(data.seatsByWind).toEqual([3, 0, 1, 2]);
  expect(data.wins[0]).toMatchObject({ winner: 3, from: null, handPoints: 12_000, depositPoints: 1_000,
    delta: [-4_000, -4_000, -4_000, 13_000] });
  expect(data.after).toEqual([20_000, 13_300, 24_900, 41_800]);
});

it('preserves each winner and awards table deposits only as applied by the core in double ron', () => {
  const data = play(10, view => (view.result?.settlement.wins.length ?? 0) > 1)!.result!.settlement;
  expect(data.wins).toMatchObject([
    { winner: 3, from: 2, handPoints: 7_700, honbaPoints: 300, depositPoints: 2_000, delta: [0, 0, -8_000, 10_000] },
    { winner: 1, from: 2, handPoints: 5_200, honbaPoints: 0, depositPoints: 0, delta: [0, 5_200, -5_200, 0] },
  ]);
  expect(data.delta).toEqual([0, 5_200, -13_200, 10_000]);
  expect(data.after).toEqual(data.before.map((before, seat) => before + data.delta[seat]));
});

it('labels the actual tenpai seats and noten transfer on an exhaustive draw', () => {
  const data = play(0, view => view.result?.settlement.tenpai?.length === 2)!.result!.settlement;
  expect(data.wins).toEqual([]);
  expect(data.tenpai).toEqual([1, 3]);
  expect(data.delta).toEqual([-1_500, 1_500, -1_500, 1_500]);
});

it('publishes residual riichi deposits once after the final exhaustive draw', () => {
  const engine = createMatch({
    seed: 2_239_282_022,
    dealer: 3,
    human: 2,
    levels: ['advanced', 'advanced', 'advanced', 'advanced'],
  });
  let lastRound: MatchView | null = null;
  let final: MatchView | null = null;

  for (let i = 0; i < 20_000; i++) {
    const view = engine.view();
    if (view.phase === 'match-end') {
      final = view;
      break;
    }
    if (view.phase === 'round-end') {
      lastRound = view;
      expect(engine.apply({ type: 'next' })).toBe(true);
    } else if (view.decision) {
      const actions = view.decision.actions;
      const action = actions.find(candidate => candidate.kind === 'ron' || candidate.kind === 'tsumo')
        ?? actions.find(candidate => candidate.kind === 'kan')
        ?? actions.find(candidate => candidate.kind === 'pon')
        ?? actions.find(candidate => candidate.kind === 'chi')
        ?? engine.referenceAction()
        ?? actions[0];
      expect(engine.apply({ type: 'action', decisionId: view.decision.id, actionId: action.id })).toBe(true);
    } else {
      expect(engine.step()).toBe(true);
    }
  }

  expect(lastRound?.result?.title).toBe('荒牌平局');
  expect(lastRound?.sticks).toBe(2);
  const before = lastRound!.players.map(player => player.score);
  expect(before.reduce((sum, score) => sum + score, 0) + lastRound!.sticks * 1_000).toBe(100_000);

  expect(final?.phase).toBe('match-end');
  expect(final?.sticks).toBe(0);
  const after = final!.players.map(player => player.score);
  expect(after.reduce((sum, score) => sum + score, 0)).toBe(100_000);
  const first = final!.final!.order[0];
  expect(after[first]).toBe(before[first] + lastRound!.sticks * 1_000);
  expect(after.filter((_, seat) => seat !== first)).toEqual(before.filter((_, seat) => seat !== first));
  expect(final!.final!.scores).toEqual(after);
}, 15_000);
