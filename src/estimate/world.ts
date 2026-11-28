import Majiang, { type Shoupai } from '@kobalab/majiang-core';
import { normalizeTile } from '../coach/risk';
import type { PlayerView, Seat, Tile } from '../engine/types';
import type { EstimatePosition, PublicEvent, World } from './types';

const SEATS = [0, 1, 2, 3] as const;
const SUITS = ['m', 'p', 's', 'z'] as const;
const KINDS = SUITS.flatMap(suit =>
  Array.from({ length: suit === 'z' ? 7 : 9 }, (_, rank) => suit + (rank + 1)));
const KIND_INDEX = new Map(KINDS.map((code, index) => [code, index]));
const TERMINALS = KINDS.map((code, index) => code[0] === 'z' || /[19]$/.test(code) ? index : -1).filter(index => index >= 0);
const GROUPS = KINDS.flatMap((code, index) => [
  [index, index, index],
  ...(code[0] !== 'z' && Number(code[1]) <= 7 ? [[index, index + 1, index + 2]] : []),
]);
const RULE = Majiang.rule({
  '赤牌': { m: 1, p: 1, s: 1 },
  '喰い替え許可レベル': 0,
  'ツモ番なしリーチあり': false,
  'トビ終了あり': true,
  'リーチ後暗槓許可レベル': 2,
});

/** Proposal measure identifier. Changing shape weights or history reconstruction changes the model. */
export const WORLD_VERSION = 'public-reverse-v1';

type Seats<T> = [T, T, T, T];
type Inventory = Record<string, number>;
type Random = () => number;
type Move = Exclude<PublicEvent, { type: 'dora' }>;

interface ProposalInput {
  players: Seats<PlayerView>;
  melds: Seats<string[]>;
  pool: Inventory;
  replacements: number;
}

function bySeat<T>(make: (seat: Seat) => T): Seats<T> {
  return [make(0), make(1), make(2), make(3)];
}

function makeRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ state >>> 15, state | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 0x100000000;
  };
}

function choose<T>(items: readonly T[], random: Random): T | undefined {
  return items[Math.floor(random() * items.length)];
}

function shuffle<T>(items: T[], random: Random): T[] {
  for (let end = items.length - 1; end > 0; end--) {
    const index = Math.floor(random() * (end + 1));
    [items[index], items[end]] = [items[end], items[index]];
  }
  return items;
}

function makeInventory(): Inventory {
  const pool: Inventory = {};
  for (const code of KINDS) {
    const isFive = /^[mps]5$/.test(code);
    pool[code] = isFive ? 3 : 4;
    if (isFive) pool[code[0] + '0'] = 1;
  }
  return pool;
}

function consume(pool: Inventory, code: string): boolean {
  if (!Object.hasOwn(pool, code) || pool[code] <= 0) return false;
  pool[code]--;
  return true;
}

function meldTiles(meld: string): string[] {
  return (meld.match(/\d/g) ?? []).map(rank => meld[0] + rank);
}

function isKan(meld: string): boolean {
  return meldTiles(meld).length === 4;
}

function isAddedKan(meld: string): boolean {
  return /[+=-]\d$/.test(meld) && isKan(meld);
}

function beforeAddedKan(meld: string): string {
  return meld.slice(0, -1);
}

function calledTile(meld: string): string | null {
  const digit = meld.match(/(\d)[+=-]/)?.[1];
  return digit ? meld[0] + digit : null;
}

function relativeCaller(meld: string): number {
  return '_-=+'.indexOf(meld.match(/[+=-]/)?.[0] ?? '_');
}

function sameTiles(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && [...left].sort().join(',') === [...right].sort().join(',');
}

