import Majiang, { type CoreReply, type Game, type Shan } from '@kobalab/majiang-core';
import { SimplePlayer } from '../engine/cpu';
import { jantamaRule } from '../engine/game';
import type { PlayerView, Seat } from '../engine/types';
import type { Candidate, EstimatePosition, Outcome, PublicEvent, World } from './types';

/** All seats use this same policy, independent of the selected live difficulty. */
export const ROLLOUT_POLICY = 'simple-intermediate-v1';

const SEATS = [0, 1, 2, 3] as const;
const TILE = /^[mps][0-9]$|^z[1-7]$/;
type CoreDraw = { l: number; p: string };
type CoreMeld = { l: number; m: string };
type CoreSettlement = { fenpei: number[] };
type CoreWin = CoreSettlement & { l: number; baojia: number | null };
type CoreDrawSettlement = CoreSettlement & { name: string };

const invariant = (valid: unknown) => {
  if (!valid) throw new Error('The proposed history and the public position do not match');
};
const same = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && [...left].sort().join(' ') === [...right].sort().join(' ');

function prepareWall(position: EstimatePosition, world: World, seatByWind: readonly Seat[], rule: ReturnType<typeof jantamaRule>) {
  const startingHands = world.initialHands!;
  invariant(startingHands.length === 4 && startingHands.every(hand => hand.length === 13));
  const normal: string[] = [];
  const replacement: string[] = [];
  for (const [index, event] of position.events!.entries()) {
    if (event.type !== 'draw') continue;
    const tile = event.code ?? world.eventDraws?.[index];
    invariant(tile && TILE.test(tile) && (event.seat === position.human || event.code === undefined));
    (event.replacement ? replacement : normal).push(tile!);
  }
  invariant(replacement.length <= 4 && normal.length + replacement.length + position.remaining === 70);
  // Core pops the live wall from the back and shifts the next rinshan from
  // the front. Current dead tiles already include the former live-wall end
  // tiles retired by past kans. Re-insert sampled past draws before replay.
  const deck = [
    ...replacement, ...world.dead, ...[...world.live].reverse(), ...normal.reverse(),
    ...seatByWind.flatMap(seat => startingHands[seat]).reverse(),
  ];
  invariant(deck.length === 136 && deck.every(code => TILE.test(code)));
  const counts = new Map<string, number>();
  for (const code of deck) counts.set(code, (counts.get(code) ?? 0) + 1);
  for (const suit of ['m', 'p', 's']) {
    for (let rank = 0; rank <= 9; rank++) {
      invariant(counts.get(suit + rank) === (rank === 0 ? 1 : rank === 5 ? 3 : 4));
    }
  }
  for (let rank = 1; rank <= 7; rank++) invariant(counts.get('z' + rank) === 4);
  // Avoid sampling the core's default unseeded wall; only the provided world
  // initializes these documented core slots.
  const wall = Object.create(Majiang.Shan.prototype) as Shan;
  wall._rule = rule;
  wall._pai = deck;
  wall._baopai = [deck[4]];
  wall._fubaopai = [deck[9]];
  wall._weikaigang = false;
  wall._closed = false;
  return wall;
}

function beforeRoundFinances(position: EstimatePosition, players: PlayerView[]) {
  const offeredRiichi = position.window === 'discard' && players[position.player].river.at(-1)?.riichi;
  const paid = players.map(player => player.riichi && !(offeredRiichi && player.seat === position.player));
  const sticks = position.sticks - paid.filter(Boolean).length;
  const scores = players.map((player, index) => player.score + (paid[index] ? 1000 : 0));
  invariant(sticks >= 0);
  return { scores, sticks };
}

function coreDiscard(event: Extract<PublicEvent, { type: 'discard' }>): string {
  return event.code + (event.drawn ? '_' : '') + (event.riichi ? '*' : '');
}

