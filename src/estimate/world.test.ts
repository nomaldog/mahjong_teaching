import Majiang from '@kobalab/majiang-core';
import { describe, expect, it } from 'vitest';
import { createPracticeView } from '../coach/practice';
import { createMatch } from '../engine/game';
import type { EstimateWindow, PlayerView, Seat, Tile } from '../engine/types';
import { estimatePosition } from './position';
import type { EstimatePosition, PublicEvent, World } from './types';
import { sampleWorld } from './world';

const practice = () => estimatePosition(createPracticeView());

const tiles = (codes: readonly string[], prefix: string) => codes.map<Tile>((code, index) =>
  ({ id: prefix + index, code }));

function player(seat: Seat): PlayerView {
  return { seat, wind: seat, score: 25000, river: [], melds: [], meldCodes: [], concealedCount: 13, riichi: false };
}

function snapshot(
  hand: Tile[],
  players: PlayerView[],
  events: PublicEvent[],
  human: Seat,
  window: EstimateWindow,
  dora = ['m1'],
): EstimatePosition {
  return {
    human, player: human, window, events, hand,
    players: players.map(other => other.seat === human ? { ...other, concealedCount: hand.length } : other),
    dora: tiles(dora, 'd'),
    roundWind: 0, round: 1, honba: 0, sticks: 0,
    remaining: 70 - events.filter(event => event.type === 'draw').length,
    decision: { id: 'test', seat: human, actions: [] },
  };
}

function physicalCodes(position: EstimatePosition, world: World) {
  return [...world.hands.flat(), ...world.live, ...world.dead,
    ...position.players.flatMap(other => [
      ...other.river.filter(tile => !tile.called).map(tile => tile.code),
      ...other.melds.flat().map(tile => tile.code),
    ])];
}

function initialPhysicalCodes(position: EstimatePosition, world: World) {
  const pastDraws = position.events?.flatMap((event, index) => event.type === 'draw' ? [world.eventDraws![index]] : []) ?? [];
  return [...world.initialHands!.flat(), ...pastDraws, ...world.live, ...world.dead];
}

function assertTileInventory(codes: string[]) {
  expect(codes).toHaveLength(136);
  for (const suit of ['m', 'p', 's']) {
    expect(codes.filter(tile => tile === suit + '0')).toHaveLength(1);
    for (let rank = 1; rank <= 9; rank++) {
      expect(codes.filter(tile => tile === suit + rank)).toHaveLength(rank === 5 ? 3 : 4);
    }
  }
  for (let rank = 1; rank <= 7; rank++) expect(codes.filter(tile => tile === 'z' + rank)).toHaveLength(4);
}

