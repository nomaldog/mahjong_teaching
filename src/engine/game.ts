import AIPlayer from '@kobalab/majiang-ai';
import Majiang, {
  type Board,
  type CoreReply,
  type CoreRule,
  type Game,
  type Shan,
  type Shoupai,
} from '@kobalab/majiang-core';

import { SimplePlayer, type CorePrompt, type CorePromptOption } from './cpu';
import type {
  Action,
  ActionKind,
  Decision,
  FinalResult,
  Levels,
  MatchConfig,
  MatchEngine,
  MatchEvent,
  MatchView,
  PlayerView,
  RoundResult,
  ScoredYaku,
  Scores,
  Seat,
  Tile,
  WinSettlement,
} from './types';

export const ENGINE_VERSION = 'east-v1';
export const CORE_VERSION = '1.4.1';
export const AI_VERSION = '1.3.0';
export const RULE_VERSION = 'jantama-east-v1';

type CoreStatus = 'kaiju' | 'qipai' | 'zimo' | 'dapai' | 'fulou' | 'gang' | 'gangzimo' | 'hule' | 'pingju';

export interface PhysicalTileRecord {
  id: string;
  code: string;
}

export interface RoundWallRecord {
  index: number;
  roundWind: 0 | 1;
  round: number;
  honba: number;
  /** Internal Shan order: normal draws consume from the end. */
  tiles: PhysicalTileRecord[];
}

interface StepBase {
  sequence: number;
  status: string;
  before: string;
  after: string;
}

export interface CpuStepRecord extends StepBase {
  kind: 'cpu';
  seat: Seat;
  reply: CoreReply;
}

export interface TransitionStepRecord extends StepBase {
  kind: 'transition';
}

export type StepRecord = CpuStepRecord | TransitionStepRecord;

export interface InputRecord {
  kind: 'input';
  sequence: number;
  event: MatchEvent;
}

export interface MatchRecord {
  schemaVersion: 1;
  engineVersion: typeof ENGINE_VERSION;
  coreVersion: typeof CORE_VERSION;
  aiVersion: typeof AI_VERSION;
  ruleVersion: typeof RULE_VERSION;
  config: MatchConfig;
  walls: RoundWallRecord[];
  timeline: Array<StepRecord | InputRecord>;
}

export interface RecordedMatchEngine extends MatchEngine {
  step(replay?: StepRecord): boolean;
  lastStep(): StepRecord | null;
  record(): MatchRecord;
  referenceAction(): Action | undefined;
  roundEvidence(): { won: boolean; dealtIn: boolean };
  wallsSince(index: number): RoundWallRecord[];
}

interface PendingHuman {
  callback: (reply?: CoreReply) => void;
  decision: Decision;
  replies: Map<string, CoreReply>;
}

interface PendingCpu {
  seat: Seat;
  status: CorePrompt['status'];
  callback: (reply?: CoreReply) => void;
  selected: CoreReply;
  legal: CoreReply[];
}

interface ScheduledTransition {
  label: string;
  run: () => void;
}

interface PreparedWall {
  wall: Shan;
  record: RoundWallRecord;
}

interface HuleEvent {
  l: number;
  baojia: number | null;
  shoupai: string;
  fubaopai: string[] | null;
  defen: number;
  fu?: number;
  fanshu?: number;
  damanguan?: number;
  hupai: Array<{ name: string; fanshu: number | string }>;
  fenpei: number[];
}

interface PingjuEvent {
  name: string;
  shoupai: string[];
  fenpei: number[];
}

const ACTION_LABEL: Record<ActionKind, string> = {
  discard: 'を切る',
  riichi: '立直',
  chi: 'チー',
  pon: 'ポン',
  kan: 'カン',
  ron: 'ロン',
  tsumo: 'ツモ',
  pass: '見送る',
  abort: '九種九牌',
};

const JAPANESE_NUMBER = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const JAPANESE_SUIT: Record<string, string> = { m: '萬', p: '筒', s: '索' };
const JAPANESE_HONOR = ['東', '南', '西', '北', '白', '發', '中'];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function asSeat(value: number): Seat {
  return value as Seat;
}

function asScores(values: readonly number[]): Scores {
  return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 0];
}

