import { describe, expect, it } from 'vitest';
import type { Action, PlayerView, Seat, Tile } from '../engine/types';
import { coachObservation } from './analyze';
import { createPracticeView } from './practice';
import { countVisible } from './risk';
import { scorePath } from './score-path';
import { analyzeDiscardShapes } from './shapes';
import type { CoachDiscard, CoachObservation } from './types';

function actionFor(view: CoachObservation, code: string, kind: Action['kind'] = 'discard'): Action {
  const tile = view.hand.find(candidate => candidate.code === code);
  if (!tile) throw new Error(`Missing ${code}`);
  return { id: `${kind}-${tile.id}`, kind, tileId: tile.id, label: `${code}を切る` };
}

function candidateFor(view: CoachObservation, code: string): CoachDiscard {
  const action = actionFor(view, code);
  view.decision!.actions = [action];
  const candidate = analyzeDiscardShapes(view, countVisible(view))[0];
  if (!candidate) throw new Error(`Could not analyze ${code}`);
  return { ...candidate, risks: [] };
}

function sample(codes: string[], roundWind: 0 | 1 = 0, ownWind: Seat = 0): CoachObservation {
  const hand: Tile[] = codes.map((code, index) => ({ id: `hand-${index}`, code, drawn: index === codes.length - 1 }));
  const players: PlayerView[] = ([0, 1, 2, 3] as Seat[]).map(seat => ({
    seat,
    wind: seat === 0 ? ownWind : seat,
    score: 25_000,
    river: [],
    melds: [],
    concealedCount: seat === 0 ? hand.length : 13,
    riichi: false,
  }));
  return {
    human: 0,
    roundWind,
    round: 1,
    honba: 0,
    remaining: 50,
    players,
    hand,
    dora: [],
    decision: { id: 'decision', seat: 0, window: 'draw', actions: [] },
    ronRestricted: false,
  };
}

describe('narrow score paths', () => {
  it('uses the existing legal ron comparison for a concrete riichi improvement', () => {
    const match = createPracticeView();
    const view = coachObservation(match);
    const fives = view.hand.filter(tile => tile.code === 'p5');
    view.decision!.actions.push(...fives.map(tile => ({
      id: `riichi-${tile.id}`, kind: 'riichi' as const, tileId: tile.id, label: '立直',
    })));
    const analyzed = analyzeDiscardShapes(view, countVisible(view))
      .find(row => row.code === 'p5' && row.action.kind === 'discard')!;
    const candidate: CoachDiscard = { ...analyzed, risks: [] };

    expect(scorePath(view, candidate)).toEqual({
      title: '立直で点数が上がる待ち',
      detail: '三筒は残り4枚です。現在見えている条件ではダマ2,000点、立直3,900点です。一発・裏ドラは含みません。',
      targetCode: 'p3',
      points: 3900,
    });
  });

  it('reports a known damaten path without inventing a riichi comparison', () => {
    const view = coachObservation(createPracticeView());
    const candidate = candidateFor(view, 'p4');
    expect(scorePath(view, candidate)).toEqual({
      title: 'ダマテンでロンできる待ち',
      detail: '五筒の有効牌は合計残り2枚で、そのうち赤五筒なら、現在見えている条件で2,600点です。',
      targetCode: 'p0',
      points: 2600,
    });
  });

  it('shows riichi only when it supplies the legal yaku', () => {
    const view = sample('m2 m3 m4 p3 p4 p5 s6 s7 s8 z4 z4 z4 z2 z3'.split(' '));
    const discard = actionFor(view, 'z3');
    const riichi = actionFor(view, 'z3', 'riichi');
    view.decision!.actions = [discard, riichi];
    const analyzed = analyzeDiscardShapes(view, countVisible(view))
      .find(row => row.action.id === discard.id)!;
    const candidate: CoachDiscard = { ...analyzed, risks: [] };
    expect(scorePath(view, candidate)).toMatchObject({
      title: '立直ならロンできる待ち',
      targetCode: 'z2',
      points: 2000,
    });
    expect(scorePath(view, candidate)?.detail).toContain('ダマでは役がありません');
  });

  it('describes an already-declared riichi as current state, not a new recommendation', () => {
    const view = coachObservation(createPracticeView());
    view.players.find(player => player.seat === view.human)!.riichi = true;
    const candidate = candidateFor(view, 'p5');
    const path = scorePath(view, candidate);
    expect(path).toMatchObject({
      title: '立直中にロンできる待ち',
      targetCode: 'p3',
      points: 3900,
    });
    expect(path?.detail).not.toContain('ダマ');
  });

  it('rejects furiten and dead waits even if stale point data is present', () => {
    const view = coachObservation(createPracticeView());
    const candidate = candidateFor(view, 'p4');
    expect(scorePath(view, { ...candidate, furiten: true })).toBeNull();
    expect(scorePath(view, {
      ...candidate,
      shape: { ...candidate.shape, waits: candidate.shape.waits.map(wait => ({ ...wait, remaining: 0 })), total: 0 },
    })).toBeNull();
  });

  it('offers one honest double-wind pair route within two shanten', () => {
    const view = sample('m1 m2 m3 m7 m8 p1 p2 p3 s4 s5 z1 z1 z2 z3'.split(' '), 0, 0);
    const candidate = candidateFor(view, 'z3');
    expect(candidate.shape.shanten).toBe(1);
    expect(scorePath(view, candidate)).toEqual({
      title: '役牌を刻子にする道',
      detail: '場風の東・自風の東を2枚残しています。見えていない残り2枚からもう1枚を引けば、2翻の役牌刻子になります。まだ和了ではなく、ドラの加点は別に数えます。',
      targetCode: 'z1',
    });
  });

  it('does not suggest exhausted, distant, or non-value pairs', () => {
    const view = sample('m1 m2 m3 m7 m8 p1 p2 p3 s4 s5 z1 z1 z2 z3'.split(' '), 0, 0);
    const candidate = candidateFor(view, 'z3');
    view.players[1].river.push({ id: 'east-3', code: 'z1' }, { id: 'east-4', code: 'z1' });
    expect(scorePath(view, candidate)).toBeNull();
    expect(scorePath(view, { ...candidate, shape: { ...candidate.shape, shanten: 3 } })).toBeNull();

    const nonValue = sample('m1 m2 m3 m7 m8 p1 p2 p3 s4 s5 z4 z4 z2 z3'.split(' '), 0, 0);
    expect(scorePath(nonValue, candidateFor(nonValue, 'z3'))).toBeNull();
  });
});
