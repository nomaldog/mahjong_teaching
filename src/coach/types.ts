import type { Action, MatchView, Seat } from '../engine/types';

/** Only information observable from the human seat. No seed, wall order or opponent hands. */
export type CoachObservation = Pick<MatchView, 'human' | 'roundWind' | 'round' | 'honba' | 'remaining' | 'players' | 'hand' | 'dora' | 'decision' | 'ronRestricted'>;

export interface EffectiveTile {
  code: string;
  remaining: number;
}

export interface Shape {
  shanten: number;
  form: 'normal' | 'pairs' | 'orphans';
  waits: EffectiveTile[];
  total: number;
  /** Groups from one possible decomposition, not necessarily the only route. */
  blocks?: string[][];
}

export interface RonOption {
  code: string;
  yaku: string[];
  points: number | null;
}

export interface RiichiComparison {
  dama: RonOption[];
  riichi: RonOption[];
  furiten: boolean;
  deposit: 1000;
}

export interface DiscardShape {
  action: Action;
  code: string;
  drawn: boolean;
  shape: Shape;
  ron?: RonOption[];
  furiten?: boolean;
  /** 未確定の裏ドラ・一発は含めない。 */
  comparison?: RiichiComparison;
}

export interface CallShape {
  action: Action;
  shape: Shape | null;
  afterDiscard?: string;
  yaku: string[];
  notes: string[];
}

export type RiskKind = 'genbutsu' | 'suji' | 'wall' | 'unknown';

export interface RiskEvidence {
  seat: Seat;
  wind: Seat;
  riichi: boolean;
  kind: RiskKind;
  text: string;
  riverIds: string[];
}

export interface CoachDiscard extends DiscardShape {
  risks: RiskEvidence[];
}

export interface CoachAnalysis {
  discards: CoachDiscard[];
  calls: CallShape[];
  visibility: Record<string, number>;
}

export interface CoachMark {
  seat?: Seat;
  riverIds: string[];
}