/** A face-down slot of an ankan is determined by its kind and the one-red-five rule. */
function publicMeldTiles(meld: Tile[]): string[] | null {
  const visible = meld.filter(tile => !tile.concealed).map(tile => tile.code);
  if (visible.length === meld.length) return visible;
  if (meld.length !== 4 || visible.length < 2) return null;
  const kind = normalizeTile(visible[0]);
  if (!KIND_INDEX.has(kind) || !visible.every(tile => normalizeTile(tile) === kind)) return null;
  const total = /^[mps]5$/.test(kind) ? [kind, kind, kind, kind[0] + '0'] : Array<string>(4).fill(kind);
  const omitted = [...total];
  for (const code of visible) {
    const index = omitted.indexOf(code);
    if (index < 0) return null;
    omitted.splice(index, 1);
  }
  return total;
}

function finalMelds(position: EstimatePosition, players: Seats<PlayerView>): Seats<string[]> | null {
  const byPlayer = bySeat<string[]>(() => []);
  if (position.events?.length) {
    for (const event of position.events) {
      if (event.type !== 'meld' && event.type !== 'kan') continue;
      if (!SEATS.includes(event.seat) || !Majiang.Shoupai.valid_mianzi(event.meld)) return null;
      const melds = byPlayer[event.seat];
      if (!isAddedKan(event.meld)) melds.push(event.meld);
      else {
        const index = melds.indexOf(beforeAddedKan(event.meld));
        if (index < 0) return null;
        melds[index] = event.meld;
      }
    }
    return byPlayer;
  }

  for (const seat of SEATS) {
    const { meldCodes, melds } = players[seat];
    if (meldCodes) {
      byPlayer[seat] = [...meldCodes];
      continue;
    }
    // Direction only changes execution of a past call. A current snapshot
    // without history can still describe tiles, shape and whether a hand is open.
    for (const meld of melds) {
      const tiles = publicMeldTiles(meld);
      if (!tiles?.length) return null;
      const called = meld.findIndex(tile => tile.called || tile.sideways);
      const closed = meld.some(tile => tile.concealed);
      const index = called >= 0 ? called : tiles.length - 1;
      byPlayer[seat].push(tiles[0][0] + tiles.map((tile, i) =>
        tile[1] + (!closed && i === index ? '-' : '')).join(''));
    }
  }
  return byPlayer;
}

function prepare(position: EstimatePosition): ProposalInput | null {
  if (position.players.length !== 4 || !SEATS.includes(position.human) || !SEATS.includes(position.player)
      || !Number.isInteger(position.remaining) || position.remaining < 0 || position.remaining > 70
      || !position.dora.length || position.dora.length > 5) return null;
  const found = bySeat(seat => position.players.find(player => player.seat === seat));
  if (found.some(player => !player)) return null;
  const players = found as Seats<PlayerView>;
  if (new Set(players.map(player => player.wind)).size !== 4 || players.some(player => !SEATS.includes(player.wind))) return null;
  if ((position.window === 'draw' || position.window === 'after-call') && position.player !== position.human) return null;
  if (position.window === 'discard' && !position.decision?.offered) return null;

  const melds = finalMelds(position, players);
  if (!melds) return null;
  const pool = makeInventory();
  for (const tile of [...position.hand, ...position.dora]) if (!consume(pool, tile.code)) return null;

  const calledInRivers: string[] = [];
  const calledInMelds: string[] = [];
  let kans = 0;
  for (const player of players) {
    const isActive = (position.window === 'draw' || position.window === 'after-call') && player.seat === position.player;
    const expected = 13 - player.melds.length * 3 + Number(isActive);
    if (player.melds.length > 4 || player.concealedCount !== expected
        || player.seat === position.human && position.hand.length !== expected
        || player.melds.length !== melds[player.seat].length) return null;
    const declarations = player.river.filter(tile => tile.riichi);
    if (declarations.length !== Number(player.riichi)) return null;
    if (player.riichi) {
      const declarationIndex = player.river.findIndex(tile => tile.riichi);
      if (melds[player.seat].some(meld => relativeCaller(meld)) ||
          player.river.slice(declarationIndex + 1).some(tile => !tile.drawn)) return null;
    }
    for (const tile of player.river) {
      if (tile.called) calledInRivers.push(tile.code);
      else if (!consume(pool, tile.code)) return null;
    }
    for (const [index, publicMeld] of player.melds.entries()) {
      const tiles = publicMeldTiles(publicMeld);
      const meld = melds[player.seat][index];
      if (!tiles || ![3, 4].includes(tiles.length) || !sameTiles(tiles, meldTiles(meld))) return null;
      for (const code of tiles) if (!consume(pool, code)) return null;
      const called = calledTile(meld);
      if (called) calledInMelds.push(called);
      if (tiles.length === 4) kans++;
    }
  }
  if (!sameTiles(calledInRivers, calledInMelds)) return null;

  if (position.window === 'discard') {
    const last = players[position.player].river.at(-1);
    if (!last || last.called || last.code !== position.decision?.offered?.code) return null;
  }
  const replacements = kans - Number(position.window === 'kan');
  if (replacements < 0 || kans > 4) return null;
  if (position.events?.length &&
      position.events.filter(event => event.type === 'draw' && event.replacement).length !== replacements) return null;
  // A delayed indicator can be pending just after a replacement draw.
  if (position.dora.length !== replacements + 1 &&
      (position.dora.length !== replacements || position.window !== 'draw')) return null;
  const hiddenHands = players.filter(player => player.seat !== position.human)
    .reduce((sum, player) => sum + player.concealedCount, 0);
  const unknown = Object.values(pool).reduce((sum, count) => sum + count, 0);
  if (unknown !== hiddenHands + position.remaining + 14 - position.dora.length) return null;
  return { players, melds, pool, replacements };
}

