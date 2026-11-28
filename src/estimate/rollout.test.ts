import Majiang from '@kobalab/majiang-core';
import { describe, expect, it } from 'vitest';
import { createMatch } from '../engine/game';
import type { Action, Seat } from '../engine/types';
import { estimatePosition } from './position';
import type { Candidate, EstimatePosition, PublicEvent, World } from './types';
import { simulate } from './rollout';
import { sampleWorld } from './world';

const SEATS = [0, 1, 2, 3] as const;
const codes = (value: string) => (value.match(/[mpsz]\d+/g) ?? [])
  .flatMap(group => [...group.slice(1)].map(digit => group[0] + digit));

function tiles() {
  return codes('m111122223333444405556666777788889999p111122223333444405556666777788889999s111122223333444405556666777788889999z1111222233334444555566667777');
}

function take(pool: string[], code: string) {
  const at = pool.indexOf(code);
  if (at === -1) throw new Error('Fixture consumes too many copies of ' + code);
  pool.splice(at, 1);
  return code;
}

function createFixture(initial: World['hands'], sequence: {
  code: string; discarded?: boolean; riichi?: boolean;
}[], human: Seat, actions: Action[], honba = 0, carriedSticks = 0) {
  const remainingTiles = tiles();
  initial.flat().forEach(code => take(remainingTiles, code));
  const events: PublicEvent[] = [];
  const eventDraws: Record<number, string> = {};
  const current: World['hands'] = [
    [...initial[0]], [...initial[1]], [...initial[2]], [...initial[3]],
  ];
  sequence.forEach(({ code, discarded, riichi }, index) => {
    const seat = SEATS[index % 4];
    if (!discarded) current[seat].push(code);
    eventDraws[events.length] = take(remainingTiles, code);
    events.push({ type: 'draw', seat, ...(seat === human ? { code } : {}) });
    if (discarded) events.push({ type: 'discard', seat, code, drawn: true, riichi: !!riichi });
  });
  const window = sequence.at(-1)?.discarded ? 'discard' : 'draw';
  const player = SEATS[(sequence.length - 1) % 4];
  const ownDraw = window === 'draw' && player === human;
  const hand = current[human].map((code, i) => ({
    id: 'hand-' + i, code, drawn: ownDraw && i === current[human].length - 1,
  }));
  const offered = window === 'discard' ? { id: 'offered', code: sequence.at(-1)!.code } : undefined;
  const dead = remainingTiles.splice(0, 14);
  const position: EstimatePosition = {
    human, player, round: 1, roundWind: 0, honba, window, events,
    sticks: carriedSticks + sequence.filter((item, i) => item.riichi && !(i === sequence.length - 1 && item.discarded)).length,
    remaining: remainingTiles.length,
    dora: [{ id: 'dora', code: dead[4] }],
    players: SEATS.map(seat => {
      const drops = events.filter(event => event.type === 'discard' && event.seat === seat);
      const riichi = drops.some(event => event.type === 'discard' && event.riichi);
      const ownPendingRiichi = window === 'discard' && player === seat && sequence.at(-1)?.riichi;
      return {
        seat, wind: seat, concealedCount: current[seat].length,
        score: 25000 - (seat === 0 ? carriedSticks * 1000 : 0) - (riichi && !ownPendingRiichi ? 1000 : 0),
        riichi, melds: [], meldCodes: [],
        river: drops.flatMap((event, index) => event.type === 'discard'
          ? [{ id: 'river-' + seat + '-' + index, code: event.code, riichi: event.riichi, drawn: event.drawn }] : []),
      };
    }),
    hand, decision: { id: 'fixture', seat: human, actions, offered, from: offered ? player : undefined, window },
  };
  return { position, world: { hands: current, dead, live: remainingTiles, initialHands: initial, eventDraws } };
}

const ordinary: Candidate = { action: { id: 'discard', kind: 'discard', label: '切る', tileId: 'hand-13' } };
const declare: Candidate = { action: { id: 'riichi', kind: 'riichi', label: '立直', tileId: 'hand-13' } };
const handWaitingRed: World['hands'] = [
  codes('m566778p567s567z5'),
  codes('m111222333444z7'),
  codes('p111222333444z7'),
  codes('s111222333444z6'),
];