function sameReply(a: CoreReply, b: CoreReply): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function uniqueReplies(replies: CoreReply[]): CoreReply[] {
  return replies.filter((reply, index) => replies.findIndex((other) => sameReply(reply, other)) === index);
}

function tileName(code: string): string {
  const suit = code[0];
  const rawRank = Number(code[1]);
  const rank = rawRank || 5;
  if (suit === 'z') return JAPANESE_HONOR[rank - 1] ?? code;
  const red = rawRank === 0 ? '赤' : '';
  return `${red}${JAPANESE_NUMBER[rank]}${JAPANESE_SUIT[suit] ?? ''}`;
}

function cleanTile(value: string): string {
  return value.slice(0, 2);
}

function expandTiles(value: string): string[] {
  const tiles: string[] = [];
  for (const group of value.replace(/[+=-]/g, '').match(/[mpsz]\d+/g) ?? []) {
    for (const rank of group.slice(1)) tiles.push(`${group[0]}${rank}`);
  }
  return tiles;
}

function handCodes(hand?: Shoupai): string[] {
  if (!hand) return [];
  return expandTiles(hand.toString().split(',')[0].replace(/\*$/, ''));
}

function handCount(hand?: Shoupai): number {
  return handCodes(hand).length + (hand?._bingpai._ ?? 0);
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function mixSeed(seed: number, index: number): number {
  let value = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b) >>> 0;
  value ^= value >>> 13;
  value = Math.imul(value, 0xc2b2ae35) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}

function randomFrom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

function physicalTiles(): PhysicalTileRecord[] {
  const tiles: PhysicalTileRecord[] = [];
  for (const suit of ['m', 'p', 's', 'z']) {
    const max = suit === 'z' ? 7 : 9;
    for (let rank = 1; rank <= max; rank += 1) {
      for (let copyIndex = 0; copyIndex < 4; copyIndex += 1) {
        const red = suit !== 'z' && rank === 5 && copyIndex === 0;
        tiles.push({ id: `${suit}${rank}-${copyIndex}`, code: `${suit}${red ? 0 : rank}` });
      }
    }
  }
  return tiles;
}

function seededTiles(seed: number): PhysicalTileRecord[] {
  const tiles = physicalTiles();
  const random = randomFrom(seed);
  for (let index = tiles.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [tiles[index], tiles[swap]] = [tiles[swap], tiles[index]];
  }
  return tiles;
}

export function jantamaRule(): CoreRule {
  return Majiang.rule({
    '配給原点': 25000,
    '順位点': ['15.0', '5.0', '-5.0', '-15.0'],
    '連風牌は2符': false,
    '赤牌': { m: 1, p: 1, s: 1 },
    'クイタンあり': true,
    '喰い替え許可レベル': 0,
    '場数': 1,
    '途中流局あり': true,
    '流し満貫あり': true,
    'ノーテン宣言あり': false,
    'ノーテン罰あり': true,
    '最大同時和了数': 3,
    '連荘方式': 2,
    'トビ終了あり': true,
    'オーラス止めあり': true,
    '延長戦方式': 2,
    '一発あり': true,
    '裏ドラあり': true,
    'カンドラあり': true,
    'カン裏あり': true,
    'カンドラ後乗せ': true,
    'ツモ番なしリーチあり': false,
    'リーチ後暗槓許可レベル': 2,
    '切り上げ満貫あり': false,
  });
}

class EnginePlayer {
  readonly simple = new SimplePlayer();
  readonly advanced: AIPlayer | null;

  constructor(
    readonly seat: Seat,
    private readonly human: boolean,
    private readonly level: () => Levels[number],
    private readonly onHuman: (seat: Seat, prompt: CorePrompt, callback: (reply?: CoreReply) => void) => void,
    private readonly onCpu: (seat: Seat, prompt: CorePrompt, selected: CoreReply, callback: (reply?: CoreReply) => void) => void,
  ) {
    this.advanced = human ? null : new AIPlayer();
  }

  get model(): Board {
    return this.simple.model;
  }