function forceHistoryReply(game: Game, next: PublicEvent, windOf: (seat: Seat) => Seat) {
  const wind = game.model.lunban;
  game._reply = SEATS.map(() => ({}));
  switch (game._status) {
    case 'qipai':
      invariant(next.type === 'draw' && !next.replacement && windOf(next.seat) === 0);
      break;
    case 'zimo':
    case 'gangzimo':
    case 'fulou': {
      // An open kan produces its replacement draw without a discard reply.
      if (game._status === 'fulou' && next.type === 'draw' && next.replacement) break;
      invariant(next.type === 'discard' || next.type === 'kan');
      if (next.type === 'discard' || next.type === 'kan') {
        invariant(windOf(next.seat) === wind);
        const reply = next.type === 'discard'
          ? { dapai: coreDiscard(next) }
          : { gang: next.meld };
        if (reply.dapai) {
          const tile = reply.dapai.replace(/\*$/, '');
          invariant(game.get_dapai().includes(tile) && (next.type !== 'discard' || !next.riichi || game.allow_lizhi(tile)));
        } else if (reply.gang) {
          invariant(game.get_gang_mianzi()?.includes(reply.gang));
        }
        game._reply[next.seat] = reply;
      }
      break;
    }
    case 'dapai':
      invariant(next.type === 'draw' || next.type === 'meld');
      if (next.type === 'meld') game._reply[next.seat] = { fulou: next.meld };
      break;
    case 'gang':
      invariant(next.type === 'draw' && next.replacement);
      break;
    default:
      throw new Error('This position already ended in the proposed world');
  }
}

function repliesAtPosition(game: Game, players: SimplePlayer[], last: Exclude<PublicEvent, { type: 'dora' }>, windOf: (seat: Seat) => Seat) {
  for (const seat of SEATS) {
    const cpu = players[seat];
    const restrictedAfterObserving = cpu._neng_rong;
    cpu._neng_rong = Boolean(game._neng_rong[windOf(seat)]);
    cpu._callback = reply => { game._reply[seat] = reply ?? {}; };
    const wind = windOf(last.seat);
    if (last.type === 'draw') cpu.action_zimo({ l: wind, p: '' }, last.replacement);
    if (last.type === 'discard') cpu.action_dapai({ l: wind, p: coreDiscard(last) });
    if (last.type === 'meld') cpu.action_fulou({ l: wind, m: last.meld });
    if (last.type === 'kan') cpu.action_gang({ l: wind, m: last.meld });
    cpu._neng_rong = restrictedAfterObserving;
  }
}

function candidateReply(game: Game, position: EstimatePosition, candidate: Candidate, wind: Seat): CoreReply {
  const action = position.decision!.actions.find(action => action.id === candidate.action.id);
  invariant(action && action.kind === candidate.action.kind);
  if (!action) throw new Error('Candidate is no longer legal');
  const own = game.model.shoupai[wind];
  switch (action.kind) {
    case 'discard':
    case 'riichi': {
      const tile = position.hand.find(tile => tile.id === action.tileId);
      invariant(tile && (position.window === 'draw' || position.window === 'after-call'));
      const discard = tile!.code + (tile!.drawn ? '_' : '');
      invariant(game.get_dapai().includes(discard));
      if (action.kind === 'riichi') invariant(game.allow_lizhi(discard));
      return { dapai: discard + (action.kind === 'riichi' ? '*' : '') };
    }
    case 'chi':
    case 'pon':
    case 'kan': {
      const meld = action.meld;
      invariant(meld);
      if (position.window === 'discard') {
        const options = action.kind === 'chi' ? game.get_chi_mianzi(wind)
          : action.kind === 'pon' ? game.get_peng_mianzi(wind) : game.get_gang_mianzi(wind);
        invariant(options?.includes(meld!));
        if (candidate.afterDiscard != null) {
          invariant(action.kind !== 'kan'
            && Majiang.Game.get_dapai(jantamaRule(), own.clone().fulou(meld!))?.includes(candidate.afterDiscard));
        }
        return { fulou: meld };
      }
      invariant(action.kind === 'kan' && position.window === 'draw' && game.get_gang_mianzi()?.includes(meld!));
      return { gang: meld };
    }
    case 'pass':
      invariant(position.window === 'discard' || position.window === 'kan');
      return {};
    case 'ron':
      invariant((position.window === 'discard' || position.window === 'kan') && game.allow_hule(wind));
      return { hule: '-' };
    case 'tsumo':
      invariant(position.window === 'draw' && game.allow_hule());
      return { hule: '-' };
    case 'abort':
      invariant(position.window === 'draw' && game.allow_pingju());
      return { daopai: '-' };
  }
}