describe('sampleWorld', () => {
  it('reconstructs the published position with physically valid, varied worlds and history witnesses', () => {
    const position = practice();
    const worlds = Array.from({ length: 128 }, (_, seed) => sampleWorld(position, seed));
    expect(worlds.every(Boolean)).toBe(true);
    const world = worlds[0]!;
    expect(sampleWorld(position, 0)).toEqual(world);
    expect(worlds[1]).not.toEqual(world);
    expect(world.hands[position.human]).toEqual(position.hand.map(tile => tile.code));
    expect(world.dead[4]).toBe(position.dora[0].code);
    expect(world.live).toHaveLength(position.remaining);
    assertTileInventory(physicalCodes(position, world));
    assertTileInventory(initialPhysicalCodes(position, world));
    const riichi = position.players.find(other => other.riichi)!;
    const hand = new Majiang.Shoupai(world.hands[riichi.seat]);
    expect(Majiang.Util.xiangting(hand)).toBe(0);
    expect(Majiang.Util.tingpai(hand).length).toBeGreaterThan(0);
    expect(new Set(worlds.map(candidate => candidate!.hands[riichi.seat].slice().sort().join(''))).size).toBeGreaterThan(100);
  });

  it('uses an observed tsumogiri to reconstruct the physical draw at the riichi declaration', () => {
    const position = practice();
    const north = position.players.find(other => other.riichi)!;
    const events = position.events ?? [];
    const index = events.findIndex(event => event.type === 'discard' && event.seat === north.seat && event.riichi);
    const discard = events[index];
    expect(discard?.type).toBe('discard');
    if (discard.type !== 'discard') throw new Error('Missing riichi');
    discard.drawn = true;
    north.river.find(tile => tile.riichi)!.drawn = true;
    const world = sampleWorld(position, 4);
    expect(world?.eventDraws?.[index - 1]).toBe(discard.code);
  });

  it('does not use another seat’s draw code, even if an upstream caller passes one', () => {
    const position = practice();
    const result = sampleWorld(position, 12);
    expect(result).not.toBeNull();
    const event = position.events!.find(event => event.type === 'draw' && event.seat !== position.human)!;
    if (event.type !== 'draw') throw new Error('Missing public draw');
    event.code = 's0';
    expect(sampleWorld(position, 12)).toEqual(result);
  });

  it('rejects public events that cannot reproduce the present turn', () => {
    const position = practice();
    position.events!.pop();
    expect(sampleWorld(position, 12)).toBeNull();
  });

  it('rejects too many visible copies or an inconsistent live wall size', () => {
    const position = practice();
    expect(sampleWorld({ ...position, remaining: position.remaining + 1 }, 12)).toBeNull();
    const overdrawn = [...position.hand.slice(0, -5), ...tiles(Array<string>(5).fill('s7'), 's7')];
    expect(sampleWorld({ ...position, hand: overdrawn }, 12)).toBeNull();
  });

  it('counts a called red discard once and verifies the call in replay', () => {
    const meld = 'p0-67';
    const players = [player(0), player(1), player(2), player(3)];
    players[0].river = [{ id: 'offer', code: 'p0', called: true, drawn: true }];
    players[1].melds = [[{ id: 'p0', code: 'p0', called: true }, { id: 'p6', code: 'p6' }, { id: 'p7', code: 'p7' }]];
    players[1].meldCodes = [meld];
    const hand = tiles(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 's1', 's2', 's3', 'z1', 'z4'], 'h');
    const position = snapshot(hand, players, [
      { type: 'draw', seat: 0 },
      { type: 'discard', seat: 0, code: 'p0', drawn: true, riichi: false },
      { type: 'meld', seat: 1, meld },
    ], 1, 'after-call');
    const world = sampleWorld(position, 123);
    expect(world).not.toBeNull();
    expect(world!.eventDraws![0]).toBe('p0');
    assertTileInventory(physicalCodes(position, world!));
    assertTileInventory(initialPhysicalCodes(position, world!));
  });

  it('preserves every face in the live public projection when the called rank is inside a chi', () => {
    const game = createMatch({ seed: 0, dealer: 0, human: 0, levels: ['beginner', 'beginner', 'beginner', 'beginner'] });
    const priorities = ['tsumo', 'ron', 'riichi', 'kan', 'chi', 'pon', 'pass', 'discard'] as const;
    for (let step = 0; step < 1_000; step++) {
      const view = game.view();
      if (view.phase === 'match-end') break;
      if (view.phase === 'round-end') {
        game.apply({ type: 'next' });
        continue;
      }
      const decision = view.decision;
      if (!decision) {
        game.step();
        continue;
      }
      const human = view.players.find(other => other.seat === view.human)!;
      const index = human.meldCodes?.findIndex(code => /^([mps])\d{1,2}-\d/.test(code)) ?? -1;
      if (decision.window === 'after-call' && index >= 0) {
        const code = human.meldCodes![index];
        const expected = (code.match(/\d/g) ?? []).map(rank => code[0] + rank);
        expect(human.melds[index].map(tile => tile.code)).toEqual(expected);
        expect(human.melds[index].filter(tile => tile.called)).toHaveLength(1);
        const position = estimatePosition(view);
        const world = sampleWorld(position, 3);
        expect(world).not.toBeNull();
        assertTileInventory(physicalCodes(position, world!));
        return;
      }
      const action = priorities.map(kind => decision.actions.find(candidate => candidate.kind === kind)).find(Boolean)
        ?? decision.actions[0];
      expect(game.apply({ type: 'action', decisionId: decision.id, actionId: action.id })).toBe(true);
    }
    throw new Error('The seeded match did not reach the known chi');
  });

  it('reserves revealed dora in current dead-wall slots after an ankan and replacement draw', () => {
    const meld = 'm5550';
    const players = [player(0), player(1), player(2), player(3)];
    const kan = tiles(['m5', 'm5', 'm5', 'm0'], 'm5');
    kan[0].concealed = kan[3].concealed = true;
    players[0].melds = [kan];
    players[0].meldCodes = [meld];
    const hand = tiles(['m1', 'm2', 'm3', 'm4', 'm6', 'p1', 'p2', 'p3', 's1', 's2', 's3'], 'h');
    hand.at(-1)!.drawn = true;
    const position = snapshot(hand, players, [
      { type: 'draw', seat: 0, code: 'm0' },
      { type: 'kan', seat: 0, meld },
      { type: 'draw', seat: 0, code: 's3', replacement: true },
      { type: 'dora', code: 'm8' },
    ], 0, 'draw', ['m2', 'm8']);
    const world = sampleWorld(position, 5);
    expect(world).not.toBeNull();
    expect(world!.dead.slice(3, 5)).toEqual(['m2', 'm8']);
    expect(world!.live).toHaveLength(68);
    assertTileInventory(physicalCodes(position, world!));
    assertTileInventory(initialPhysicalCodes(position, world!));
  });
});