  action(message: Record<string, unknown>, coreCallback?: (reply?: CoreReply) => void): void {
    if (!coreCallback) {
      this.simple.action(message);
      this.advanced?.action(message);
      return;
    }
    const level = this.level();
    if (level !== 'advanced') this.simple.difficulty = level;
    let simpleReply: CoreReply = {};
    this.simple.action(message, (reply) => { simpleReply = reply ?? {}; });
    const prompt = this.simple.prompt;
    let advancedReply: CoreReply = {};
    if (level === 'advanced') {
      this.advanced?.action(message, (reply) => { advancedReply = reply ?? {}; });
    }
    else {
      // Keep the advanced observer synchronized without running its policy.
      this.advanced?.action(message);
    }

    if (this.human) {
      if (prompt) this.onHuman(this.seat, prompt, coreCallback);
      else coreCallback(simpleReply);
      return;
    }
    const selected = level === 'advanced' ? advancedReply : simpleReply;
    if (prompt || Object.keys(selected).length > 0) {
      this.onCpu(this.seat, prompt ?? { status: this.inferStatus(message), options: [] }, selected, coreCallback);
    }
    else coreCallback(selected);
  }

  private inferStatus(message: Record<string, unknown>): CorePrompt['status'] {
    if ('fulou' in message) return 'fulou';
    if ('gang' in message) return 'gang';
    if ('dapai' in message) return 'dapai';
    return 'zimo';
  }
}

class EastMatchEngine implements RecordedMatchEngine {
  private readonly config: MatchConfig;
  private readonly rule = jantamaRule();
  private readonly players: EnginePlayer[];
  private readonly game: Game;
  private readonly scheduled: ScheduledTransition[] = [];
  private readonly cpu: PendingCpu[] = [];
  private readonly walls: RoundWallRecord[] = [];
  private readonly preparedWalls: PreparedWall[] = [];
  private readonly timeline: Array<StepRecord | InputRecord> = [];

  private activeLevels: Levels;
  private pendingLevels: Levels;
  private human: PendingHuman | null = null;
  private phase: MatchView['phase'] = 'playing';
  private result: RoundResult | null = null;
  private final: FinalResult | null = null;
  private roundStart: Scores = [25000, 25000, 25000, 25000];
  private roundStartHonba = 0;
  private decisionSequence = 0;
  private operationSequence = 0;
  private previousStep: StepRecord | null = null;

  constructor(config: MatchConfig) {
    this.config = clone(config);
    this.activeLevels = [...config.levels];
    this.pendingLevels = [...config.levels];
    this.players = ([0, 1, 2, 3] as Seat[]).map((seat) => new EnginePlayer(
      seat,
      seat === config.human,
      () => this.activeLevels[seat],
      (target, prompt, callback) => this.enqueueHuman(target, prompt, callback),
      (target, prompt, selected, callback) => this.enqueueCpu(target, prompt, selected, callback),
    ));

    this.game = new Majiang.Game(this.players, undefined, this.rule, '麻雀検討卓');
    this.game._sync = true;
    this.game.delay = (run) => {
      this.scheduled.push({ label: `after:${this.game._status || 'start'}`, run });
    };
    this.game.handler = () => this.finishMatch();

    const originalQipai = this.game.qipai.bind(this.game);
    this.game.qipai = (wall?: Shan) => {
      const prepared = wall ? null : this.takePreparedWall();
      originalQipai(wall ?? prepared!.wall);
      this.roundStart = asScores(this.game.model.defen);
      this.roundStartHonba = this.game.model.changbang;
      this.result = null;
    };

    // The first hidden wall is persisted atomically with match creation.
    this.prepareWall();
    this.game.kaiju(config.dealer);
  }

