declare module '@kobalab/majiang-core' {
  export type CoreRule = Record<string, unknown>;

  export interface CoreReply {
    dapai?: string;
    fulou?: string;
    gang?: string;
    hule?: string;
    daopai?: string;
  }

  export class Shoupai {
    static fromString(value: string): Shoupai;
    static valid_pai(value: string): string | undefined;
    static valid_mianzi(value: string): string | undefined;
    constructor(tiles?: string[]);
    _bingpai: Record<string, number[]> & { _: number };
    _fulou: string[];
    _zimo: string | null;
    clone(): Shoupai;
    toString(): string;
    zimo(tile: string, check?: boolean): this;
    dapai(tile: string, check?: boolean): this;
    fulou(meld: string, check?: boolean): this;
    gang(meld: string, check?: boolean): this;
    get_dapai(check?: boolean): string[] | null;
    get_chi_mianzi(tile: string, check?: boolean): string[] | null;
    get_peng_mianzi(tile: string): string[] | null;
    get_gang_mianzi(tile?: string): string[] | null;
    readonly menqian: boolean;
    readonly lizhi: boolean;
  }

  export class Shan {
    constructor(rule: CoreRule);
    _rule: CoreRule;
    _pai: string[];
    _baopai: string[];
    _fubaopai: string[] | null;
    _weikaigang: boolean;
    _closed: boolean;
    zimo(): string;
    gangzimo(): string;
    kaigang(): this;
    close(): this;
    readonly paishu: number;
    readonly baopai: string[];
    readonly fubaopai: string[] | null;
  }

  export class He {
    _pai: string[];
    dapai(tile: string): this;
    fulou(meld: string): this;
    find(tile: string): string | undefined;
  }

  export interface BoardModel {
    title: string;
    player: string[];
    qijia: number;
    zhuangfeng: 0 | 1;
    jushu: number;
    changbang: number;
    lizhibang: number;
    defen: number[];
    shan: { paishu: number; baopai: string[]; fubaopai?: string[] } | null;
    shoupai: Shoupai[];
    he: He[];
    player_id: number[];
    lunban: number;
    menfeng(id: number): number;
  }

  export class Board implements BoardModel {
    constructor(kaiju?: unknown);
    title: string;
    player: string[];
    qijia: number;
    zhuangfeng: 0 | 1;
    jushu: number;
    changbang: number;
    lizhibang: number;
    defen: number[];
    shan: { paishu: number; baopai: string[]; fubaopai?: string[] } | null;
    shoupai: Shoupai[];
    he: He[];
    player_id: number[];
    lunban: number;
    menfeng(id: number): number;
  }

  export class Player {
    constructor();
    _id: number;
    _rule: CoreRule;
    _model: Board;
    _menfeng: number;
    _diyizimo: boolean;
    _n_gang: number;
    _neng_rong: boolean;
    _callback?: (reply?: CoreReply) => void;
    action(message: Record<string, unknown>, callback?: (reply?: CoreReply) => void): void;
    readonly shoupai: Shoupai;
    readonly he: He;
    readonly shan: { paishu: number; baopai: string[] };
    readonly hulepai: string[];
    readonly model: Board;
    get_dapai(hand: Shoupai): string[];
    get_chi_mianzi(hand: Shoupai, tile: string): string[];
    get_peng_mianzi(hand: Shoupai, tile: string): string[];
    get_gang_mianzi(hand: Shoupai, tile?: string): string[];
    allow_lizhi(hand: Shoupai, tile?: string): boolean | string[];
    allow_hule(hand: Shoupai, tile?: string | null, hupai?: boolean): boolean;
    allow_pingju(hand: Shoupai): boolean;
    allow_no_daopai(hand: Shoupai): boolean;
  }

  export interface GameModel {
    qijia: number;
    zhuangfeng: 0 | 1;
    jushu: number;
    changbang: number;
    lizhibang: number;
    defen: number[];
    shan: Shan | null;
    shoupai: Shoupai[];
    he: He[];
    player_id: number[];
    lunban: number;
  }

  export class Game {
    constructor(
      players: Array<{ action(message: Record<string, unknown>, callback?: (reply?: CoreReply) => void): void }>,
      callback?: (record: unknown) => void,
      rule?: CoreRule,
      title?: string,
    );
    _sync: boolean;
    _status: string;
    _reply: CoreReply[];
    _hule: number[];
    _neng_rong: Array<number | boolean>;
    _max_jushu: number;
    _lianzhuang: boolean;
    _no_game: boolean;
    _paipu: { log: Array<Array<Record<string, unknown>>>; defen: number[]; rank: number[] };
    model: GameModel;
    handler: () => void;
    delay(callback: () => void, timeout?: number): void;
    add_paipu(record: Record<string, unknown>): void;
    kaiju(dealer?: number): void;
    qipai(wall?: Shan): void;
    next(): void;
    jieju(): void;
    reply_kaiju(): void;
    reply_qipai(): void;
    reply_zimo(): void;
    reply_dapai(): void;
    reply_fulou(): void;
    reply_gang(): void;
    reply_hule(): void;
    reply_pingju(): void;
    last(): void;
    get_dapai(): string[];
    get_chi_mianzi(wind: number): string[];
    get_peng_mianzi(wind: number): string[];
    get_gang_mianzi(wind?: number): string[];
    allow_lizhi(tile: string): boolean | string[];
    allow_hule(wind?: number): boolean;
    allow_pingju(): boolean;
    static get_dapai(rule: CoreRule, hand: Shoupai): string[];
    static get_chi_mianzi(rule: CoreRule, hand: Shoupai, tile: string, remaining: number): string[];
    static get_peng_mianzi(rule: CoreRule, hand: Shoupai, tile: string, remaining: number): string[];
    static get_gang_mianzi(rule: CoreRule, hand: Shoupai, tile: string | null, remaining: number, kanCount: number): string[];
    static allow_lizhi(rule: CoreRule, hand: Shoupai, tile: string | null, remaining: number, score: number): boolean | string[];
    static allow_hule(
      rule: CoreRule,
      hand: Shoupai,
      tile: string | null,
      roundWind: number,
      seatWind: number,
      hasYaku: boolean,
      canRon?: boolean,
    ): boolean;
  }

  export const Util: {
    xiangting(hand: Shoupai): number;
    xiangting_yiban(hand: Shoupai): number;
    xiangting_qidui(hand: Shoupai): number;
    xiangting_guoshi(hand: Shoupai): number;
    tingpai(hand: Shoupai, evaluator?: (hand: Shoupai) => number): string[];
    hule_param(params?: Record<string, unknown>): Record<string, unknown>;
    hule(hand: Shoupai, tile: string | null, params: Record<string, unknown>): Record<string, unknown> | undefined;
  };

  export function rule(overrides?: CoreRule): CoreRule;

  const Majiang: {
    rule: typeof rule;
    Shoupai: typeof Shoupai;
    Shan: typeof Shan;
    He: typeof He;
    Board: typeof Board;
    Game: typeof Game;
    Player: typeof Player;
    Util: typeof Util;
  };
  export default Majiang;
}

declare module '@kobalab/majiang-ai' {
  import { Player } from '@kobalab/majiang-core';
  export default class AIPlayer extends Player {}
}
