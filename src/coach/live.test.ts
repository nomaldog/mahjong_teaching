import { expect, test } from 'vitest';
import { expectedDiscards } from '../../docs/decision-example.json';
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
  expect(cue.waitSource).toEqual({ label: four.action.label, shanten: 0 });
  expect(cue.waits).toEqual(four.shape.waits);
  const pointed = liveCue(view, analysis, { ...selection, previewId: five.action.id })!;
  expect(pointed.rows.find(row => row.kind === 'focus')).toMatchObject({ code: 'p5', total: 8 });
  expect(pointed.mark).toBeNull();
  expect(pointed.waitSource).toEqual({ label: five.action.label, shanten: 0 });
  expect(view.decision!.actions).toContain(four.action);
  expect(selection.selectedId).toBe(four.action.id);
});

test('the wait explanation follows the shown call rather than borrowing the pass row label', () => {
  const view = createPracticeView();
  view.decision!.offered = { id: 'offer', code: 'p4' };
  const pass = { action: { id: 'pass', kind: 'pass' as const, label: '見送る' },
    shape: { form: 'normal' as const, shanten: 1, waits: [{ code: 's1', remaining: 3 }], total: 3 }, yaku: [], notes: [] };
  const chi = { action: { id: 'chi', kind: 'chi' as const, label: 'チー' },
    shape: { form: 'normal' as const, shanten: 0, waits: [{ code: 'p1', remaining: 2 }], total: 2 }, yaku: [], notes: [] };
  const analysis = { discards: [], calls: [pass, chi], visibility: {} };
  expect(liveCue(view, analysis)).toMatchObject({ waitSource: { label: 'チー後', shanten: 0 }, waits: chi.shape.waits });
  expect(liveCue(view, analysis, { selectedId: 'pass' })).toMatchObject({ waitSource: { label: '見送り', shanten: 1 }, waits: pass.shape.waits });
});

test('an unselected or already fastest discard still compares a distinct legal option', () => {
  const view = createPracticeView();
  const analysis = analyzeCoach(view);
  const five = analysis.discards.find(candidate => candidate.code === 'p5')!;
  const four = analysis.discards.find(candidate => candidate.code === 'p4')!;
  const first = { ...five, risks: [], drawn: false };
  const duplicate = { ...first, drawn: true, action: { ...first.action, id: 'another-five' } };
  const next = { ...four, risks: [], shape: { ...four.shape, shanten: 1 } };
  const discards = [first, duplicate, next];
  for (const selectedId of [undefined, first.action.id, duplicate.action.id]) {
    const result = liveCue(view, { ...analysis, discards }, { selectedId })!;
    expect(result.rows.map(({ kind, code, shanten }) => ({ kind, code, shanten }))).toEqual([
      { kind: 'focus', code: 'p5', shanten: 0 },
      { kind: 'alternative', code: 'p4', shanten: 1 },
    ]);
  }
  const forced = liveCue(view, { ...analysis, discards: [first] })!;
  expect(forced.rows).toHaveLength(1);
  expect(forced.message).toContain('だけ');
});

test('attaches recorded metrics to every physical discard, including both five-pin copies', () => {
  const view = createPracticeView();
  const analysis = analyzeCoach(view);
  const cue = liveCue(view, analysis)!;
  expect(Object.keys(cue.tiles)).toHaveLength(14);
  for (const { id, code } of view.hand) {
    const expected = expectedDiscards[code as keyof typeof expectedDiscards];
    expect(cue.tiles[id], `${id} ${code}`).toEqual({
      shanten: expected.sh,
      total: Object.values(expected.waits).reduce((sum, count) => sum + count, 0),
    });
  }

  const four = view.decision!.actions.find(action => action.tileId === view.hand.find(tile => tile.code === 'p4')!.id)!;
  expect(liveCue(view, analysis, { previewId: four.id })!.tiles).toEqual(cue.tiles);
});

test('uses only the legal physical tiles in the active action mode', () => {
  const view = createPracticeView();
  const four = view.hand.find(tile => tile.code === 'p4')!;
  const drawn = view.hand.at(-1)!;
  view.decision!.actions = [
    { kind: 'discard', id: 'drawn-only', tileId: drawn.id, label: 'ツモ切り' },
    { kind: 'riichi', id: 'riichi-four', tileId: four.id, label: '四筒で立直' },
  ];
  const analysis = analyzeCoach(view);
  expect(liveCue(view, analysis)!.tiles).toEqual({ [drawn.id]: { shanten: 0, total: 8 } });
  expect(liveCue(view, analysis, { riichiMode: true })!.tiles).toEqual({ [four.id]: { shanten: 0, total: 4 } });

  view.hand = view.hand.slice(0, -1);
  view.decision!.offered = { code: 'z1', id: 'offered' };
  view.decision!.actions = [{ kind: 'pass', id: 'pass', label: '見送る' }];
  expect(liveCue(view, analyzeCoach(view))).toMatchObject({ context: 'call', tiles: {} });
});