/**
 * Replays a sampled *possible* history with the same core as live play,
 * checking every public event and the current observed state. Changes the
 * first decision, then uses one fixed CPU policy on each own-seat observation.
 * Only settlements reached by the core count; no fallback estimates.
 */
export function simulate(position: EstimatePosition, world: World, candidate: Candidate): Outcome | null {
  try {
    const { events, decision, human } = position;
    if (!events?.length || !decision || decision.seat !== human || !world.initialHands) return null;
    const snapshots = SEATS.map(seat => position.players.find(player => player.seat === seat)!);
    invariant(snapshots.every(Boolean) && world.dead.length === 14 && world.live.length === position.remaining);
    invariant(position.round >= 1 && position.round <= 4 && position.remaining >= 0);
    const seatByWind = SEATS.map(wind => snapshots.find(player => player.wind === wind)?.seat!);
    invariant(new Set(seatByWind).size === 4 && seatByWind.every(seat => SEATS.includes(seat)));
    const windOf = (seat: Seat) => snapshots[seat].wind;
    const humanWind = windOf(human);
    const { scores, sticks } = beforeRoundFinances(position, snapshots);
    const rule = jantamaRule();
    const wall = prepareWall(position, world, seatByWind, rule);
    const cpus = SEATS.map(() => {
      const cpu = new SimplePlayer();
      cpu.difficulty = 'intermediate';
      return cpu;
    });
    let playback = true;
    let finish = false;
    let win = false;
    let dealIn = false;
    let gain = 0;
    let loss = 0;
    let riichiPaid = 0;
    const recordTransfer = (points: number) => {
      invariant(Number.isSafeInteger(points));
      if (points > 0) gain += points;
      else loss -= points;
    };
    const immediateRon: Seat[] = [];
    let directChance: 'not-yet' | 'open' | 'closed' = 'not-yet';
    const initialKind = candidate.action.kind;
    let followUp = candidate.afterDiscard;
    let chosenMeld: string | undefined;

    const game = new Majiang.Game(cpus.map((cpu, seat) => ({
      action(message, callback) {
        if (playback || !callback) {
          cpu.action(message);
          callback?.({});
          return;
        }
        cpu.action(message, reply => {
          // An overriding win/call may prevent the intended meld from happening;
          // only force the follow-up when this exact call actually takes effect.
          const call = message.fulou as CoreMeld | undefined;
          if (followUp && seat === human && call?.l === windOf(human) && call?.m === chosenMeld) {
            invariant(Majiang.Game.get_dapai(rule, cpu.shoupai)?.includes(followUp));
            callback({ dapai: followUp });
            followUp = undefined;
          } else {
            callback(reply);
          }
        });
      },
    })), undefined, rule, '仮想局');
    game._sync = true;
    const startRound = game.qipai.bind(game);
    game.qipai = shan => { if (!finish) startRound(shan); };
    const settle = game.last.bind(game);
    game.last = () => {
      invariant(!playback);
      finish = true;
      const before = game.model.defen[human];
      settle();
      // The core can award unused table deposits when this hand ends the match.
      const remnant = game.model.defen[human] - before;
      invariant(!remnant || (game._status === 'jieju' && remnant === 1000 * game.model.lizhibang));
      recordTransfer(remnant);
    };

    let cursor = 0;
    const baseAdd = game.add_paipu.bind(game);
    game.add_paipu = entry => {
      baseAdd(entry);
      if (entry.qipai) {
        invariant(playback && (entry.qipai as { baopai: string }).baopai === position.dora[0]?.code);
        return;
      }
      const draw = (entry.zimo ?? entry.gangzimo) as CoreDraw | undefined;
      const discard = entry.dapai as CoreDraw | undefined;
      const meld = (entry.fulou ?? entry.gang) as CoreMeld | undefined;
      const dora = entry.kaigang as { baopai: string } | undefined;
      if (playback) {
        const current = events[cursor];
        invariant(current);
        if (draw) invariant(current.type === 'draw' && current.seat === seatByWind[draw.l]
          && Boolean(current.replacement) === Boolean(entry.gangzimo)
          && draw.p === (current.code ?? world.eventDraws?.[cursor]));
        else if (discard) invariant(current.type === 'discard'
          && current.seat === seatByWind[discard.l] && discard.p === coreDiscard(current));
        else if (meld) invariant(current.type === (entry.fulou ? 'meld' : 'kan')
          && current.seat === seatByWind[meld.l] && current.meld === meld.m);
        else if (dora) invariant(current.type === 'dora' && current.code === dora.baopai);
        else invariant(false);
        cursor++;
      } else {
        if (draw || meld || discard) {
          if (directChance === 'open') directChance = 'closed';
          if (directChance === 'not-yet') {
            if (discard?.l === windOf(human)
                && (initialKind === 'discard' || initialKind === 'riichi' || initialKind === 'chi' || initialKind === 'pon')) {
              directChance = 'open';
            } else if (entry.gang && meld?.l === windOf(human) && initialKind === 'kan') {
              directChance = 'open';
            } else if (!(entry.fulou && meld?.l === windOf(human)
                && (initialKind === 'chi' || initialKind === 'pon') && meld?.m === chosenMeld)) {
              directChance = 'closed';
            }
          }
        }
        const won = entry.hule as CoreWin | undefined;
        const drawn = entry.pingju as CoreDrawSettlement | undefined;
        if (drawn?.name === '流し満貫') {
          // Core emits one combined transfer for all nagashi qualifiers. A
          // player can receive their own and pay another's in the same draw.
          let net = 0;
          for (const winner of SEATS) {
            if (!game.model.he[winner]._pai.every(tile => !/[+=-]$/.test(tile) && /^(z|[mps][19])/.test(tile))) continue;
            const points = winner === humanWind ? (winner === 0 ? 12_000 : 8_000)
              : (winner === 0 || humanWind === 0 ? -4_000 : -2_000);
            recordTransfer(points);
            net += points;
          }
          invariant(net === drawn.fenpei[humanWind]);
        } else if (won || drawn) {
          recordTransfer((won ?? drawn)!.fenpei[humanWind]);
        }
        if (won) {
          if (seatByWind[won.l] === human) win = true;
          if (won.baojia != null && seatByWind[won.baojia] === human) {
            dealIn = true;
            if (directChance === 'open') immediateRon.push(seatByWind[won.l]);
          }
        }
      }
    };

    const dealer = seatByWind[0];
    const roundIndex = position.round - 1;
    game.kaiju((dealer + 4 - roundIndex) % 4);
    game.model.jushu = roundIndex;
    game.model.zhuangfeng = position.roundWind;
    game.model.changbang = position.honba;
    game.model.lizhibang = sticks;
    game.model.defen = scores;
    game._max_jushu = position.roundWind ? 4 + roundIndex : 3;
    game.qipai(wall);

    while (cursor < events.length) {
      // Dora revelations are consequences emitted with the relevant draw or discard,
      // rather than a separate choice made by the person or CPU.
      let nextIndex = cursor;
      while (events[nextIndex]?.type === 'dora') nextIndex++;
      const next = events[nextIndex];
      invariant(next);
      const before = cursor;
      forceHistoryReply(game, next!, windOf);
      game.next();
      invariant(cursor > before);
    }
    const status = position.window === 'draw' ? ['zimo', 'gangzimo']
      : position.window === 'after-call' ? ['fulou'] : [position.window === 'kan' ? 'gang' : 'dapai'];
    invariant(status.includes(game._status) && seatByWind[game.model.lunban] === position.player);
    invariant(game.model.lizhibang === position.sticks && game.model.shan?.paishu === position.remaining);
    invariant(game.model.defen.every((score, seat) => score === snapshots[seat].score));
    invariant(game.model.shan?.baopai.join(' ') === position.dora.map(tile => tile.code).join(' '));
    invariant(game.model.shan?._pai.join(' ') === [...world.dead, ...[...world.live].reverse()].join(' '));
    for (const seat of SEATS) {
      const hand = game.model.shoupai[windOf(seat)];
      const expected = snapshots[seat];
      const actual = (hand.toString().split(',')[0].match(/[mpsz][0-9]+/g) ?? [])
        .flatMap(group => [...group.slice(1)].map(rank => group[0] + rank));
      invariant(hand.lizhi === expected.riichi && actual.length === expected.concealedCount && same(actual, world.hands[seat]));
      if (seat === human) invariant(same(actual, position.hand.map(tile => tile.code)));
      if (expected.meldCodes) invariant(hand._fulou.join(' ') === expected.meldCodes.join(' '));
      invariant(game.model.he[windOf(seat)]._pai.map(value => value.replace(/[+=-]$/, ''))
        .join(' ') === expected.river.map(tile => tile.code + (tile.drawn ? '_' : '') + (tile.riichi ? '*' : '')).join(' '));
    }

    const last = [...events].reverse().find(event => event.type !== 'dora') as Exclude<PublicEvent, { type: 'dora' }>;
    invariant(last);
    if (position.window === 'discard' || position.window === 'kan') {
      invariant(game.allow_hule(windOf(human)) === decision.actions.some(action => action.kind === 'ron'));
    }
    // The human's actual choice must be legal also in a virtual branch. In a
    // sampled opponent's discard/kan window, the offer itself is public.
    const reply = candidateReply(game, position, candidate, windOf(human));
    chosenMeld = reply.fulou;
    repliesAtPosition(game, cpus, last, windOf);
    game._reply[human] = reply;
    playback = false;
    for (let step = 0; !finish && step < 700; step++) {
      const ownDiscardPending = game._status === 'dapai' && game.model.lunban === humanWind;
      const before = game.model.defen[human];
      game.next();
      if (ownDiscardPending) {
        // A declaration discard only costs a stick if it survives the ron
        // window. Its acceptance precedes a separate settlement reply.
        const paid = before - game.model.defen[human];
        invariant(paid === 0 || paid === 1_000);
        riichiPaid += paid;
        recordTransfer(-paid);
      }
    }
    if (!finish) return null;
    const beforeTotal = snapshots.reduce((sum, player) => sum + player.score, position.sticks * 1000);
    // Core allocates carried sticks to first place in jieju, but keeps the
    // original count on its internal model. Do not count them twice.
    const afterTotal = game.model.defen.reduce((sum, points) => sum + points,
      game._status === 'jieju' ? 0 : game.model.lizhibang * 1000);
    invariant(beforeTotal === afterTotal);
    const delta = game.model.defen[human] - snapshots[human].score;
    invariant(gain - loss === delta);
    return { delta, gain, loss, riichiPaid, won: win, dealtIn: dealIn, immediateRon };
  } catch {
    // The worker may try another independently proposed history. Such a
    // failure is counted as a rejected whole world, not a zero-point result.
    return null;
  }
}
