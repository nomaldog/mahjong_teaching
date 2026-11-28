import type { CoachObservation } from '../coach/types';
import type { Action, Assistance, EstimateWindow, PublicEvent, Seat } from '../engine/types';

export type { EstimateWindow, PublicEvent } from '../engine/types';

/** Whitelisted independently of the saved match. All arrays are in absolute seat order. */
export interface EstimatePosition extends CoachObservation {
  sticks: number;
  player: Seat;
  window: EstimateWindow;
  events?: PublicEvent[];
}

export interface Candidate {
  action: Action;
  /** Concrete legal discard after a chi or pon, when specified. */
  afterDiscard?: string;
}

/** One independently drawn possible world, never a real match wall. */
export interface World {
  hands: [string[], string[], string[], string[]];
  /** Next live draw at index 0. */
  live: string[];
  /** Current core wall prefix. After k replacement draws, dora starts at 4-k, ura at 9-k. */
  dead: string[];
  /** Optional witness for the history that leads to the sampled position. */
  initialHands?: World['hands'];
  eventDraws?: Record<number, string>;
}

export interface Outcome {
  delta: number;
  gain: number;
  /** Positive magnitude of points paid, including new own riichi deposits. */
  loss: number;
  riichiPaid: number;
  won: boolean;
  dealtIn: boolean;
  immediateRon: Seat[];
}

export interface ReviewItem {
  position: EstimatePosition;
  actionId: string;
  label: string;
  /** Omitted for older logs where opening the assistant was not recorded. */
  assistance?: Assistance;
}

export const BUDGET_SAMPLES = { quick: 128, deep: 1024, precise: 4096 } as const;
export type Budget = keyof typeof BUDGET_SAMPLES;

export interface EstimateRequest {
  position: EstimatePosition;
  candidates: Candidate[];
  seed: number;
  budget: Budget;
}

export type Interval = { low: number; high: number; half: number };

export interface CandidateEstimate {
  id: string;
  mean: number;
  gainMean: number;
  lossMean: number;
  gainHits: number;
  lossHits: number;
  gainInterval: Interval;
  lossInterval: Interval;
  /** Portion of lossMean attributable to riichi deposits paid in the rollout. */
  riichiPaidMean: number;
  interval: Interval;
  won: number;
  dealtIn: number;
  immediate: number;
  immediateSeats: number[];
  winInterval: Interval;
  dealInInterval: Interval;
}

export interface PairedDifference {
  a: string;
  b: string;
  mean: number;
  interval: Interval;
  winRateDelta: number;
  dealInRateDelta: number;
}

export interface EstimateResult {
  status: 'complete' | 'held';
  version: string;
  n: number;
  attempts: number;
  target: number;
  candidates: CandidateEstimate[];
  differences: PairedDifference[];
  reason?: 'candidates' | 'not-enough-worlds' | 'time' | 'error';
}
