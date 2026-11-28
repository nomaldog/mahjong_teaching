import Majiang, { type CoreReply, type Shoupai } from '@kobalab/majiang-core';

import type { ActionKind, Difficulty } from './types';

export interface CorePromptOption {
  kind: ActionKind;
  reply: CoreReply;
  tile?: string;
  meld?: string;
}

export interface CorePrompt {
  status: 'zimo' | 'dapai' | 'fulou' | 'gang';
  offered?: string;
  fromWind?: number;
  options: CorePromptOption[];
}

interface ZimoMessage {
  l: number;
  p: string;
}

interface DapaiMessage {
  l: number;
  p: string;
}

interface FulouMessage {
  l: number;
  m: string;
}

interface GangMessage {
  l: number;
  m: string;
}

function callback(player: SimplePlayer, reply: CoreReply = {}): void {
  player._callback?.(reply);
}

function cloneReply(reply: CoreReply): CoreReply {
  return { ...reply };
}

function tileCode(value: string): string {
  return value.slice(0, 2);
}

function comparableTile(value: string): string {
  return tileCode(value).replace(/0$/, '5');
}

function direction(fromWind: number, ownWind: number): string {
  return ['', '+', '=', '-'][(4 + fromWind - ownWind) % 4] ?? '';
}

function countInHand(hand: Shoupai, tile: string): number {
  const suit = tile[0];
  const rank = Number(tile[1]) || 5;
  const counts = hand._bingpai[suit];
  return counts?.[rank] ?? 0;
}

const UKEIRE_CACHE_LIMIT = 1 << 15;
const ukeireCache = new Map<string, number>();

function ukeire(hand: Shoupai): number {
  // Only the ordinary kinds and meld count affect this calculation, not the
  // red-five identity or meld order. Each suit has at most nine base-five digits.
  let key = String(hand._fulou.length);
  for (const suit of ['m', 'p', 's', 'z']) {
    let packed = 0;
    const counts = hand._bingpai[suit];
    for (let rank = 1; rank < counts.length; rank++) packed = 5 * packed + counts[rank];
    key += ':' + packed;
  }
  const cached = ukeireCache.get(key);
  if (cached !== undefined) return cached;
  const waits = Majiang.Util.tingpai(hand) ?? [];
  const total = waits.reduce((sum, tile) => sum + Math.max(0, 4 - countInHand(hand, tile)), 0);
  if (ukeireCache.size >= UKEIRE_CACHE_LIMIT) ukeireCache.clear();
  ukeireCache.set(key, total);
  return total;
}

function isValueHonor(meld: string, roundWind: number, seatWind: number): boolean {
  const normalized = meld.replace(/0/g, '5');
  if (!normalized.startsWith('z')) return false;
  const rank = Number(normalized[1]);
  return rank >= 5 || rank === roundWind + 1 || rank === seatWind + 1;
}

function isTanyaoShape(hand: Shoupai): boolean {
  const value = hand.toString().replace(/[,+\-=*_]/g, '');
  if (value.includes('z')) return false;
  for (const group of value.match(/[mps]\d+/g) ?? []) {
    for (const digit of group.slice(1)) {
      const rank = Number(digit) || 5;
      if (rank === 1 || rank === 9) return false;
    }
  }
  return true;
}

function hasPlausibleOpenYaku(hand: Shoupai, meld: string, roundWind: number, seatWind: number): boolean {
  if (isValueHonor(meld, roundWind, seatWind)) return true;
  if (hand._fulou.some((item) => isValueHonor(item, roundWind, seatWind))) return true;
  return isTanyaoShape(hand);
}

interface RankedDiscard {
  tile: string;
  shanten: number;
  safe: number;
  ukeire: number;
}

function compareDiscard(a: RankedDiscard, b: RankedDiscard): number {
  return a.shanten - b.shanten
    || b.safe - a.safe
    || b.ukeire - a.ukeire
    || a.tile.localeCompare(b.tile);
}

