import { expect, it } from 'vitest';
import { chooseExposure, exposureKey, loadExposure, storeExposure } from './exposure';
import { createPracticeView } from './practice';

it('isolates distinct public positions even when undo reuses the same decision ID', () => {
  const first = createPracticeView();
  const second = { ...first, hand: first.hand.map((tile, index) => index === 0 ? { ...tile, code: 'm1' } : tile) };
  expect(first.decision?.id).toBe(second.decision?.id);
  expect(exposureKey(second)).not.toBe(exposureKey(first));
});

it('preserves visible assistance through a rebuild of the same decision but not a different match', () => {
  let value: string | null = null;
  const storage = { getItem: () => value, setItem: (_: string, next: string) => { value = next; } };
  const key = exposureKey(createPracticeView())!;
  storeExposure('match', key, 'hint', storage);
  expect(loadExposure('match', exposureKey(createPracticeView())!, storage)).toBe('hint');
  expect(loadExposure('another-match', key, storage)).toBeUndefined();
  storeExposure('match', key, 'live', storage);
  storeExposure('match', key, 'hint', storage);
  expect(loadExposure('match', key, storage)).toBe('live');
  expect(chooseExposure(undefined, 'hint', 'live')).toBe('live');
  value = '{broken';
  expect(loadExposure('match', key, storage)).toBeUndefined();
});
