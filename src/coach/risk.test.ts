import { describe, expect, it } from 'vitest';
import exampleJson from '../../docs/decision-example.json?raw';
import type { PlayerView, Seat, Tile } from '../engine/types';
import { assessRisk, countVisible } from './risk';
import type { CoachObservation } from './types';

function tiles(codes: string[], prefix: string): Tile[] {
  return codes.map((code, i) => ({ id: `${prefix}-${i}`, code }));
}

function player(seat: Seat, codes: string[] = [], wind: Seat = seat): PlayerView {
  return { seat, wind, score: 25000, river: tiles(codes, `river-${seat}`), melds: [], concealedCount: 13, riichi: false };
}

function observation(fields: Partial<CoachObservation> = {}): CoachObservation {
  return {
    human: 0, roundWind: 0, round: 1, honba: 0, remaining: 36,
    players: [player(0), player(1), player(2), player(3)], hand: [], dora: [], decision: null,
    ...fields,
  };
}

describe('visible tiles and risk on the East 1 reference position', () => {
  const fixture = JSON.parse(exampleJson) as {
    board: { hand: string[]; indicator: string; rivers: Record<'self' | 'right' | 'front' | 'left', string[]> };
    visibleCounts: Record<string, number>;
  };
  const view = observation({
    hand: tiles(fixture.board.hand, 'hand'),
    dora: tiles([fixture.board.indicator], 'indicator'),
    players: [
      player(0, fixture.board.rivers.self, 1),
      player(1, fixture.board.rivers.right, 2),
      { ...player(2, fixture.board.rivers.front, 3), riichi: true },
      player(3, fixture.board.rivers.left, 0),
    ],
  });

  it('matches all 34 normalized counts in the fixture', () => {
    expect(countVisible(view)).toEqual(fixture.visibleCounts);
  });

  it('finds North’s sixth discard for 4-pin and no such evidence for 5-pin', () => {
    const visible = countVisible(view);
    const fourPin = assessRisk(view, 'p4', visible);
    const fivePin = assessRisk(view, 'p5', visible);
    expect(fourPin.find(risk => risk.wind === 3)).toMatchObject({
      kind: 'genbutsu', riichi: true, riverIds: ['river-2-5'], text: expect.stringContaining('北家の河の6枚目'),
    });
    expect(fourPin.filter(risk => risk.kind === 'genbutsu').map(risk => risk.wind)).toEqual([3]);
    expect(fivePin.find(risk => risk.wind === 3)).toMatchObject({ kind: 'unknown', riichi: true, riverIds: [] });
  });
});

describe('counting observed physical tiles', () => {
  it('counts a red five at the called meld once, not both there and in the river', () => {
    const river = player(1, ['p0']);
    river.river[0].called = true;
    const meld = player(2);
    meld.melds = [tiles(['p0', 'p5', 'p5'], 'pon')];
    const view = observation({
      players: [player(0), river, meld, player(3)],
      hand: tiles(['p5'], 'hand'),
      decision: { id: 'offered', seat: 0, from: 1, offered: river.river[0], actions: [] },
    });
    expect(countVisible(view).p5).toBe(4);
    expect(countVisible(view).p0).toBeUndefined();
    // Called discards remain furiten evidence for the original discarder.
    expect(assessRisk(view, 'p5', countVisible(view))[0]).toMatchObject({
      seat: 1, kind: 'genbutsu', riverIds: ['river-1-0'],
    });
  });

  it('counts the covered slots of a concealed kan only by inference from the visible tiles', () => {
    const opponent = player(1);
    opponent.melds = [[
      { id: 'kan-0', code: 'z1', concealed: true },
      { id: 'kan-1', code: 's5' },
      { id: 'kan-2', code: 's0' },
      { id: 'kan-3', code: 'z7', concealed: true },
    ]];
    const counts = countVisible(observation({
      players: [player(0), opponent, player(2), player(3)],
      dora: tiles(['m1'], 'indicator'),
    }));
    expect(counts).toMatchObject({ s5: 4, z1: 0, z7: 0, m1: 1 });
  });
});

describe('opponent-specific safety evidence', () => {
  it('treats red and normal fives as identical for furiten and separates two riichi opponents', () => {
    const view = observation({
      players: [
        player(0),
        { ...player(1, ['m5']), riichi: true },
        player(2),
        { ...player(3, ['m2']), riichi: true },
      ],
    });
    const risks = assessRisk(view, 'm0', countVisible(view));
    expect(risks).toMatchObject([
      { seat: 1, riichi: true, kind: 'genbutsu', riverIds: ['river-1-0'] },
      { seat: 2, riichi: false, kind: 'unknown' },
      { seat: 3, riichi: true, kind: 'suji', riverIds: ['river-3-0'] },
    ]);
    expect(risks[2].text).toContain('別の両面や両面以外');
  });

  it('explains one side of suji without declaring the other side safe', () => {
    const view = observation({ players: [player(0), player(1, ['p1']), player(2), player(3)] });
    const [candidate] = assessRisk(view, 'p4', countVisible(view));
    expect(candidate).toMatchObject({ kind: 'suji', riverIds: ['river-1-0'] });
    expect(candidate.text).toContain('一筒・四筒の両面待ち');
    expect(candidate.text).toContain('別の両面');
    expect(candidate.text).not.toContain('四筒・七筒の両面待ち');
  });

  it('removes only two-sided waits blocked by four visible copies, not by three', () => {
    const almost = observation({
      hand: tiles(['p3', 'p3'], 'hand'),
      players: [player(0, ['p3']), player(1), player(2), player(3)],
    });
    const three = countVisible(almost);
    expect(three.p3).toBe(3);
    expect(assessRisk(almost, 'p4', three)[0].kind).toBe('unknown');
    const full = { ...almost, dora: tiles(['p3'], 'indicator') };
    const [blocked] = assessRisk(full, 'p4', countVisible(full));
    expect(blocked).toMatchObject({ kind: 'wall', riverIds: ['river-0-0'] });
    expect(blocked.text).toContain('一筒・四筒の両面待ちは作れません');
    expect(blocked.text).toContain('別の両面や両面以外');
  });

  it('lists both blocked routes when suji and wall apply on opposite sides', () => {
    const view = observation({
      hand: tiles(['p6', 'p6', 'p6', 'p6'], 'hand'),
      players: [player(0), player(1, ['p1']), player(2), player(3)],
    });
    const [both] = assessRisk(view, 'p4', countVisible(view));
    expect(both.kind).toBe('suji');
    expect(both.text).toContain('一筒・四筒の両面待ち');
    expect(both.text).toContain('四筒・七筒の両面待ち');
    expect(both.text).toContain('両面以外の待ちは否定できません');
    expect(both.text).not.toContain('別の両面');
  });

  it('does not apply numbered suji to honor tiles', () => {
    const view = observation({ players: [player(0), player(1, ['z1']), player(2), player(3)] });
    expect(assessRisk(view, 'z4', countVisible(view))[0]).toMatchObject({ kind: 'unknown', riverIds: [] });
  });
});