  view(): MatchView {
    const publicModel = this.players[this.config.human].model;
    const core = this.game.model;
    const hasRound = publicModel.shoupai.length === 4;
    const playerIds = hasRound ? publicModel.player_id : [0, 1, 2, 3];
    const players = ([0, 1, 2, 3] as Seat[]).map<PlayerView>((seat) => {
      const wind = hasRound ? playerIds.indexOf(seat) : (seat + 4 - this.config.dealer) % 4;
      const hand = publicModel.shoupai[wind];
      const river = publicModel.he[wind];
      return {
        seat,
        wind: asSeat(wind),
        score: core.defen[seat] ?? 25000,
        river: (river?._pai ?? []).map((tile, index) => this.riverTile(seat, tile, index)),
        melds: (hand?._fulou ?? []).map((meld, index) => this.meldTiles(seat, meld, index)),
        meldCodes: [...(hand?._fulou ?? [])],
        concealedCount: handCount(hand),
        riichi: hand?.lizhi ?? false,
      };
    });
    const humanWind = hasRound ? playerIds.indexOf(this.config.human) : -1;
    const hand = humanWind >= 0 ? publicModel.shoupai[humanWind] : undefined;
    const currentPlayer = core.lunban >= 0 ? asSeat(core.player_id[core.lunban]) : this.config.dealer;

    return {
      human: this.config.human,
      phase: this.phase,
      roundWind: core.zhuangfeng,
      round: core.jushu + 1,
      honba: this.phase === 'playing' ? core.changbang : (this.result?.settlement.honba ?? core.changbang),
      // Core awards any deposits left on the table to first place in jieju(),
      // but retains lizhibang in its final model. Do not expose the same points
      // twice after they have already been included in the final scores.
      sticks: this.phase === 'match-end' ? 0 : core.lizhibang,
      remaining: publicModel.shan?.paishu ?? 70,
      player: currentPlayer,
      players,
      hand: this.handTiles(hand, this.human?.decision.id),
      dora: (publicModel.shan?.baopai ?? []).map((code, index) => ({
        id: `dora-${core.zhuangfeng}-${core.jushu}-${index}`,
        code,
      })),
      decision: this.human?.decision ?? null,
      ronRestricted: hasRound && !this.players[this.config.human].simple._neng_rong,
      publicEvents: this.human ? this.publicEvents() : undefined,
      result: this.phase === 'playing' ? null : this.result,
      final: this.final,
    };
  }

  apply(event: MatchEvent): boolean {
    this.previousStep = null;
    if (event.type === 'levels') {
      if (this.phase === 'match-end') return false;
      this.pendingLevels = [...event.levels];
      this.recordInput(event);
      return true;
    }
    if (event.type === 'next') {
      if (this.phase !== 'round-end') return false;
      this.activeLevels = [...this.pendingLevels];
      this.phase = 'playing';
      this.recordInput(event);
      return true;
    }
    if (this.phase !== 'playing' || !this.human || this.human.decision.id !== event.decisionId) return false;
    const reply = this.human.replies.get(event.actionId);
    if (!reply) return false;
    const callback = this.human.callback;
    this.human = null;
    callback(clone(reply));
    this.recordInput(event);
    return true;
  }

  /** Fixed-seat policy decision for offline held-out self-play, not coach input. */
  referenceAction(): Action | undefined {
    const pending = this.human;
    if (!pending) return undefined;
    const reply = this.players[this.config.human].simple.selectedReply;
    return pending.decision.actions.find(action => sameReply(pending.replies.get(action.id) ?? {}, reply));
  }

  /** Public result events at the end of the round, used only for offline calibration. */
  roundEvidence() {
    const wins = (this.game._paipu.log.at(-1) ?? []).flatMap(event => {
      const win = event.hule as { l: number; baojia?: number | null } | undefined;
      return win ? [win] : [];
    });
    const humanWind = this.game.model.player_id.indexOf(this.config.human);
    return { won: wins.some(win => win.l === humanWind), dealtIn: wins.some(win => win.baojia === humanWind) };
  }

  step(replay?: StepRecord): boolean {
    this.previousStep = null;
    if (this.phase !== 'playing' || this.human) return false;

    if (this.cpu.length > 0) {
      const pending = this.cpu.shift()!;
      const status = `cpu:${pending.status}`;
      const before = this.fingerprint();
      const sequence = this.operationSequence + 1;
      this.validateReplay(replay, { kind: 'cpu', sequence, status, before, seat: pending.seat });
      const reply = replay?.kind === 'cpu' ? replay.reply : pending.selected;
      if (!pending.legal.some((legal) => sameReply(legal, reply))) throw new Error(`Illegal CPU reply at ${status}`);
      pending.callback(clone(reply));
      const record: CpuStepRecord = {
        kind: 'cpu', sequence, status, before, after: this.fingerprint(),
        seat: pending.seat, reply: clone(reply),
      };
      this.finishStep(record, replay);
      return true;
    }

    if (this.scheduled.length > 0) {
      const transition = this.scheduled.shift()!;
      return this.runTransition(`delay:${transition.label}`, transition.run, replay);
    }
    if (!this.allPlayersReplied()) return false;
    return this.runTransition(`reply:${this.game._status}`, () => this.advanceCore(), replay);
  }

