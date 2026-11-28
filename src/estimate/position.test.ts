import { expect, test } from 'vitest';
import { analyzeCoach } from '../coach/analyze';
import { createPracticeView } from '../coach/practice';
import { estimatePosition, selectCandidates } from './position';

test('forced pins preserve both physical actions and their explicit order', () => {
  const view = createPracticeView();
  const position = estimatePosition(view);
  const analysis = analyzeCoach(position);
  const [handFive, drawnFive] = analysis.discards.filter(discard => discard.code === 'p5');
  const first = drawnFive.action.id;
  const second = handFive.action.id;
  expect(selectCandidates(position, analysis, undefined, [first, second]).map(value => value.action.id)).toEqual([first, second]);
  expect(selectCandidates(position, analysis, first, [second, first]).map(value => value.action.id)).toEqual([second, first]);
  expect(selectCandidates(position, analysis, undefined, [first, first])).toEqual([]);
  expect(selectCandidates(position, analysis, undefined, [first, 'old-hand-id'])).toEqual([]);
  expect(selectCandidates({ ...position, window: 'discard' }, analysis, undefined, [first, second])).toEqual([]);
});

test('pinned riichi is not conflated with the same physical tile in damaten', () => {
  const view = createPracticeView();
  const ordinary = view.decision!.actions.find(action => action.tileId === view.hand.at(-1)?.id)!;
  const riichi = { ...ordinary, id: 'riichi-pin', kind: 'riichi' as const };
  view.decision!.actions.push(riichi);
  const position = estimatePosition(view);
  const analysis = analyzeCoach(position);
  const response = [riichi, ordinary];
  expect(selectCandidates(position, analysis, undefined, [riichi.id, ordinary.id]).map(value => value.action)).toEqual(response);
  expect(selectCandidates(position, analysis, riichi.id).map(value => value.action)).toEqual(response);
});
