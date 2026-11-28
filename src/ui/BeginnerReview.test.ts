import { expect, test } from 'vitest';
import { createPracticeView } from '../coach/practice';
import { recordReview } from '../estimate/position';
import { describeBeginnerReview } from './BeginnerReview';

test('the wider wait is an example, not a mistake if it gives up a genbutsu discard', () => {
  const practice = createPracticeView();
  const four = practice.hand.find(tile => tile.code === 'p4')!;
  const action = practice.decision!.actions.find(candidate => candidate.tileId === four.id)!;
  const result = describeBeginnerReview([recordReview(practice, action.id)!]);
  expect(result).toMatchObject({
    chosen: { code: 'p4', shape: { shanten: 0, total: 4 } },
    alternative: { code: 'p5', shape: { shanten: 0, total: 8 } },
    safeWind: '北',
    next: expect.stringContaining('現物'),
  });
});

test('does not invent a faster alternate for the fastest recorded discard', () => {
  const practice = createPracticeView();
  const five = practice.hand.find(tile => tile.code === 'p5')!;
  const action = practice.decision!.actions.find(candidate => candidate.tileId === five.id)!;
  expect(describeBeginnerReview([recordReview(practice, action.id)!])?.alternative).toBeUndefined();
  expect(describeBeginnerReview([])).toBeNull();
});