  lastStep(): StepRecord | null {
    return this.previousStep ? clone(this.previousStep) : null;
  }

  record(): MatchRecord {
    return {
      schemaVersion: 1,
      engineVersion: ENGINE_VERSION,
      coreVersion: CORE_VERSION,
      aiVersion: AI_VERSION,
      ruleVersion: RULE_VERSION,
      config: clone(this.config),
      walls: clone(this.walls),
      timeline: clone(this.timeline),
    };
  }

  wallsSince(index: number): RoundWallRecord[] {
    if (!Number.isSafeInteger(index) || index < 0) throw new Error('wall index must be a non-negative integer');
    return clone(this.walls.slice(index));
  }

  private recordInput(event: MatchEvent): void {
    this.timeline.push({ kind: 'input', sequence: ++this.operationSequence, event: clone(event) });
  }

  private runTransition(status: string, run: () => void, replay?: StepRecord): boolean {
    const before = this.fingerprint();
    const sequence = this.operationSequence + 1;
    this.validateReplay(replay, { kind: 'transition', sequence, status, before });
    run();
    const record: TransitionStepRecord = {
      kind: 'transition', sequence, status, before, after: this.fingerprint(),
    };
    this.finishStep(record, replay);
    return true;
  }

  private finishStep(record: StepRecord, replay?: StepRecord): void {
    if (replay && replay.after !== record.after) throw new Error(`Replay result mismatch at step ${record.sequence}`);
    this.operationSequence = record.sequence;
    this.previousStep = record;
    this.timeline.push(clone(record));
  }

  private validateReplay(
    replay: StepRecord | undefined,
    expected: { kind: StepRecord['kind']; sequence: number; status: string; before: string; seat?: Seat },
  ): void {
    if (!replay) return;
    if (replay.kind !== expected.kind || replay.sequence !== expected.sequence
      || replay.status !== expected.status || replay.before !== expected.before
      || (replay.kind === 'cpu' && replay.seat !== expected.seat)) {
      throw new Error(`Replay mismatch at step ${expected.sequence}`);
    }
  }

  private allPlayersReplied(): boolean {
    return [0, 1, 2, 3].every((seat) => Boolean(this.game._reply[seat]));
  }

  private advanceCore(): void {
    const status = this.game._status as CoreStatus;
    switch (status) {
      case 'kaiju': this.game.reply_kaiju(); break;
      case 'qipai': this.game.reply_qipai(); break;
      case 'zimo':
      case 'gangzimo': this.game.reply_zimo(); break;
      case 'dapai': this.game.reply_dapai(); break;
      case 'fulou': this.game.reply_fulou(); break;
      case 'gang': this.game.reply_gang(); break;
      case 'hule':
        this.game.reply_hule();
        if (this.game._hule.length === 0) this.finishRound();
        break;
      case 'pingju':
        this.game.reply_pingju();
        this.finishRound();
        break;
      default: throw new Error(`Unsupported core status: ${status}`);
    }
  }

  private enqueueCpu(
    seat: Seat,
    prompt: CorePrompt,
    selected: CoreReply,
    callback: (reply?: CoreReply) => void,
  ): void {
    const legal = prompt.options.map((option) => clone(option.reply));
    const choices = uniqueReplies(legal);
    const chosen = choices.find((reply) => sameReply(reply, selected))
      ?? choices.find((reply) => Object.keys(reply).length === 0)
      ?? choices.find((reply) => reply.dapai != null)
      ?? choices[0]
      ?? {};
    // A policy must not expand the legal-action set. A stale reply falls back
    // to a legal pass/discard, and the reply actually applied is what we save.
    this.cpu.push({
      seat,
      status: prompt.status,
      callback,
      selected: clone(chosen),
      legal: choices.length ? choices : [{}],
    });
  }

