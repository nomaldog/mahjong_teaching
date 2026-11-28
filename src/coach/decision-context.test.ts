import { describe, expect, test } from 'vitest';
import type { Tile } from '../engine/types';
import { deriveDecisionContext, doraForDiscard, doraForIndicator } from './decision-context';
import { createPracticeView } from './practice';

const tile = (code: string, id = code): Tile => ({ code, id });

describe('visible decision facts', () => {
  test('cycles numbered tiles, winds, dragons, and red indicators separately', () => {
    expect(['m9', 'p0', 's4', 'z4', 'z5', 'z7', 'x0'].map(doraForIndicator))
      .toEqual(['m1', 'p6', 's5', 'z1', 'z6', 'z5', null]);
  });

  test('counts repeated indicators, own melds and the exact red or ordinary discard', () => {
    const view = createPracticeView();
    view.hand = [tile('p0'), tile('p5')];
    view.players[view.human].melds = [[tile('m1', '1'), tile('m1', '2'), tile('m1', '3')]];
    view.dora = [tile('p4', 'a'), tile('p4', 'b'), tile('m9'), { ...tile('p4', 'hidden'), concealed: true }];
    const facts = deriveDecisionContext(view);
    expect(facts.dora.map(pair => pair.dora)).toEqual(['p5', 'p5', 'm1']);
    expect(facts.ownDora).toEqual({ indicator: 7, red: 1, total: 8 });
    expect(doraForDiscard(facts, view.hand[0])).toEqual({
      discarded: { indicator: 2, red: 1, total: 3 }, retained: { indicator: 5, red: 0, total: 5 },
    });
    expect(doraForDiscard(facts, view.hand[1])).toEqual({
      discarded: { indicator: 2, red: 0, total: 2 }, retained: { indicator: 5, red: 1, total: 6 },
    });
  });

  test('only reads public opponent melds and labels current score ties separately', () => {
    const view = createPracticeView();
    view.round = 4;
    view.players[0].score = 24000;
    view.players[1].score = 24000;
    view.players[2].score = 30000;
    view.players[3].score = 22000;
    view.players[3].melds = [[tile('z1', '01'), tile('z1', '02'), tile('z1', '03')], [
      { ...tile('p4', '11'), concealed: true }, tile('z5', '12'), tile('z5', '13'),
      { ...tile('p0', '14'), concealed: true },
    ]];
    const facts = deriveDecisionContext(view);
    expect(facts.score).toMatchObject({ own: 24000, rank: 2, tied: 2, toLeader: 6000, leadOverNext: 0, wind: 1 });
    expect(facts.opponents[0]).toMatchObject({ seat: 2, riichi: true });
    expect(facts.opponents.find(player => player.seat === 3)).toMatchObject({
      openMelds: 1, closedKans: 1, honorYaku: [{ code: 'z1', han: 2 }],
    });
    view.players[3].melds[1][0].code = 'z7';
    expect(deriveDecisionContext(view)).toEqual(facts);
    view.players[0].score = 33000;
    expect(deriveDecisionContext(view).score).toMatchObject({ rank: 1, tied: 1, toLeader: 0, leadOverNext: 3000 });
  });
});
