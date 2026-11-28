import { describe, expect, it } from 'vitest';
import { recordReview } from '../estimate/position';
import { createPracticeView } from './practice';
import { lastRehearsal, saveRehearsal } from './rehearsal-log';
import { createRehearsalView } from './rehearsal';

function fixture() {
  const view = createPracticeView();
  const action = (code: string) => view.decision!.actions.find(candidate =>
    view.hand.find(tile => tile.code === code && tile.id === candidate.tileId))!;
  const reference = recordReview(view, action('p4').id, 'live')!;
  const attempt = recordReview(view, action('p5').id, 'none')!;
  return { view, reference, attempt };
}

describe('one-discard rehearsal', () => {
  it('reuses only the before-action public snapshot and filters out other actions', () => {
    const { view, reference } = fixture();
    reference.position.decision = { ...reference.position.decision!, actions: [
      ...reference.position.decision!.actions, { id: 'extra-action', kind: 'pass', label: '見送る' },
    ] };
    const rehearsal = createRehearsalView(reference)!;
    expect(rehearsal.hand).toEqual(view.hand);
    expect(rehearsal.players).toEqual(view.players);
    expect(rehearsal.publicEvents).toEqual(view.publicEvents);
    expect(rehearsal.decision?.actions).toEqual(view.decision?.actions);
    expect(rehearsal.result).toBeNull();
    expect(rehearsal.final).toBeNull();
    expect(rehearsal).not.toHaveProperty('seed');
    expect(createRehearsalView({ ...reference, actionId: 'extra-action' })).toBeNull();
  });

  it('does not offer an exercise with only one distinct legal tile', () => {
    const { reference } = fixture();
    reference.position.decision = { ...reference.position.decision!, actions: [
      reference.position.decision!.actions.find(action => action.id === reference.actionId)!,
    ] };
    expect(createRehearsalView(reference)).toBeNull();
  });

  it('keeps attempt history distinct by match and from the first answer', () => {
    const { reference, attempt } = fixture();
    let state = '';
    const storage = { getItem: () => state || null, setItem: (_: string, value: string) => { state = value; } };
    expect(lastRehearsal('match', reference, storage)).toBeUndefined();
    saveRehearsal('match', reference, attempt, storage);
    saveRehearsal('match', reference, { ...attempt, actionId: 'fake' }, storage);
    expect(lastRehearsal('match', reference, storage)).toEqual({ actionId: attempt.actionId, assistance: 'none', count: 1 });
    expect(lastRehearsal('another-match', reference, storage)).toBeUndefined();
    saveRehearsal('match', reference, { ...attempt, assistance: 'hint' }, storage);
    expect(lastRehearsal('match', reference, storage)).toMatchObject({ assistance: 'hint', count: 2 });
    expect(reference.assistance).toBe('live');
    state = '{invalid';
    expect(lastRehearsal('match', reference, storage)).toBeUndefined();
  });
});