  private enqueueHuman(
    seat: Seat,
    prompt: CorePrompt,
    callback: (reply?: CoreReply) => void,
  ): void {
    if (seat !== this.config.human || this.human) throw new Error('Overlapping human decision');
    const id = `d${++this.decisionSequence}`;
    const replies = new Map<string, CoreReply>();
    const actions: Action[] = [];
    for (const option of prompt.options) {
      const tileIds = option.tile && (option.kind === 'discard' || option.kind === 'riichi')
        ? this.tileIdsForDiscard(option.tile, id)
        : [undefined];
      for (const tileId of tileIds) {
        const action = this.toAction(id, option, actions.length, tileId);
        replies.set(action.id, clone(option.reply));
        actions.push(action);
      }
    }
    const from = prompt.fromWind == null ? undefined : asSeat(this.game.model.player_id[prompt.fromWind]);
    const offered = prompt.offered && from != null ? this.offeredTile(from, prompt.offered) : undefined;
    const window = ({
      zimo: 'draw', dapai: 'discard', fulou: 'after-call', gang: 'kan',
    } as const)[prompt.status];
    this.human = { callback, replies, decision: { id, seat, actions, offered, from, window } };
  }

  private publicEvents(): NonNullable<MatchView['publicEvents']> {
    const log = this.game._paipu.log.at(-1) ?? [];
    const ids = this.game.model.player_id;
    const events: NonNullable<MatchView['publicEvents']> = [];
    for (const entry of log) {
      const draw = (entry.zimo ?? entry.gangzimo) as { l: number; p: string } | undefined;
      const discard = entry.dapai as { l: number; p: string } | undefined;
      const meld = (entry.fulou ?? entry.gang) as { l: number; m: string } | undefined;
      const indicator = entry.kaigang as { baopai: string } | undefined;
      if (draw) {
        const seat = asSeat(ids[draw.l]);
        events.push(seat === this.config.human
          ? { type: 'draw', seat, code: cleanTile(draw.p), replacement: !!entry.gangzimo }
          : { type: 'draw', seat, replacement: !!entry.gangzimo });
      } else if (discard) {
        events.push({
          type: 'discard', seat: asSeat(ids[discard.l]), code: cleanTile(discard.p),
          drawn: discard.p.includes('_'), riichi: discard.p.includes('*'),
        });
      } else if (meld) {
        events.push({ type: entry.fulou ? 'meld' : 'kan', seat: asSeat(ids[meld.l]), meld: meld.m });
      } else if (indicator?.baopai) {
        events.push({ type: 'dora', code: indicator.baopai });
      }
    }
    return events;
  }

  private toAction(
    decisionId: string,
    option: CorePromptOption,
    index: number,
    tileId?: string,
  ): Action {
    const id = `${decisionId}:a${index}:${option.kind}`;
    const code = option.tile ? cleanTile(option.tile) : undefined;
    const prefix = code && (option.kind === 'discard' || option.kind === 'riichi') ? tileName(code) : '';
    return {
      id,
      kind: option.kind,
      tileId,
      tiles: option.meld ? expandTiles(option.meld) : undefined,
      meld: option.meld,
      label: option.kind === 'discard'
        ? `${prefix}${ACTION_LABEL.discard}`
        : option.kind === 'riichi'
          ? `${ACTION_LABEL.riichi}（${prefix}）`
          : ACTION_LABEL[option.kind],
    };
  }

  private tileIdsForDiscard(tile: string, decisionId: string): Array<string | undefined> {
    const observer = this.players[this.config.human].model;
    const wind = observer.shoupai.length ? observer.player_id.indexOf(this.config.human) : -1;
    const hand = wind >= 0 ? observer.shoupai[wind] : undefined;
    const tiles = this.handTiles(hand, decisionId);
    const code = cleanTile(tile);
    const drawn = tile.includes('_');
    const exact = tiles
      .filter((item) => item.code === code && Boolean(item.drawn) === drawn)
      .map((item) => item.id);
    if (exact.length) return exact;
    const fallback = tiles.filter((item) => item.code === code).map((item) => item.id);
    return fallback.length ? fallback : [undefined];
  }

