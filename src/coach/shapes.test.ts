import { describe, expect, it } from 'vitest';
import fixture from '../../docs/decision-example.json';
import type { Action, PlayerView, Seat, Tile } from '../engine/types';
import { countVisible } from './risk';
import { analyzeCallShapes, analyzeDiscardShapes } from './shapes';
import type { CoachObservation } from './types';

const makeTiles = (codes: string[], prefix = 'hand', drawn = false): Tile[] =>
  codes.map((code, index) => ({ code, id: `${prefix}-${index}`, drawn: drawn && index === codes.length - 1 }));

function sample(ownCodes: string[], drawn = true): CoachObservation {
  const players: PlayerView[] = ([0, 1, 2, 3] as Seat[]).map(seat => ({
    seat, wind: seat, score: 25000, river: [], melds: [], concealedCount: 13, riichi: false,
  }));
  return {
    human: 0, roundWind: 0, round: 1, honba: 0, remaining: 36,
    players, hand: makeTiles(ownCodes, 'hand', drawn), dora: [], ronRestricted: false,
    decision: { id: 'test-decision', seat: 0, actions: [] },
  };
}

const discard = (tile: Tile, kind: Action['kind'] = 'discard'): Action => ({
  kind, id: `${kind}-${tile.id}`, label: tile.code, tileId: tile.id,
});

function recordedPosition(): CoachObservation {
  const view = sample(fixture.board.hand);
  view.players[0].wind = 1;
  view.players[1].wind = 2;
  view.players[2].wind = 3;
  view.players[3].wind = 0;
  const rivers = fixture.board.rivers;
  [rivers.self, rivers.right, rivers.front, rivers.left].forEach((river, seat) => {
    view.players[seat].river = makeTiles(river, `river-${seat}`);
  });
  view.players[2].riichi = true;
  view.dora = makeTiles([fixture.board.indicator], 'dora');
  view.decision!.actions = view.hand.map(tile => discard(tile));
  return view;
}

