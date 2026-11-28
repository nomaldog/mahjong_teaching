import Majiang, { type Shoupai } from '@kobalab/majiang-core';
import type { Action } from '../engine/types';
import { normalizeTile } from './risk';
import type { CallShape, CoachObservation, DiscardShape, RonOption, Shape } from './types';

const SUITS = ['m', 'p', 's', 'z'] as const;
const TILE_CODES = SUITS.flatMap(suit => Array.from({ length: suit === 'z' ? 7 : 9 }, (_, i) => suit + (i + 1)));
const HONOR_NAMES = ['東', '南', '西', '北', '白', '發', '中'];
const RULE = Majiang.rule({ 'クイタンあり': true, '喰い替え許可レベル': 0, '連風牌は2符': false, '切り上げ満貫あり': false });

type Visibility = Record<string, number>;
type Evaluator = (hand: Shoupai) => number;

const parseMeld = (code: string) => [...code.slice(1)].filter(n => /[0-9]/.test(n)).map(n => code[0] + n);
const isTerminalOrHonor = (tile: string) => tile.startsWith('z') || /[19]$/.test(tile);
type OwnShape = Pick<CoachObservation, 'human' | 'players' | 'hand' | 'decision'>;
const ownPlayer = (view: Pick<OwnShape, 'human' | 'players'>) => view.players.find(p => p.seat === view.human);

function fromObservation(view: OwnShape, except?: string): Shoupai {
  const hand = new Majiang.Shoupai(view.hand.filter(tile => tile.id !== except).map(tile => tile.code));
  const own = ownPlayer(view);
  // Engine-facing notation retains the red tile, caller direction and type of kan.
  hand._fulou = [...(own?.meldCodes ?? own?.melds.flatMap(meld => {
    if (!meld.length) return [];
    return [meld[0].code[0] + meld.map(tile => tile.code[1] + (tile.called ? '-' : '')).join('')];
  }) ?? [])];
  hand._zimo = except == null ? view.hand.find(t => t.drawn)?.code ?? null : null;
  return hand;
}

/** A draw needs a discard to reach its next resting shape. Use only legal discards,
 * even after a call (kuikae) or when already in riichi (forced tsumogiri). */
export function tenpaiDistance(view: OwnShape, selectedId?: string): { distance: number; preview: boolean } | null {
  const own = ownPlayer(view);
  const count = view.hand.length + 3 * (own?.meldCodes?.length ?? own?.melds.length ?? 0);
  if (count !== 13 && count !== 14) return null;
  const actions = view.decision?.actions ?? [];
  const discards = actions.filter(action => action.kind === 'discard' || action.kind === 'riichi');
  const selected = count === 14 && selectedId ? discards.find(action => action.id === selectedId) : null;
  if (selected?.tileId && view.hand.some(tile => tile.id === selected.tileId)) {
    return { distance: Majiang.Util.xiangting(fromObservation(view, selected.tileId)), preview: true };
  }
  if (actions.some(action => action.kind === 'tsumo')) return { distance: -1, preview: false };

  const options = new Map<string, string>();
  if (count === 14 && discards.length) {
    const tileIds = new Set(discards.map(action => action.tileId));
    for (const tile of view.hand) if (tileIds.has(tile.id)) options.set(normalizeTile(tile.code), tile.id);
  }
  const distance = options.size === 0 ? Majiang.Util.xiangting(fromObservation(view)) :
    Math.min(...Array.from(options.values(), id => Majiang.Util.xiangting(fromObservation(view, id))));
  return { distance, preview: false };
}