  private handTiles(hand?: Shoupai, decisionId?: string): Tile[] {
    const codes = handCodes(hand);
    const drawn = hand?._zimo && hand._zimo.length === 2 ? codes.length - 1 : -1;
    const scope = decisionId ?? `s${this.game._paipu?.log?.at(-1)?.length ?? 0}`;
    return codes.map((code, index) => ({
      id: `hand-${this.config.human}-${scope}-${index}`,
      code,
      drawn: index === drawn,
    }));
  }

  private riverTile(seat: Seat, value: string, index: number): Tile {
    return {
      id: `river-${seat}-${index}`,
      code: cleanTile(value),
      drawn: value.includes('_'),
      riichi: value.includes('*'),
      sideways: value.includes('*'),
      called: /[+\-=]$/.test(value),
    };
  }

  private offeredTile(seat: Seat, code: string): Tile {
    const player = this.view().players[seat];
    const river = player?.river ?? [];
    return [...river].reverse().find((tile) => tile.code === cleanTile(code) && !tile.called)
      ?? { id: `offered-${seat}-${river.length}`, code: cleanTile(code) };
  }

  private meldTiles(seat: Seat, meld: string, meldIndex: number): Tile[] {
    const codes = expandTiles(meld);
    const directionIndex = meld.search(/[+\-=]/);
    const calledDigitIndex = directionIndex < 0
      ? -1
      : (meld.slice(1, directionIndex).match(/\d/g)?.length ?? 1) - 1;
    const concealedKan = directionIndex < 0 && codes.length === 4;
    return codes.map((code, index) => ({
      id: `meld-${seat}-${meldIndex}-${index}`,
      code,
      called: index === calledDigitIndex,
      sideways: index === calledDigitIndex,
      concealed: concealedKan && (index === 0 || index === 3),
    }));
  }

  private finishRound(): void {
    this.result = this.makeRoundResult();
    this.phase = 'round-end';
  }

  private makeRoundResult(): RoundResult {
    const log = this.game._paipu.log.at(-1) ?? [];
    const hule = log.flatMap((event) => {
      const value = (event as { hule?: HuleEvent }).hule;
      return value ? [value] : [];
    });
    const pingju = log.flatMap((event) => {
      const value = (event as { pingju?: PingjuEvent }).pingju;
      return value ? [value] : [];
    }).at(-1);
    const model = this.game.model;
    const seatsByWind = model.player_id.map(asSeat) as [Seat, Seat, Seat, Seat];
    const bySeat = (vector: number[]) => asScores(this.roundStart.map((_, seat) => vector[seatsByWind.indexOf(asSeat(seat))]));
    const wins = hule.map((event): WinSettlement => {
      const winner = seatsByWind[event.l];
      const from = event.baojia == null ? null : seatsByWind[event.baojia];
      const [concealed, ...melds] = event.shoupai.split(',');
      const codes = expandTiles(concealed);
      const delta = bySeat(event.fenpei);
      const depositPoints = delta.reduce((total, change) => total + change, 0);
      const yaku = event.hupai.map((item): ScoredYaku => typeof item.fanshu === 'number'
        ? { name: item.name, han: item.fanshu }
        : { name: item.name, yakuman: item.fanshu.length });
      return {
        winner, from, yaku, delta, depositPoints,
        honbaPoints: delta[winner] - event.defen - depositPoints,
        handPoints: event.defen,
        fu: event.fu,
        han: event.fanshu,
        limit: this.winLimit(event),
        hand: codes.map((code, index) => ({ id: `win-${winner}-${index}`, code, drawn: index === codes.length - 1 })),
        melds: melds.filter(Boolean).map((meld, index) => this.meldTiles(winner, meld, index)),
        uraIndicators: [...(event.fubaopai ?? [])],
      };
    });
    const delta = asScores(model.defen.map((score, seat) => score - this.roundStart[seat]));
    const after = asScores(model.defen);
    const drawDelta = pingju ? bySeat(pingju.fenpei) : [0, 0, 0, 0];
    const payout = asScores(after.map((_, seat) => wins.reduce((sum, win) => sum + win.delta[seat], drawDelta[seat])));
    const before = asScores(after.map((score, seat) => score - payout[seat]));
    const names = ['あなた', '下家', '対面', '上家'];
    const title = wins.length
      ? wins.map(win => `${names[(win.winner - this.config.human + 4) % 4]}の${win.from === null ? 'ツモ' : 'ロン'}`).join('・')
      : pingju?.name || '流局';
    const details = wins.flatMap(win => [`${win.handPoints}点`, ...win.yaku.map(yaku => yaku.name)]);
    const tenpai = pingju?.name === '荒牌平局' ? seatsByWind.filter((_, wind) => !!pingju.shoupai[wind]) : undefined;
    return { title, delta, details, settlement: {
      roundWind: asSeat(model.zhuangfeng), round: model.jushu + 1, honba: this.roundStartHonba, seatsByWind,
      before, after, delta: payout, riichiPaid: asScores(before.map((score, seat) => this.roundStart[seat] - score)),
      wins, tenpai,
    } };
  }