function canonicalCounts(pool: Inventory): number[] {
  return KINDS.map(code => pool[code] + (/^[mps]5$/.test(code) ? pool[code[0] + '0'] : 0));
}

function takeGroup(available: number[], group: number[]): boolean {
  let taken = 0;
  for (const index of group) {
    if (available[index] <= 0) break;
    available[index]--;
    taken++;
  }
  if (taken === group.length) return true;
  for (let index = 0; index < taken; index++) available[group[index]]++;
  return false;
}

function proposeNormal(available: number[], meldCount: number, random: Random): number[] | null {
  const hand: number[] = [];
  const groups = 4 - meldCount;
  const missing = Math.floor(random() * (groups + 1));
  const pairLength = missing === groups ? 1 : 2;
  const pair = choose(KINDS.flatMap((_, index) => available[index] >= pairLength ? [index] : []), random);
  if (pair === undefined) return null;
  const pairTiles = Array<number>(pairLength).fill(pair);
  takeGroup(available, pairTiles);
  hand.push(...pairTiles);
  for (let part = 0; part < groups; part++) {
    const order = shuffle([...GROUPS], random);
    let group: number[] | undefined;
    for (const candidate of order) {
      if (part !== missing) {
        if (!takeGroup(available, candidate)) continue;
        group = candidate;
        break;
      }
      // Allow a virtual completing tile that might currently be exhausted
      // outside the standing hand. The core determines the legal shape wait.
      const omit = Math.floor(random() * 3);
      const incomplete = candidate.filter((_, index) => index !== omit);
      if (!takeGroup(available, incomplete)) continue;
      group = incomplete;
      break;
    }
    if (!group) return null;
    hand.push(...group);
  }
  return hand;
}

function proposePairs(available: number[], random: Random): number[] | null {
  const pairs = shuffle(KINDS.flatMap((_, i) => available[i] >= 2 ? [i] : []), random).slice(0, 6);
  if (pairs.length !== 6) return null;
  const single = choose(KINDS.flatMap((_, i) => available[i] && !pairs.includes(i) ? [i] : []), random);
  return single === undefined ? null : [...pairs.flatMap(index => [index, index]), single];
}

function proposeOrphans(available: number[], random: Random): number[] | null {
  const present = TERMINALS.filter(index => available[index] > 0);
  if (present.length === 13 && random() < 0.15) return present;
  if (present.length < 12) return null;
  const single = shuffle(present, random).slice(0, 12);
  const pair = choose(single.filter(index => available[index] >= 2), random);
  return pair === undefined ? null : [...single, pair];
}