/** One shape decomposition. The numeric shanten/ukeire comes from the core, not these illustrative groups. */
function describeBlocks(hand: Shoupai, form: Shape['form']): string[][] {
  const counts = TILE_CODES.map(tile => hand._bingpai[tile[0]][Number(tile[1])]);
  if (form !== 'normal') {
    const pairs: string[][] = [];
    const singles: string[][] = [];
    counts.forEach((count, i) => {
      const code = TILE_CODES[i];
      const pair = count >= 2 && (form === 'pairs' || isTerminalOrHonor(code));
      if (pair) pairs.push([code, code]);
      for (let n = pair ? 2 : 0; n < count; n++) singles.push([code]);
    });
    return withRedFives(hand, [...pairs, ...singles]);
  }

  const opened = hand._fulou.map(parseMeld);
  const complete: string[][] = [];
  const incomplete: string[][] = [];
  const singles: string[][] = [];
  let head: string[] | null = null;
  let best: { shanten: number; complete: number; head: number; blocks: string[][] } | undefined;
  const capacity = Math.max(0, 4 - opened.length);

  const visit = (start = 0) => {
    let i = start;
    while (i < counts.length && counts[i] === 0) i++;
    if (i === counts.length) {
      const n = opened.length + complete.length;
      const shanten = 8 - 2 * n - Math.min(incomplete.length, 4 - n) - Number(!!head);
      const pair = Number(!!head);
      if (!best || shanten < best.shanten ||
          (shanten === best.shanten && (
            complete.length > best.complete || (complete.length === best.complete && pair > best.head)
          ))) {
        best = { shanten, complete: complete.length, head: pair, blocks: [
          ...complete, ...(head ? [head] : []), ...incomplete, ...singles,
        ] };
      }
      return;
    }

    const tile = TILE_CODES[i];
    const rank = Number(tile[1]);
    const suited = tile[0] !== 'z';
    const tryGroup = (indices: number[], target: string[][]) => {
      for (const j of indices) counts[j]--;
      target.push(indices.map(j => TILE_CODES[j]));
      visit(i);
      target.pop();
      for (const j of indices) counts[j]++;
    };

    if (complete.length < capacity) {
      if (counts[i] >= 3) tryGroup([i, i, i], complete);
      if (suited && rank <= 7 && counts[i + 1] && counts[i + 2]) tryGroup([i, i + 1, i + 2], complete);
    }
    if (!head && counts[i] >= 2) {
      counts[i] -= 2;
      head = [tile, tile];
      visit(i);
      head = null;
      counts[i] += 2;
    }
    if (incomplete.length < capacity) {
      if (counts[i] >= 2) tryGroup([i, i], incomplete);
      if (suited && rank <= 8 && counts[i + 1]) tryGroup([i, i + 1], incomplete);
      if (suited && rank <= 7 && counts[i + 2]) tryGroup([i, i + 2], incomplete);
    }
    tryGroup([i], singles);
  };

  visit();
  return [...opened, ...withRedFives(hand, best?.blocks ?? [])];
}

function withRedFives(hand: Shoupai, blocks: string[][]): string[][] {
  const reds = { m: hand._bingpai.m[0], p: hand._bingpai.p[0], s: hand._bingpai.s[0] };
  return blocks.map(block => block.map(code => {
    const suit = code[0] as keyof typeof reds;
    if (code[1] === '5' && reds[suit] > 0) {
      reds[suit]--;
      return suit + '0';
    }
    return code;
  }));
}

function withIllustration(shape: Shape, hand: Shoupai): Shape {
  let blocks: string[][] | undefined;
  return {
    ...shape,
    // The shape/danger summary does not need a block drawing for every action.
    get blocks() { return blocks ??= describeBlocks(hand, shape.form); },
  };
}

function measure(hand: Shoupai, visibility: Visibility, withBlocks = true): Shape {
  const forms: [Shape['form'], Evaluator][] = [
    ['normal', Majiang.Util.xiangting_yiban],
    ['pairs', Majiang.Util.xiangting_qidui],
    ['orphans', Majiang.Util.xiangting_guoshi],
  ];
  let form: Shape['form'] = 'normal';
  let shanten = Infinity;
  for (const [route, evaluate] of forms) {
    const distance = evaluate(hand);
    if (distance < shanten) {
      shanten = distance;
      form = route;
    }
  }
  // Default evaluator follows the best of all three routes. Retain even a
  // dead wait so shape tenpai is distinct from having reachable winning tiles.
  const waits = (Majiang.Util.tingpai(hand) ?? []).map(code => ({
    code,
    remaining: Math.max(0, 4 - (visibility[code] ?? 0)),
  }));
  const shape: Shape = { shanten, form, waits, total: waits.reduce((sum, tile) => sum + tile.remaining, 0) };
  return withBlocks ? withIllustration(shape, hand) : shape;
}