describe('coach shape analysis from public information', () => {
  it('matches every expected discard in the recorded nine-turn position', () => {
    const view = recordedPosition();
    const original = structuredClone(view);
    const actual = analyzeDiscardShapes(view, countVisible(view));
    expect(actual.length).toBe(view.hand.length);
    for (const candidate of actual) {
      const expected = fixture.expectedDiscards[candidate.code as keyof typeof fixture.expectedDiscards];
      expect(candidate.shape.shanten, candidate.code).toBe(expected.sh);
      expect(Object.fromEntries(candidate.shape.waits.map(tile => [tile.code, tile.remaining])), candidate.code)
        .toEqual(expected.waits);
    }
    expect(actual.find(row => row.code === 'p4')?.shape.total).toBe(4);
    expect(actual.find(row => row.code === 'p5')?.shape.total).toBe(8);
    expect(actual.filter(row => row.code === 'p5').map(row => row.drawn)).toEqual([false, true]);
    expect(view).toEqual(original);
  });

  it('finds chiitoitsu and kokushi routes as well as ordinary hands', () => {
    const pairs = sample('m1 m1 m4 m4 m8 m8 p2 p2 p9 p9 s3 s3 z1 z7'.split(' '));
    pairs.decision!.actions = [discard(pairs.hand.at(-1)!)];
    const pairShape = analyzeDiscardShapes(pairs, countVisible(pairs))[0].shape;
    expect(pairShape).toMatchObject({ shanten: 0, form: 'pairs', waits: [{ code: 'z1', remaining: 3 }] });
    expect(pairShape.blocks?.flat().sort()).toEqual(pairs.hand.slice(0, -1).map(tile => tile.code).sort());

    const orphans = sample('m1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z6 z7 p2'.split(' '));
    orphans.decision!.actions = [discard(orphans.hand.at(-1)!)];
    const orphanShape = analyzeDiscardShapes(orphans, countVisible(orphans))[0].shape;
    expect(orphanShape).toMatchObject({ shanten: 0, form: 'orphans', total: 39 });
    expect(orphanShape.waits).toHaveLength(13);
  });

  it('retains every legal choice in a crowded one-suit hand', () => {
    const view = sample('m1 m1 m2 m2 m3 m3 m4 m4 m5 m6 m6 m7 m8 m9'.split(' '));
    view.decision!.actions = view.hand.map(tile => discard(tile));
    const candidates = analyzeDiscardShapes(view, countVisible(view));
    expect(candidates.map(candidate => candidate.action.id)).toEqual(view.decision!.actions.map(action => action.id));
    for (const candidate of candidates) {
      const remainder = view.hand.filter(tile => tile.id !== candidate.action.tileId).map(tile => tile.code).sort();
      expect(candidate.shape.blocks?.flat().sort()).toEqual(remainder);
    }
  });

  it('distinguishes a dead wait and keeps red and ordinary copies separate for ron scoring', () => {
    const view = recordedPosition();
    view.decision!.actions = [discard(view.hand.find(tile => tile.code === 'p4')!)];
    const seen = countVisible(view);
    const [result] = analyzeDiscardShapes(view, seen);
    expect(result.ron?.map(option => option.code)).toEqual(['p5', 'p0', 's5', 's0']);
    expect(result.ron?.find(option => option.code === 'p0')?.yaku).toContain('赤ドラ');
    const [dead] = analyzeDiscardShapes(view, { ...seen, p5: 4 });
    expect(dead.shape.waits).toContainEqual({ code: 'p5', remaining: 0 });
    expect(dead.ron?.map(option => option.code)).toEqual(['s5', 's0']);
  });

  it('keeps legal red and ordinary five actions distinct with a physical block partition', () => {
    const view = recordedPosition();
    view.hand[view.hand.length - 1].code = 'p0';
    view.decision!.actions = view.hand.filter(tile => ['p0', 'p5'].includes(tile.code)).map(tile => discard(tile));
    const results = analyzeDiscardShapes(view, countVisible(view));
    expect(results.map(result => [result.code, result.shape.total])).toEqual([['p5', 8], ['p0', 8]]);
    expect(results[0].shape.blocks?.flat()).toContain('p0');
    expect(results[1].shape.blocks?.flat()).not.toContain('p0');
  });

  it('shows a no-yaku dama and legal riichi on the same discard', () => {
    const view = sample('m1 m2 m3 m4 m5 m6 p2 p3 p4 s7 s8 s9 z2 z7'.split(' '));
    const tile = view.hand.at(-1)!;
    view.decision!.actions = [discard(tile), discard(tile, 'riichi')];
    const [dama, riichi] = analyzeDiscardShapes(view, countVisible(view));
    expect(dama.shape.waits).toEqual([{ code: 'z2', remaining: 3 }]);
    expect(riichi.comparison).toEqual(dama.comparison);
    expect(dama.comparison).toMatchObject({
      dama: [{ code: 'z2', points: null, yaku: [] }],
      riichi: [{ code: 'z2', yaku: ['立直'] }],
      furiten: false, deposit: 1000,
    });
    expect(dama.comparison?.riichi[0].points).toBeGreaterThan(0);
  });

  it('blocks ron on every wait if just one matches the own river, even when that wait has no copies left', () => {
    const view = recordedPosition();
    const tile = view.hand.find(tile => tile.code === 'p5')!;
    view.players[0].river.push(...makeTiles(['p3'], 'added'));
    view.decision!.actions = [discard(tile), discard(tile, 'riichi')];
    const [result] = analyzeDiscardShapes(view, { ...countVisible(view), p3: 4 });
    expect(result.furiten).toBe(true);
    expect(result.comparison?.riichi).toMatchObject([{ code: 'p6', points: null, yaku: expect.arrayContaining(['立直']) }]);
  });

  it('compares pass and chi without proposing a kuikae-forbidden discard', () => {
    const view = sample('p1 p2 p3 p4 p5 m1 m2 m3 s4 s5 s6 z5 z5'.split(' '), false);
    const offered = { id: 'left-p4', code: 'p4' };
    view.players[3].river = [offered];
    view.decision = { id: 'call', seat: 0, offered, from: 3, actions: [
      { id: 'pass', kind: 'pass', label: '見送る' },
      { id: 'chi', kind: 'chi', label: 'チー', meld: 'p234-' },
    ] };
    const [pass, chi] = analyzeCallShapes(view, countVisible(view));
    expect(pass.shape).not.toBeNull();
    expect(chi.shape).not.toBeNull();
    expect(chi.afterDiscard).toBeTruthy();
    expect(['p1', 'p4']).not.toContain(chi.afterDiscard);
    expect(chi.shape?.blocks).toContainEqual(['p2', 'p3', 'p4']);
  });

  it('evaluates a concealed kan before the unknown rinshan draw', () => {
    const view = sample('m1 m1 m1 m1 m2 m3 m4 p4 p5 p6 s7 s8 s9 z1'.split(' '));
    view.decision!.actions = [{ id: 'kan', kind: 'kan', label: 'カン', meld: 'm1111' }];
    const [kan] = analyzeCallShapes(view, countVisible(view));
    expect(kan.shape).toMatchObject({ shanten: 0, waits: [{ code: 'z1', remaining: 3 }] });
    expect(kan.notes[0]).toContain('暗槓');
    expect(kan.afterDiscard).toBeUndefined();
  });
});
