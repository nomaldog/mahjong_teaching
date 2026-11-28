import { expect, test } from 'vitest';
import { createPracticeView } from '../coach/practice';
import { recordReview } from '../estimate/position';
import { describeBeginnerReview } from './BeginnerReview';

test('a defensive discard is explained as a tradeoff rather than a shape mistake', () => {
  const practice = createPracticeView();
  const four = practice.hand.find(tile => tile.code === 'p4')!;
  const action = practice.decision!.actions.find(candidate => candidate.tileId === four.id)!;
  const result = describeBeginnerReview([recordReview(practice, action.id)!]);
  expect(result).toMatchObject({
    chosen: { code: 'p4', shape: { shanten: 0, total: 4 } },
    alternative: { code: 'p5', shape: { shanten: 0, total: 8 } },
    verdict: 'tradeoff',
    safeWind: '北',
    next: expect.stringContaining('現物'),
  });
  expect(result?.explanation).toContain('良し悪しは待ち枚数だけでは決まりません');
});

test('an attacking discard still shows the concrete safer alternative', () => {
  const practice = createPracticeView();
  const five = practice.hand.find(tile => tile.code === 'p5')!;
  const action = practice.decision!.actions.find(candidate => candidate.tileId === five.id)!;
  const result = describeBeginnerReview([recordReview(practice, action.id)!]);
  expect(result).toMatchObject({
    chosen: { code: 'p5', shape: { shanten: 0, total: 8 } },
    alternative: { code: 'p4', shape: { shanten: 0, total: 4 } },
    alternativeLabel: '北家への現物の例',
    verdict: 'tradeoff',
    safeWind: '北',
  });
  expect(result?.explanation).toContain('現物と確認できません');
  expect(describeBeginnerReview([])).toBeNull();
});

test('selects an instructive earlier tradeoff instead of the latest routine item', () => {
  const practice = createPracticeView();
  const four = practice.hand.find(tile => tile.code === 'p4')!;
  const five = practice.hand.find(tile => tile.code === 'p5')!;
  const fourAction = practice.decision!.actions.find(candidate => candidate.tileId === four.id)!;
  const fiveAction = practice.decision!.actions.find(candidate => candidate.tileId === five.id)!;
  const routine = recordReview({
    ...practice,
    players: practice.players.map(player => ({ ...player, riichi: false })),
  }, fiveAction.id)!;
  const instructive = recordReview(practice, fourAction.id)!;

  expect(describeBeginnerReview([routine, instructive])?.item.actionId).toBe(fourAction.id);
});

test('does not review physically duplicated copies as distinct choices', () => {
  const practice = createPracticeView();
  const five = practice.hand.find(tile => tile.code === 'p5')!;
  const action = practice.decision!.actions.find(candidate => candidate.tileId === five.id)!;
  const item = recordReview(practice, action.id)!;
  const sameCode = item.position.decision!.actions.filter(candidate => {
    const tile = item.position.hand.find(piece => piece.id === candidate.tileId);
    return candidate.kind === 'discard' && tile?.code === 'p5';
  });
  const forced = {
    ...item,
    actionId: sameCode[0].id,
    position: {
      ...item.position,
      decision: { ...item.position.decision!, actions: sameCode },
    },
  };
  expect(describeBeginnerReview([forced])).toBeNull();
});