function visibleRedFives(view: CoachObservation) {
  const red = new Set<string>();
  const add = ({ code }: { code: string }) => { if (/^[mps]0$/.test(code)) red.add(code); };
  view.hand.forEach(add);
  view.dora.forEach(add);
  view.players.forEach(player => {
    player.river.forEach(tile => { if (!tile.called) add(tile); });
    player.melds.forEach(meld => meld.forEach(tile => {
      if (player.seat === view.human || !tile.concealed) add(tile);
    }));
  });
  return red;
}

function possibleWinningCodes(shape: Shape, visibleReds: Set<string>): string[] {
  return shape.waits.flatMap(({ code, remaining }) => {
    if (!remaining) return [];
    if (!/^[mps]5$/.test(code)) return [code];
    const red = code[0] + '0';
    const redRemaining = Number(!visibleReds.has(red));
    return [...(remaining > redRemaining ? [code] : []), ...(redRemaining ? [red] : [])];
  });
}

function canBeFuriten(view: CoachObservation, shape: Shape, discard?: string) {
  const own = ownPlayer(view);
  const discarded = new Set(own?.river.map(tile => normalizeTile(tile.code)) ?? []);
  if (discard) discarded.add(normalizeTile(discard));
  // Temporary furiten before a non-riichi turn ends at the next draw; any
  // change of wait from the impending discard is evaluated from the resulting hand.
  const inherited = view.ronRestricted && (own?.riichi || discard == null);
  return Boolean(inherited || shape.waits.some(tile => discarded.has(tile.code)));
}

function ronOptions(view: CoachObservation, hand: Shoupai, codes: string[], riichi: boolean, furiten: boolean): RonOption[] {
  const param = Majiang.Util.hule_param({
    rule: RULE,
    zhuangfeng: view.roundWind,
    menfeng: ownPlayer(view)?.wind ?? 1,
    lizhi: riichi ? 1 : 0,
    baopai: view.dora.map(tile => tile.code),
  });
  return codes.map(code => {
    const result = Majiang.Util.hule(hand, code + '-', param);
    const items = Array.isArray(result?.hupai) ? result.hupai as { name: string }[] : [];
    const points = typeof result?.defen === 'number' && result.defen > 0 && !furiten ? result.defen : null;
    return { code, yaku: items.map(item => item.name), points };
  });
}

export function analyzeDiscardShapes(view: CoachObservation, visibility: Visibility): DiscardShape[] {
  const actions = view.decision?.actions.filter(action => action.kind === 'discard' || action.kind === 'riichi') ?? [];
  if (!actions.length) return [];
  const hand = fromObservation(view);
  const reds = visibleRedFives(view);
  const riichiIds = new Set(actions.filter(action => action.kind === 'riichi').map(action => action.tileId));
  const riichiCodes = new Set(view.hand.filter(tile => riichiIds.has(tile.id)).map(tile => tile.code));
  const alreadyRiichi = Boolean(ownPlayer(view)?.riichi);
  const cached = new Map<string, Omit<DiscardShape, 'action' | 'code' | 'drawn'>>();
  return actions.flatMap(action => {
    const tile = view.hand.find(tile => tile.id === action.tileId);
    if (!tile) return [];
    let analyzed = cached.get(tile.code);
    if (!analyzed) {
      const next = hand.clone().dapai(tile.code, false);
      const shape = measure(next, visibility);
      analyzed = { shape };
      if (shape.shanten === 0) {
        const codes = possibleWinningCodes(shape, reds);
        const furiten = canBeFuriten(view, shape, tile.code);
        const ron = ronOptions(view, next, codes, alreadyRiichi, furiten);
        analyzed = {
          shape, ron, furiten,
          ...(riichiCodes.has(tile.code) ? {
            comparison: { dama: ron, riichi: ronOptions(view, next, codes, true, furiten), furiten, deposit: 1000 },
          } : {}),
        };
      }
      cached.set(tile.code, analyzed);
    }
    return [{ action, code: tile.code, drawn: Boolean(tile.drawn), ...analyzed }];
  });
}