/**
 * Deterministic beginner/intermediate policy and the human legal-action source.
 * It intentionally consumes only the Player observation model, never Game's
 * concealed hands or wall order.
 */
export class SimplePlayer extends Majiang.Player {
  difficulty: Exclude<Difficulty, 'advanced'> = 'beginner';
  prompt: CorePrompt | null = null;
  selectedReply: CoreReply = {};

  private finish(prompt: CorePrompt | null, selected: CoreReply = {}): void {
    this.prompt = prompt;
    this.selectedReply = cloneReply(selected);
    callback(this, selected);
  }

  action_kaiju(): void {
    this.finish(null);
  }

  action_qipai(): void {
    this.finish(null);
  }

  action_zimo(zimo: ZimoMessage, gangzimo = false): void {
    if (zimo.l !== this._menfeng) {
      this.finish(null);
      return;
    }

    const options: CorePromptOption[] = [];
    if (this.allow_hule(this.shoupai, null, gangzimo)) {
      options.push({ kind: 'tsumo', reply: { hule: '-' } });
    }
    if (this.allow_pingju(this.shoupai)) {
      options.push({ kind: 'abort', reply: { daopai: '-' } });
    }
    for (const meld of this.get_gang_mianzi(this.shoupai) ?? []) {
      options.push({ kind: 'kan', reply: { gang: meld }, meld });
    }

    const discards = this.get_dapai(this.shoupai) ?? [];
    for (const tile of discards) {
      options.push({ kind: 'discard', reply: { dapai: tile }, tile });
      if (this.allow_lizhi(this.shoupai, tile)) {
        options.push({ kind: 'riichi', reply: { dapai: `${tile}*` }, tile });
      }
    }

    const selected = this.selectOwnTurn(options);
    this.finish({ status: 'zimo', options }, selected);
  }

  action_dapai(dapai: DapaiMessage): void {
    if (dapai.l === this._menfeng) {
      this.finish(null);
      return;
    }

    const options: CorePromptOption[] = [];
    const suffix = direction(dapai.l, this._menfeng);
    const offered = `${tileCode(dapai.p)}${suffix}`;
    if (this.allow_hule(this.shoupai, offered)) {
      options.push({ kind: 'ron', reply: { hule: '-' }, tile: tileCode(dapai.p) });
    }
    for (const meld of this.get_gang_mianzi(this.shoupai, offered) ?? []) {
      options.push({ kind: 'kan', reply: { fulou: meld }, meld });
    }
    for (const meld of this.get_peng_mianzi(this.shoupai, offered) ?? []) {
      options.push({ kind: 'pon', reply: { fulou: meld }, meld });
    }
    for (const meld of this.get_chi_mianzi(this.shoupai, offered) ?? []) {
      options.push({ kind: 'chi', reply: { fulou: meld }, meld });
    }

    if (options.length === 0) {
      this.finish(null);
      return;
    }
    options.push({ kind: 'pass', reply: {} });
    this.finish(
      { status: 'dapai', offered: tileCode(dapai.p), fromWind: dapai.l, options },
      this.selectResponse(options),
    );
  }

  action_fulou(fulou: FulouMessage): void {
    if (fulou.l !== this._menfeng || /^[mpsz]\d{4}/.test(fulou.m.replace(/0/g, '5'))) {
      this.finish(null);
      return;
    }
    const options = (this.get_dapai(this.shoupai) ?? []).map<CorePromptOption>((tile) => ({
      kind: 'discard',
      reply: { dapai: tile },
      tile,
    }));
    this.finish({ status: 'fulou', options }, this.selectDiscard(options));
  }

  action_gang(gang: GangMessage): void {
    if (gang.l === this._menfeng || /^[mpsz]\d{4}$/.test(gang.m.replace(/0/g, '5'))) {
      this.finish(null);
      return;
    }
    const suffix = direction(gang.l, this._menfeng);
    const offered = `${gang.m[0]}${gang.m.slice(-1)}${suffix}`;
    if (!this.allow_hule(this.shoupai, offered, true)) {
      this.finish(null);
      return;
    }
    const options: CorePromptOption[] = [
      { kind: 'ron', reply: { hule: '-' }, tile: tileCode(offered) },
      { kind: 'pass', reply: {} },
    ];
    this.finish(
      { status: 'gang', offered: tileCode(offered), fromWind: gang.l, options },
      { hule: '-' },
    );
  }