function asPhysical(kinds: number[], pool: Inventory, random: Random): { codes: string[]; rest: Inventory } | null {
  const rest = { ...pool };
  const codes: string[] = [];
  for (const index of kinds) {
    const kind = KINDS[index];
    const red = kind[0] + '0';
    const redCount = /^[mps]5$/.test(kind) ? rest[red] : 0;
    const code = random() * (rest[kind] + redCount) < redCount ? red : kind;
    if (!consume(rest, code)) return null;
    codes.push(code);
  }
  return { codes, rest };
}

function tenpaiHand(pool: Inventory, melds: string[], random: Random) {
  const available = canonicalCounts(pool);
  for (let attempt = 0; attempt < 16; attempt++) {
    const formRoll = random();
    const kinds = !melds.length && formRoll < 0.003 ? proposeOrphans(available, random) :
      !melds.length && formRoll < 0.058 ? proposePairs(available, random) :
      proposeNormal([...available], melds.length, random);
    if (!kinds) continue;
    const candidate = asPhysical(kinds, pool, random);
    if (!candidate) continue;
    const hand = new Majiang.Shoupai(candidate.codes);
    hand._fulou = [...melds];
    if (Majiang.Util.xiangting(hand) === 0 && Majiang.Util.tingpai(hand)?.length) return candidate;
  }
  return null;
}

interface Token { code: string }
interface DrawConstraint {
  required?: Token;
  forbidden?: Token;
  kind?: string;
}

interface Witness {
  initialHands: World['hands'];
  eventDraws: Record<number, string>;
}

/** Undo the public history, accounting for distinct copies of identical tiles. */
function reconstruct(
  position: EstimatePosition,
  world: World,
  prepared: ProposalInput,
  random: Random,
): Witness | null {
  const events = position.events;
  if (!events?.length) return null;
  const hands = bySeat(seat => world.hands[seat].map(code => ({ code })));
  const melds = bySeat(seat => [...prepared.melds[seat]]);
  const riichi = bySeat(seat => prepared.players[seat].riichi);
  const constraints = bySeat<DrawConstraint | null>(() => null);
  const eventDraws: Record<number, string> = {};
  if (position.window === 'draw') {
    const drawnIndex = position.hand.findIndex(tile => tile.drawn);
    if (drawnIndex < 0) return null;
    constraints[position.human] = { required: hands[position.human][drawnIndex] };
  }
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.type === 'dora') continue;
    if (!SEATS.includes(event.seat)) return null;
    const seat = event.seat;
    const hand = hands[seat];
    if (event.type === 'discard') {
      const restored = { code: event.code };
      hand.push(restored);
      constraints[seat] = event.drawn ? { required: restored } : { forbidden: restored };
      if (event.riichi) riichi[seat] = false;
      continue;
    }
    if (event.type === 'meld' || event.type === 'kan') {
      const meldIndex = melds[seat].lastIndexOf(event.meld);
      if (meldIndex < 0) return null;
      if (isAddedKan(event.meld)) {
        melds[seat][meldIndex] = beforeAddedKan(event.meld);
        hand.push({ code: event.meld[0] + event.meld.at(-1) });
      } else {
        melds[seat].splice(meldIndex, 1);
        const contributed = meldTiles(event.meld);
        const called = calledTile(event.meld);
        if (called) contributed.splice(contributed.indexOf(called), 1);
        hand.push(...contributed.map(code => ({ code })));
      }
      constraints[seat] = riichi[seat] && event.type === 'kan'
        ? { kind: normalizeTile(meldTiles(event.meld)[0]) }
        : null;
      continue;
    }

    // A different physical copy of the same kind can have been drawn and
    // kept when a player visibly discards a tile from the standing hand.
    if (event.type !== 'draw') return null;
    const constraint = constraints[seat];
    const possible = hand.filter(tile =>
      (seat !== position.human || event.code === undefined || event.code === tile.code) &&
      (!constraint?.required || tile === constraint.required) &&
      (!constraint?.forbidden || tile !== constraint.forbidden) &&
      (!constraint?.kind || normalizeTile(tile.code) === constraint.kind));
    const drawn = choose(possible, random);
    if (!drawn) return null;
    eventDraws[index] = drawn.code;
    hand.splice(hand.indexOf(drawn), 1);
    constraints[seat] = null;
  }
  if (hands.some(hand => hand.length !== 13) || melds.some(meld => meld.length) || riichi.some(Boolean)) return null;
  const initialHands = bySeat(seat => hands[seat].map(tile => tile.code).sort());
  return { initialHands, eventDraws };
}

