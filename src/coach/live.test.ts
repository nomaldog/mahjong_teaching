import { expect, test } from 'vitest';
import { analyzeCoach } from './analyze';
import { liveCue } from './live';
import { createPracticeView } from './practice';

test('the live cue separates four-pin safety, five-pin speed, and the actual selection', () => {
  const view = createPracticeView();
  const analysis = analyzeCoach(view);
  const four = analysis.discards.find(candidate => candidate.code === 'p4')!;
  const five = analysis.discards.find(candidate => candidate.code === 'p5')!;
  const selection = { selectedId: four.action.id };
  const cue = liveCue(view, analysis, selection)!;
  expect(cue.rows.find(row => row.kind === 'focus')).toMatchObject({ code: 'p4', shanten: 0, total: 4 });
  expect(cue.rows.find(row => row.kind === 'efficiency')).toMatchObject({ code: 'p5', shanten: 0, total: 8 });
  expect(cue.mark?.riverIds).toEqual(['practice-river-2-5']);
  const pointed = liveCue(view, analysis, { ...selection, previewId: five.action.id })!;
  expect(pointed.rows.find(row => row.kind === 'focus')).toMatchObject({ code: 'p5', total: 8 });
  expect(pointed.mark).toBeNull();
  expect(view.decision!.actions).toContain(four.action);
  expect(selection.selectedId).toBe(four.action.id);
});
