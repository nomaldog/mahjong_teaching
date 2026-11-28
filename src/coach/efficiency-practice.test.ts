import { describe, expect, it } from 'vitest';
import {
  EFFICIENCY_DRILLS,
  createEfficiencyView,
  evaluateEfficiency,
  type EfficiencyFeedback,
} from './efficiency-practice';

function actionFor(view: ReturnType<typeof createEfficiencyView>, code: string, occurrence = 0) {
  const tile = view.hand.filter(candidate => candidate.code === code)[occurrence];
  if (!tile) throw new Error(`Missing ${code} #${occurrence}`);
  const action = view.decision?.actions.find(candidate => candidate.tileId === tile.id);
  if (!action) throw new Error(`Missing action for ${tile.id}`);
  return action.id;
}

function evaluate(index: number, code: string, occurrence = 0): EfficiencyFeedback {
  const view = createEfficiencyView(index);
  const result = evaluateEfficiency(view, actionFor(view, code, occurrence));
  if (!result) throw new Error(`Could not evaluate drill ${index}, ${code}`);
  return result;
}

const waits = (feedback: EfficiencyFeedback) => Object.fromEntries(
  feedback.selected.waits.map(wait => [wait.code, wait.remaining]),
);

describe('easy tile-efficiency drills', () => {
  it('publishes four distinct lessons without embedding an answer key', () => {
    expect(EFFICIENCY_DRILLS).toHaveLength(4);
    expect(new Set(EFFICIENCY_DRILLS.map(drill => drill.id)).size).toBe(4);
    for (const drill of EFFICIENCY_DRILLS) {
      expect(Object.keys(drill).sort()).toEqual(['focus', 'id', 'title']);
    }
    expect(() => createEfficiencyView(-1)).toThrow(RangeError);
    expect(() => createEfficiencyView(EFFICIENCY_DRILLS.length)).toThrow(RangeError);
  });

  it('puts shanten progress before a larger-looking but slower set of improvements', () => {
    const correct = evaluate(0, 'z1');
    expect(correct.verdict).toBe('best');
    expect(correct.selected).toMatchObject({ code: 'z1', shanten: 1, total: 17 });
    expect(waits(correct)).toEqual({ p2: 2, p5: 4, s5: 4, s8: 4, z2: 3 });
    expect(correct.tied.map(choice => choice.code)).toEqual(['z1', 'z2']);

    const wrong = evaluate(0, 'm1');
    expect(wrong.verdict).toBe('shanten');
    expect(wrong.selected.shanten).toBe(2);
    expect(wrong.best.shanten).toBe(1);
  });

  it('compares unseen-copy totals when the choices keep the same shanten', () => {
    const correct = evaluate(1, 'z7');
    expect(correct.verdict).toBe('best');
    expect(correct.selected).toMatchObject({ code: 'z7', shanten: 2, total: 55 });
    expect(waits(correct)).toEqual({
      m3: 3, m4: 3, m5: 2, m6: 3, m7: 4,
      p1: 4, p4: 4,
      s1: 4, s2: 3, s3: 4, s4: 4, s6: 4, s7: 4, s8: 3, s9: 4,
      z1: 2,
    });

    const wrong = evaluate(1, 's2');
    expect(wrong.verdict).toBe('ukeire');
    expect(wrong.selected).toMatchObject({ code: 's2', shanten: 2, total: 43 });
    expect(correct.selected.total).toBeGreaterThan(wrong.selected.total);
  });

  it('subtracts public copies instead of treating a dead singleton wait as live', () => {
    const correct = evaluate(2, 'z2');
    expect(correct).toMatchObject({
      verdict: 'best',
      selected: { code: 'z2', shanten: 0, total: 3, waits: [{ code: 'z1', remaining: 3 }] },
    });

    const wrong = evaluate(2, 'z1');
    expect(wrong.verdict).toBe('ukeire');
    expect(wrong.selected).toMatchObject({ code: 'z1', shanten: 0, total: 0 });
    expect(waits(wrong)).toEqual({ z2: 0 });
  });

  it('compares two tenpai discards and accepts either physical copy of one code', () => {
    const first = evaluate(3, 'p5', 0);
    const second = evaluate(3, 'p5', 1);
    for (const result of [first, second]) {
      expect(result.verdict).toBe('best');
      expect(result.selected).toMatchObject({ code: 'p5', shanten: 0, total: 8 });
      expect(waits(result)).toEqual({ p3: 4, p6: 4 });
      expect(result.tied.map(choice => choice.code)).toEqual(['p5']);
    }
    expect(first.selected.actionId).not.toBe(second.selected.actionId);

    const narrower = evaluate(3, 'p4');
    expect(narrower.verdict).toBe('ukeire');
    expect(narrower.selected).toMatchObject({ code: 'p4', shanten: 0, total: 4 });
    expect(waits(narrower)).toEqual({ p5: 2, s5: 2 });
  });

  it('returns null for stale, non-discard, or malformed physical actions', () => {
    const view = createEfficiencyView(0);
    expect(evaluateEfficiency(view, 'missing')).toBeNull();
    expect(evaluateEfficiency({ ...view, decision: null }, actionFor(view, 'z1'))).toBeNull();
    const malformed = structuredClone(view);
    malformed.decision!.actions[0] = { id: 'pass', kind: 'pass', label: '見送る' };
    expect(evaluateEfficiency(malformed, 'pass')).toBeNull();
    const missingTile = structuredClone(view);
    missingTile.decision!.actions[0].tileId = 'not-in-hand';
    expect(evaluateEfficiency(missingTile, missingTile.decision!.actions[0].id)).toBeNull();
  });
});