  private winLimit(event: HuleEvent): string | undefined {
    if (event.damanguan) return event.damanguan === 1 ? '役満' : `${event.damanguan}倍役満`;
    const han = event.fanshu ?? 0;
    if (han >= 13 && this.rule['数え役満あり']) return '数え役満';
    if (han >= 11) return '三倍満';
    if (han >= 8) return '倍満';
    if (han >= 6) return '跳満';
    const base = (event.fu ?? 0) * 2 ** (han + 2);
    if (han >= 5 || base >= 2000 || (base === 1920 && this.rule['切り上げ満貫あり'])) return '満貫';
  }

  private finishMatch(): void {
    const scores = asScores(this.game.model.defen);
    const order = ([0, 1, 2, 3] as Seat[]).sort((a, b) => {
      const score = scores[b] - scores[a];
      if (score) return score;
      return (a + 4 - this.config.dealer) % 4 - (b + 4 - this.config.dealer) % 4;
    });
    this.final = { scores, order };
    this.phase = 'match-end';
  }

  private prepareWall(): PreparedWall {
    const index = this.walls.length;
    const tiles = seededTiles(mixSeed(this.config.seed, index));
    const wall = new Majiang.Shan(this.rule);
    wall._pai = tiles.map((tile) => tile.code);
    wall._baopai = [wall._pai[4]];
    wall._fubaopai = [wall._pai[9]];
    wall._weikaigang = false;
    wall._closed = false;
    const record: RoundWallRecord = {
      index,
      roundWind: this.game?.model.zhuangfeng ?? 0,
      round: (this.game?.model.jushu ?? 0) + 1,
      honba: this.game?.model.changbang ?? 0,
      tiles: clone(tiles),
    };
    this.walls.push(record);
    const prepared = { wall, record };
    this.preparedWalls.push(prepared);
    return prepared;
  }

  private takePreparedWall(): PreparedWall {
    if (this.preparedWalls.length === 0) this.prepareWall();
    return this.preparedWalls.shift()!;
  }

  private fingerprint(): string {
    const model = this.game.model;
    return fnv1a(JSON.stringify({
      phase: this.phase,
      status: this.game._status,
      round: [model.zhuangfeng, model.jushu, model.changbang, model.lizhibang],
      scores: model.defen,
      turn: model.lunban,
      hands: model.shoupai.map((hand) => hand.toString()),
      rivers: model.he.map((river) => river._pai),
      wall: model.shan?._pai,
      replies: this.game._reply,
      cpu: this.cpu.map((pending) => [pending.seat, pending.status]),
      human: this.human?.decision.id ?? null,
      scheduled: this.scheduled.map((transition) => transition.label),
      walls: this.walls.length,
    }));
  }
}

export function createMatch(config: MatchConfig): RecordedMatchEngine {
  if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 0xffff_ffff) {
    throw new Error('seed must be an unsigned 32-bit integer');
  }
  if (![config.dealer, config.human].every((seat) => Number.isInteger(seat) && seat >= 0 && seat < 4)) {
    throw new Error('dealer and human must be valid seats');
  }
  if (config.levels.length !== 4) throw new Error('four CPU levels are required');
  return new EastMatchEngine(config);
}
