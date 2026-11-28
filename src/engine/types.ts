export type Seat = 0 | 1 | 2 | 3;
export type Difficulty = 'beginner' | 'intermediate' | 'advanced';
export type Scores = [number, number, number, number];
export type Levels = [Difficulty, Difficulty, Difficulty, Difficulty];

export interface MatchConfig {
  seed: number;
  dealer: Seat;
  human: Seat;
  levels: Levels;
}

/** Codes follow Majiang: m/p/s1-9, m/p/s0 is red five, z1-7. */
export interface Tile {
  id: string;
  code: string;
  drawn?: boolean;
  riichi?: boolean;
  called?: boolean;
  sideways?: boolean;
  concealed?: boolean;
}

export interface PlayerView {
  seat: Seat;
  wind: Seat;
  score: number;
  river: Tile[];
  melds: Tile[][];
  /** The own seat's public melds, including call direction, for shape calculation. */
  meldCodes?: string[];
  concealedCount: number;
  riichi: boolean;
}

export type ActionKind = 'discard' | 'riichi' | 'chi' | 'pon' | 'kan' | 'ron' | 'tsumo' | 'pass' | 'abort';
export type EstimateWindow = 'draw' | 'discard' | 'after-call' | 'kan';

/** Public events only. Other seats' draws have no tile code. */
export type PublicEvent =
  | { type: 'draw'; seat: Seat; code?: string; replacement?: boolean }
  | { type: 'discard'; seat: Seat; code: string; drawn: boolean; riichi: boolean }
  | { type: 'meld' | 'kan'; seat: Seat; meld: string }
  | { type: 'dora'; code: string };

export interface Action {
  id: string;
  kind: ActionKind;
  tileId?: string;
  tiles?: string[];
  /** Core notation for a legal meld made from this seat's known tiles. */
  meld?: string;
  label: string;
}

export interface Decision {
  id: string;
  seat: Seat;
  actions: Action[];
  /** The public discard or tile involved in a call window. */
  offered?: Tile;
  from?: Seat;
  window?: EstimateWindow;
}

export type ScoredYaku = { name: string } & ({ han: number } | { yakuman: number });

export interface WinSettlement {
  winner: Seat;
  from: Seat | null;
  hand: Tile[];
  melds: Tile[][];
  uraIndicators: string[];
  yaku: ScoredYaku[];
  fu?: number;
  han?: number;
  limit?: string;
  handPoints: number;
  honbaPoints: number;
  depositPoints: number;
  /** Core result amounts mapped from round wind to permanent seat. */
  delta: Scores;
}

export interface RoundSettlement {
  roundWind: Seat;
  round: number;
  /** Honba at the start of the round just settled, not the next round's counter. */
  honba: number;
  seatsByWind: [Seat, Seat, Seat, Seat];
  /** Scores immediately before payout, after any riichi deposits. */
  before: Scores;
  after: Scores;
  delta: Scores;
  riichiPaid: Scores;
  wins: WinSettlement[];
  /** Only a regular wall exhaustion publishes a tenpai/noten distinction. */
  tenpai?: Seat[];
}

export interface RoundResult {
  title: string;
  details: string[];
  delta: Scores;
  settlement: RoundSettlement;
}

export interface FinalResult {
  scores: Scores;
  /** Seat IDs in placement order. */
  order: Seat[];
}

export interface MatchView {
  human: Seat;
  phase: 'playing' | 'round-end' | 'match-end';
  roundWind: 0 | 1;
  round: number;
  honba: number;
  sticks: number;
  remaining: number;
  player: Seat;
  players: PlayerView[];
  hand: Tile[];
  dora: Tile[];
  decision: Decision | null;
  /** Own same-turn / riichi furiten state, never another seat's. */
  ronRestricted?: boolean;
  publicEvents?: PublicEvent[];
  result: RoundResult | null;
  final: FinalResult | null;
}

export type Assistance = 'live' | 'hint' | 'none';

export type MatchEvent =
  | { type: 'action'; decisionId: string; actionId: string; assistance?: Assistance }
  | { type: 'next' }
  | { type: 'levels'; levels: Levels };

/** The controller sees only the public view and human's own observation. */
export interface MatchEngine {
  view(): MatchView;
  /** Attempt one validated human action or a next-round command. */
  apply(event: MatchEvent): boolean;
  /** Advance one CPU/automatic step. Returns false when waiting. */
  step(): boolean;
}