describe('candidate rollout through the live mahjong rules', () => {
  it('settles both rons and does not charge a declaration stick on the winning discard', () => {
    const { position, world } = createFixture(handWaitingRed, [{ code: 'z7' }], 0, [ordinary.action, declare.action], 1, 2);
    const plain = simulate(position, world, ordinary);
    expect(plain).toMatchObject({ won: false, dealtIn: true, immediateRon: [1, 2], gain: 0, riichiPaid: 0 });
    expect(plain!.delta).toBeLessThan(0);
    expect(plain!.loss).toBe(-plain!.delta);
    expect(simulate(position, world, declare)).toEqual(plain);
  });

  it('counts an accepted own riichi stick as paid even when the same branch wins it back', () => {
    const hands: World['hands'] = [
      handWaitingRed[0],
      codes('m111223344p789z1'),
      codes('m122334455p223z2'),
      codes('p111446677s123z3'),
    ];
    const { position, world } = createFixture(hands, [{ code: 'z7' }], 0, [ordinary.action, declare.action]);
    const next = ['z7', 'z7', 'z6', 'z5'];
    next.forEach(code => take(world.live, code));
    world.live.unshift(...next);
    const outcome = simulate(position, world, declare);
    expect(outcome).toMatchObject({ won: true, loss: 1_000, riichiPaid: 1_000 });
    expect(outcome!.gain).toBe(outcome!.delta + 1_000);
    expect(simulate(position, world, ordinary)).toMatchObject({ won: true, loss: 0, riichiPaid: 0 });
  });

  it('counts a new declaration and the payment on another player’s tsumo, but not as deal-in', () => {
    const hands: World['hands'] = [
      handWaitingRed[0],
      codes('m123p123s123z5556'),
      codes('m22445p12346s889'),
      codes('p33445566s1122z1'),
    ];
    const { position, world } = createFixture(hands, [{ code: 'z7' }], 0, [ordinary.action, declare.action], 2);
    // Non-dealer's first uninterrupted draw is chiihou; the dealer pays
    // 16,000 and two honba add 200. The declaration costs a separate 1,000.
    world.live.unshift(take(world.live, 'z6'));
    expect(simulate(position, world, ordinary)).toEqual({
      delta: -16_200, gain: 0, loss: 16_200, riichiPaid: 0, won: false, dealtIn: false, immediateRon: [],
    });
    expect(simulate(position, world, declare)).toEqual({
      delta: -17_200, gain: 0, loss: 17_200, riichiPaid: 1_000, won: false, dealtIn: false, immediateRon: [],
    });
  });

  it('does not charge an own stick already paid before the observed winning draw', () => {
    const hands: World['hands'] = [
      handWaitingRed[0],
      codes('m111223344p789z1'),
      codes('m122334455p223z2'),
      codes('p111446677s123z3'),
    ];
    const upcoming = ['z7', 'z7', 'z6', 'z5'];
    const tsumo: Candidate = { action: { id: 'tsumo', kind: 'tsumo', label: 'ツモ' } };
    const current = createFixture(hands, [
      { code: 'z7', discarded: true, riichi: true },
      ...upcoming.map((code, i) => ({ code, discarded: i < 3 })),
    ], 0, [tsumo.action]);
    expect(current.position.sticks).toBe(1);
    expect(current.position.players[0].score).toBe(24_000);
    // Dealer haneman (double riichi, ippatsu, menzen tsumo, sanshoku)
    // plus its own previously paid 1,000-point stick. The old debit is
    // already in the observed score, so it must not be booked again.
    expect(simulate(current.position, current.world, tsumo)).toEqual({
      delta: 19_000, gain: 19_000, loss: 0, riichiPaid: 0, won: true, dealtIn: false, immediateRon: [],
    });
  });

  it('replays a prior declaration discard into furiten and never rons on that genbutsu', () => {
    const { position, world } = createFixture(handWaitingRed, [
      { code: 'm9', discarded: true }, { code: 'z7', discarded: true, riichi: true },
      { code: 'p9', discarded: true }, { code: 's9', discarded: true }, { code: 'z7' },
    ], 0, [ordinary.action]);
    expect(simulate(position, world, ordinary)).toMatchObject({ won: false, dealtIn: true, immediateRon: [2] });
  });

  it('applies the real 3,000-point tenpai transfer on the last discard', () => {
    const own = codes('m123456p123s123z5');
    const pool = tiles();
    own.forEach(code => take(pool, code));
    // A fixed shuffle different from the estimation RNG.
    let seed = 97215434;
    for (let i = pool.length - 1; i; i--) {
      seed = Math.imul(1664525, seed) + 1013904223 >>> 0;
      const j = seed % (i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const hands: World['hands'] = [pool.splice(0, 13), own, pool.splice(0, 13), pool.splice(0, 13)];
    for (const seat of [0, 2, 3] as const) {
      expect(Majiang.Util.xiangting(new Majiang.Shoupai(hands[seat]))).toBeGreaterThan(0);
    }
    const { position, world } = createFixture(hands, pool.slice(0, 70).map((code, i) => ({ code, discarded: i < 69 })), 1, [ordinary.action]);
    expect(position.remaining).toBe(0);
    expect(simulate(position, world, ordinary)).toEqual({
      delta: 3000, gain: 3000, loss: 0, riichiPaid: 0, won: false, dealtIn: false, immediateRon: [],
    });
  });

  it('does not net out simultaneous nagashi mangan awards before measuring credits and debits', () => {
    const terminalOrHonor = /^(z|[mps][19])/;
    const pool = tiles();
    const simple = pool.filter(code => !terminalOrHonor.test(code));
    const outside = pool.filter(code => terminalOrHonor.test(code));
    const hands: World['hands'] = [simple.splice(0, 13), simple.splice(0, 13), simple.splice(0, 13), simple.splice(0, 13)];
    const draws = Array.from({ length: 70 }, (_, index) => ({
      code: index % 4 < 2 ? outside.shift()! : (simple.shift() ?? outside.shift())!,
      discarded: index < 69,
    }));
    const { position, world } = createFixture(hands, draws, 1, [ordinary.action]);
    expect(simulate(position, world, ordinary)).toMatchObject({ delta: 4_000, gain: 8_000, loss: 4_000, riichiPaid: 0 });
  });

  it('includes a carried-table deposit awarded by the core at match end', () => {
    const terminalOrHonor = /^(z|[mps][19])/;
    const pool = tiles();
    const simple = pool.filter(code => !terminalOrHonor.test(code));
    const outside = pool.filter(code => terminalOrHonor.test(code));
    // The dealer must be noten to advance past East 4 on the exhaustive draw.
    const east = codes('m22468p2468s2468');
    east.forEach(code => take(simple, code));
    expect(Majiang.Util.xiangting(new Majiang.Shoupai(east))).toBeGreaterThan(0);
    const hands: World['hands'] = [east, simple.splice(0, 13), simple.splice(0, 13), simple.splice(0, 13)];
    const draws = Array.from({ length: 70 }, (_, index) => ({
      code: index % 4 === 1 ? outside.shift()! : (simple.shift() ?? outside.shift())!,
      discarded: index < 69,
    }));
    const { position, world } = createFixture(hands, draws, 1, [ordinary.action], 0, 2);
    expect(simulate({ ...position, round: 4 }, world, ordinary)).toMatchObject({
      delta: 10_000, gain: 10_000, loss: 0, riichiPaid: 0,
    });
  });

  it('rejects a mismatching public history and a non-legal candidate', () => {
    const { position, world } = createFixture(handWaitingRed, [{ code: 'z7' }], 0, [ordinary.action]);
    expect(simulate(position, world, ordinary)).not.toBeNull();
    const invalid = { ...position, events: [{ type: 'draw', seat: 0, code: 'z1' }] } as EstimatePosition;
    expect(simulate(invalid, world, ordinary)).toBeNull();
    expect(simulate(position, world, declare)).toBeNull();
  });

  it('resolves an explicit chi discard and rejects a prohibited trade', () => {
    const hands: World['hands'] = [
      codes('m567p123s123z1122'),
      codes('m1234p456789s67z5'),
      codes('p113366s335599z7'),
      codes('m5599p224488s789'),
    ];
    const pass: Candidate = { action: { id: 'pass', kind: 'pass', label: '見送る' } };
    const chi: Candidate = { action: { id: 'chi', kind: 'chi', label: 'チー', meld: 'm1-23' }, afterDiscard: 'p9' };
    const { position, world } = createFixture(hands, [{ code: 'm1', discarded: true }], 1, [pass.action, chi.action]);
    expect(simulate(position, world, pass)).not.toBeNull();
    expect(simulate(position, world, chi)).not.toBeNull();
    expect(simulate(position, world, { ...chi, afterDiscard: 'm4' })).toBeNull();
  });

  it('reconstructs a live chi through to the after-call discard without using actual hidden draws', () => {
    const game = createMatch({
      seed: 19375, human: 0, dealer: 0,
      levels: ['beginner', 'beginner', 'beginner', 'beginner'],
    });
    const waitForDecision = () => {
      for (let n = 0; n < 1000; n++) {
        const view = game.view();
        if (view.decision) return view;
        if (!game.step()) break;
      }
      throw new Error('No human decision was reached');
    };
    for (let i = 0; i < 2; i++) {
      const { decision } = waitForDecision();
      const drop = decision!.actions.find(action => action.kind === 'discard')!;
      expect(game.apply({ type: 'action', decisionId: decision!.id, actionId: drop.id })).toBe(true);
    }
    const offered = waitForDecision();
    const chi = offered.decision!.actions.find(action => action.kind === 'chi')!;
    expect(offered.decision!.window).toBe('discard');
    expect(chi).toBeDefined();
    expect(game.apply({ type: 'action', decisionId: offered.decision!.id, actionId: chi.id })).toBe(true);
    const afterCall = estimatePosition(waitForDecision());
    expect(afterCall.window).toBe('after-call');
    expect(afterCall.events?.some(event => event.type === 'draw' &&
      event.seat !== afterCall.human && event.code !== undefined)).toBe(false);
    const sample = sampleWorld(afterCall, 99711);
    expect(sample).not.toBeNull();
    const chosen = { action: afterCall.decision!.actions.find(action => action.kind === 'discard')! };
    const outcome = simulate(afterCall, sample!, chosen);
    expect(outcome).not.toBeNull();
    expect(simulate(afterCall, sample!, chosen)).toEqual(outcome);
  });
});