function handCodes(hand: Shoupai): string[] {
  const codes: string[] = [];
  for (const kind of KINDS) {
    const rank = Number(kind[1]);
    const suit = kind[0];
    const count = hand._bingpai[suit][rank];
    const reds = /^[mps]5$/.test(kind) ? hand._bingpai[suit][0] : 0;
    for (let i = 0; i < count; i++) codes.push(i < reds ? suit + '0' : kind);
  }
  return codes;
}

function sameRivers(observed: readonly Tile[], projected: readonly Tile[]): boolean {
  return observed.length === projected.length && observed.every((tile, index) => {
    const other = projected[index];
    return tile.code === other.code && Boolean(tile.called) === Boolean(other.called) &&
      Boolean(tile.drawn) === Boolean(other.drawn) && Boolean(tile.riichi) === Boolean(other.riichi);
  });
}

function mayCall(hand: Shoupai, meld: string, offered: string, remaining: number, kans: number): boolean {
  if (isKan(meld)) return (Majiang.Game.get_gang_mianzi(RULE, hand, offered, remaining, kans) ?? []).includes(meld);
  if (normalizeTile(meldTiles(meld)[0]) === normalizeTile(meldTiles(meld)[1])) {
    return (Majiang.Game.get_peng_mianzi(RULE, hand, offered, remaining) ?? []).includes(meld);
  }
  return (Majiang.Game.get_chi_mianzi(RULE, hand, offered, remaining) ?? []).includes(meld);
}

function lastWindow(move: Move | null): EstimatePosition['window'] | undefined {
  if (!move) return undefined;
  if (move.type === 'meld') return isKan(move.meld) ? undefined : 'after-call';
  return move.type;
}

/** Forward-check the witness with the same tile-hand and call rules as the match. */
function verifyHistory(position: EstimatePosition, world: World, prepared: ProposalInput, witness: Witness): boolean {
  const hands = bySeat(seat => new Majiang.Shoupai(witness.initialHands[seat]));
  const rivers = bySeat<Tile[]>(() => []);
  const byWind = (wind: number) => prepared.players.find(player => player.wind === wind)!.seat;
  const windOf = (seat: Seat) => prepared.players[seat].wind;
  const knownDora: string[] = [position.dora[0].code];
  let previous: Move | null = null;
  let remaining = 70;
  let kans = 0;
  let replacements = 0;
  for (const [index, event] of (position.events ?? []).entries()) {
    if (event.type === 'dora') {
      // Some projections include the initial public indicator in the stream.
      if (index === 0 && event.code === knownDora[0]) continue;
      if (knownDora.length > replacements) return false;
      knownDora.push(event.code);
      continue;
    }
    const seat = event.seat;
    const hand = hands[seat];
    switch (event.type) {
      case 'draw': {
        const expected = previous?.type === 'discard' ? byWind((windOf(previous.seat) + 1) % 4) :
          previous?.type === 'kan' || previous?.type === 'meld' && isKan(previous.meld) ? previous.seat :
            !previous ? byWind(0) : null;
        const isReplacement = previous?.type === 'kan' || previous?.type === 'meld' && isKan(previous.meld);
        if (seat !== expected || Boolean(event.replacement) !== Boolean(isReplacement) ||
            remaining === 0 || !witness.eventDraws[index]) return false;
        hand.zimo(witness.eventDraws[index]);
        remaining--;
        if (isReplacement) replacements++;
        break;
      }
      case 'discard': {
        if (!previous || previous.seat !== seat || previous.type !== 'draw' && previous.type !== 'meld') return false;
        const code = event.code + (event.drawn ? '_' : '');
        if (!(Majiang.Game.get_dapai(RULE, hand) ?? []).includes(code)) return false;
        if (event.riichi && (!Majiang.Game.allow_lizhi(RULE, hand, code, remaining, prepared.players[seat].score + 1000))) {
          return false;
        }
        hand.dapai(code + (event.riichi ? '*' : ''));
        rivers[seat].push({ id: '', code: event.code, drawn: event.drawn, riichi: event.riichi });
        break;
      }
      case 'meld': {
        if (previous?.type !== 'discard' || byWind((windOf(previous.seat) + relativeCaller(event.meld)) % 4) !== seat) return false;
        const direction = event.meld.match(/[+=-]/)?.[0];
        if (!direction || !mayCall(hand, event.meld, previous.code + direction, remaining, kans)) return false;
        rivers[previous.seat].at(-1)!.called = true;
        hand.fulou(event.meld);
        if (isKan(event.meld)) kans++;
        break;
      }
      case 'kan':
        if (previous?.type !== 'draw' || previous.seat !== seat ||
            !(Majiang.Game.get_gang_mianzi(RULE, hand, null, remaining, kans) ?? []).includes(event.meld)) return false;
        hand.gang(event.meld);
        kans++;
        break;
    }
    previous = event;
  }
  if (lastWindow(previous) !== position.window || previous?.seat !== position.player ||
      remaining !== position.remaining || replacements !== prepared.replacements ||
      knownDora.length !== position.dora.length || !knownDora.every((code, i) => code === position.dora[i].code)) return false;
  return SEATS.every(seat => sameTiles(handCodes(hands[seat]), world.hands[seat]) &&
    hands[seat]._fulou.join(',') === prepared.melds[seat].join(',') &&
    hands[seat].lizhi === prepared.players[seat].riichi &&
    sameRivers(prepared.players[seat].river, rivers[seat]));
}

