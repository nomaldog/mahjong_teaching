import { expect, test } from 'vitest';

import { createPracticeView } from './practice';
import { recordReview } from '../estimate/position';
import { lessonEmphasis, retryChoice, reviewItemsForRound, selectBeginnerLesson } from './lesson';

function recorded(code: string, assistance?: 'live' | 'hint' | 'none') {
  const view = createPracticeView();
  const tile = view.hand.find(candidate => candidate.code === code)!;
  const action = view.decision!.actions.find(candidate => candidate.tileId === tile.id)!;
  return recordReview(view, action.id, assistance)!;
}

test('carries aid provenance without turning it into a skill score', () => {
  const result = selectBeginnerLesson([recorded('p4', 'hint')]);
  expect(result).toMatchObject({
    assistance: 'hint',
    assistanceLabel: 'ヒントを確認して選択',
    verdict: 'tradeoff',
  });
});

test('describes a material shape improvement when no riichi threat remains', () => {
  const item = recorded('p4');
  item.position.players = item.position.players.map(player => ({ ...player, riichi: false }));
  const result = selectBeginnerLesson([item]);
  expect(result).toMatchObject({
    chosen: { code: 'p4' },
    alternative: { code: 'p5' },
    verdict: 'improve',
  });
  expect(result?.explanation).toContain('最大4枚増えます');
  expect(lessonEmphasis(result!)).toBe('medium');
});

test('does not imply a wider wait is an improvement when it costs a dora', () => {
  const item = recorded('p4');
  item.position.players = item.position.players.map(player => ({ ...player, riichi: false }));
  item.position.dora = [{ id: 'added-indicator', code: 'p4' }];
  const result = selectBeginnerLesson([item]);
  expect(result).toMatchObject({ alternative: { code: 'p5' }, verdict: 'tradeoff' });
  expect(result?.explanation).toContain('残るドラは今回が2枚、対案が1枚');
});

test('compares the original and retry choices without judging either as correct', () => {
  expect(retryChoice(recorded('p5'), recorded('p4'))).toEqual({
    previous: 'p5', current: 'p4', changed: true,
  });
  expect(retryChoice(recorded('p4'), recorded('p4'))).toEqual({
    previous: 'p4', current: 'p4', changed: false,
  });
});

test('a round result keeps the exact honba and excludes earlier decisions even if more instructive', () => {
  const old = recorded('p4');
  const current = { ...old, position: { ...old.position, honba: 1 } };
  const previousRound = { ...old, position: { ...old.position, round: 2 } };
  expect(reviewItemsForRound([current, old, previousRound], current.position)).toEqual([current]);
});