  action_hule(): void {
    this.finish(null);
  }

  action_pingju(): void {
    this.finish(null);
  }

  action_jieju(): void {
    this.finish(null);
  }

  private selectOwnTurn(options: CorePromptOption[]): CoreReply {
    const win = options.find((option) => option.kind === 'tsumo');
    if (win) return win.reply;

    const abort = options.find((option) => option.kind === 'abort');
    if (abort && Majiang.Util.xiangting(this.shoupai) >= 4) return abort.reply;

    const kan = options.find((option) => option.kind === 'kan');
    if (kan && !this.model.shoupai.some((hand, wind) => wind !== this._menfeng && hand.lizhi)) {
      return kan.reply;
    }

    const discard = this.bestDiscard(options);
    if (!discard) return {};
    const riichi = options.find(
      (option) => option.kind === 'riichi' && option.tile === discard.tile,
    );
    return (riichi ?? discard).reply;
  }

  private selectDiscard(options: CorePromptOption[]): CoreReply {
    return this.bestDiscard(options)?.reply ?? {};
  }

  private bestDiscard(options: CorePromptOption[]): CorePromptOption | undefined {
    const candidates = options.filter((option) => option.kind === 'discard' && option.tile);
    let bestShanten = Infinity;
    let bestSafe = -1;
    const ranked = candidates.map((option) => {
      const hand = this.shoupai.clone().dapai(option.tile!);
      const shanten = Majiang.Util.xiangting(hand);
      const safe = this.difficulty === 'intermediate' ? this.safeAgainstRiichi(option.tile!) : 0;
      if (shanten < bestShanten || (shanten === bestShanten && safe > bestSafe)) {
        bestShanten = shanten;
        bestSafe = safe;
      }
      return { option, hand, shanten, safe };
    });
    // The comparator is lexicographic. Only choices tied on the first two
    // keys can win, so do not calculate ukeire (34 trial draws) for the rest.
    const finalists = ranked.filter(item => item.shanten === bestShanten && item.safe === bestSafe);
    if (finalists.length === 1) return finalists[0].option;
    return finalists.map(({ option, hand, shanten, safe }) => ({
      option,
      rank: { tile: option.tile!, shanten, safe, ukeire: ukeire(hand) },
    })).sort((a, b) => compareDiscard(a.rank, b.rank))[0]?.option;
  }

  private safeAgainstRiichi(tile: string): number {
    const target = comparableTile(tile);
    let safe = 0;
    for (let wind = 0; wind < 4; wind += 1) {
      if (wind === this._menfeng || !this.model.shoupai[wind]?.lizhi) continue;
      const isSafe = this.model.he[wind]?._pai.some((discard) => comparableTile(discard) === target);
      if (isSafe) safe += 1;
    }
    return safe;
  }

  private selectResponse(options: CorePromptOption[]): CoreReply {
    const ron = options.find((option) => option.kind === 'ron');
    if (ron) return ron.reply;

    const before = Majiang.Util.xiangting(this.shoupai);
    const calls = options
      .filter((option) => option.meld)
      .map((option) => {
        const hand = this.shoupai.clone().fulou(option.meld!);
        return {
          option,
          hand,
          shanten: Majiang.Util.xiangting(hand),
        };
      })
      .filter(({ option, hand, shanten }) => (
        shanten < before
        && hasPlausibleOpenYaku(hand, option.meld!, this.model.zhuangfeng, this._menfeng)
      ))
      .sort((a, b) => a.shanten - b.shanten || a.option.meld!.localeCompare(b.option.meld!));

    return calls[0]?.option.reply ?? {};
  }
}