function sampleHidden(position: EstimatePosition, prepared: ProposalInput, random: Random): World | null {
  let rest = { ...prepared.pool };
  const hands = bySeat<string[]>(() => []);
  hands[position.human] = position.hand.map(tile => tile.code);
  const riichi = prepared.players.filter(player => player.seat !== position.human && player.riichi);
  for (const player of shuffle(riichi, random)) {
    const sampled = tenpaiHand(rest, prepared.melds[player.seat], random);
    if (!sampled) return null;
    hands[player.seat] = sampled.codes;
    rest = sampled.rest;
  }
  const unknown = shuffle(Object.entries(rest).flatMap(([code, count]) =>
    Array<string>(count).fill(code)), random);
  for (const player of prepared.players) {
    if (player.seat === position.human || player.riichi) continue;
    hands[player.seat] = unknown.splice(0, player.concealedCount);
  }
  const dead = Array<string>(14);
  position.dora.forEach((tile, index) => { dead[4 - prepared.replacements + index] = tile.code; });
  for (let index = 0; index < dead.length; index++) {
    if (dead[index] === undefined) dead[index] = unknown.shift()!;
  }
  if (unknown.length !== position.remaining || dead.some(tile => !tile)) return null;
  return { hands, dead, live: unknown };
}

/**
 * Proposal: uniform physical shuffles outside observed riichi hands. For each
 * riichi seat propose a tenpai shape, then sample exact red/ordinary copies
 * from the remaining inventory. Validate a compatible history when supplied.
 * Equal-weight draws therefore target this proposal, not a human opponent's
 * posterior over hands conditional on their choices.
 */
export function sampleWorld(position: EstimatePosition, seed: number): World | null {
  try {
    const prepared = prepare(position);
    if (!prepared) return null;
    const random = makeRandom(seed);
    for (let attempt = 0; attempt < 24; attempt++) {
      const world = sampleHidden(position, prepared, random);
      if (!world) continue;
      if (!position.events?.length) return world;
      const witness = reconstruct(position, world, prepared, random);
      if (witness && verifyHistory(position, world, prepared, witness)) return { ...world, ...witness };
    }
  } catch {
    // A rejected world has no numerical weight in the eventual paired batch.
    return null;
  }
  return null;
}