function potentialYaku(view: CoachObservation, hand: Shoupai, shape: Shape, reds: Set<string>, discard?: string): string[] {
  if (shape.shanten === 0) {
    const score = ronOptions(view, hand, possibleWinningCodes(shape, reds), Boolean(ownPlayer(view)?.riichi), canBeFuriten(view, shape, discard));
    const exact = [...new Set(score.flatMap(option => option.yaku))].filter(yaku => !/ドラ/.test(yaku));
    if (exact.length) return exact;
  }
  const honor = hand._bingpai.z;
  const codes = hand._fulou.flatMap(parseMeld);
  const plausible: string[] = [];
  for (let rank = 1; rank <= 7; rank++) {
    const isYaku = rank >= 5 || rank === view.roundWind + 1 || rank === (ownPlayer(view)?.wind ?? 1) + 1;
    if (isYaku && (honor[rank] >= 3 || codes.filter(code => code === 'z' + rank).length >= 3)) {
      plausible.push('役牌 ' + HONOR_NAMES[rank - 1]);
    }
  }
  const holdsYaojiu = TILE_CODES.some(code =>
    isTerminalOrHonor(code) && hand._bingpai[code[0]][Number(code[1])] > 0);
  if (!holdsYaojiu && !codes.some(isTerminalOrHonor)) plausible.push('断么九候補');
  return plausible;
}

function passResult(view: CoachObservation, action: Action, hand: Shoupai, visibility: Visibility, reds: Set<string>): CallShape {
  const shape = measure(hand, visibility);
  return {
    action, shape, yaku: potentialYaku(view, hand, shape, reds),
    notes: view.decision?.actions.some(candidate => candidate.kind === 'ron')
      ? [ownPlayer(view)?.riichi ? 'ロンを見送ると局が終わるまでロンできません。' : 'ロンを見送ると同巡フリテンになります。']
      : ['手牌・副露を変えずに進みます。'],
  };
}

function callResult(view: CoachObservation, action: Action, before: Shoupai, visibility: Visibility, reds: Set<string>): CallShape {
  const hand = before.clone();
  const meld = action.meld;
  if (!meld) return { action, shape: null, yaku: [], notes: ['鳴きの面子を確認できません。'] };
  if (action.kind === 'kan') {
    if (view.decision?.offered) hand.fulou(meld);
    else hand.gang(meld);
    const shape = measure(hand, visibility);
    const kind = view.decision?.offered ? '大明槓' : /[+=-]/.test(meld) ? '加槓' : '暗槓';
    return { action, shape, yaku: potentialYaku(view, hand, shape, reds),
      notes: [kind + '。嶺上牌と新しいドラ表示牌は未確定です。', '向聴と有効牌は嶺上ツモの前の形です。'] };
  }

  hand.fulou(meld);
  const options = (hand.get_dapai(true) ?? []).map(code => {
    const next = hand.clone().dapai(code);
    return { code, next, shanten: Majiang.Util.xiangting(next) };
  });
  const minimum = Math.min(...options.map(option => option.shanten));
  const best = options.filter(option => option.shanten === minimum)
    .map(option => ({ ...option, shape: measure(option.next, visibility, false) }))
    .sort((a, b) => b.shape.total - a.shape.total)[0];
  if (!best) return { action, shape: null, yaku: [], notes: ['鳴いた直後に選べる打牌がありません。'] };
  const shape = withIllustration(best.shape, best.next);
  const yaku = potentialYaku(view, best.next, shape, reds, best.code);
  return {
    action, shape, afterDiscard: best.code, yaku,
    notes: [
      '喰い替え禁止を適用した打牌候補のうち、向聴数・有効牌を優先した例です。',
      ...(yaku.length ? ['役はその後の手組みと和了牌で変わります。'] : ['この形で役は未確定です。ドラだけでは和了できません。']),
    ],
  };
}

export function analyzeCallShapes(view: CoachObservation, visibility: Visibility): CallShape[] {
  const actions = view.decision?.actions.filter(action =>
    action.kind === 'chi' || action.kind === 'pon' || action.kind === 'kan' || action.kind === 'pass') ?? [];
  if (!actions.length) return [];
  const hand = fromObservation(view);
  const reds = visibleRedFives(view);
  return actions.map(action => action.kind === 'pass'
    ? passResult(view, action, hand, visibility, reds)
    : callResult(view, action, hand, visibility, reds));
}
