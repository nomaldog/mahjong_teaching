import type { Action, MatchView, PlayerView, Seat, Tile } from '../engine/types';
import { coachObservation } from './analyze';
import { countVisible } from './risk';
import { analyzeDiscardShapes } from './shapes';
import type { EffectiveTile } from './types';

export interface EfficiencyDrill {
  id: string;
  title: string;
  focus: string;
}

export interface EfficiencyChoice {
  actionId: string;
  code: string;
  shanten: number;
  total: number;
  waits: EffectiveTile[];
}

export interface EfficiencyFeedback {
  selected: EfficiencyChoice;
  best: EfficiencyChoice;
  tied: EfficiencyChoice[];
  verdict: 'best' | 'shanten' | 'ukeire';
}

/** Public lesson metadata deliberately contains no answer key. */
export const EFFICIENCY_DRILLS = [
  {
    id: 'shorten-distance',
    title: 'まず向聴数を進める',
    focus: '受け入れ枚数の前に、テンパイまでの距離が短くなる打牌を探します。',
  },
  {
    id: 'compare-ukeire',
    title: '同じ向聴数なら受け入れ',
    focus: '距離が同じ候補は、有効牌の種類と残り枚数を比べます。',
  },
  {
    id: 'subtract-visible',
    title: '見えている牌を引いて数える',
    focus: '手牌と河に見えている牌を引き、実際に残る有効牌を数えます。',
  },
  {
    id: 'tenpai-waits',
    title: 'テンパイ後の待ちを比べる',
    focus: 'どちらもテンパイなら、待ちの種類と残り枚数を比べます。',
  },
] as const satisfies readonly EfficiencyDrill[];

interface DrillBoard {
  hand: readonly string[];
  rivers?: readonly (readonly string[])[];
  dora?: readonly string[];
}

const DRILL_BOARDS: readonly DrillBoard[] = [
  {
    hand: 'm1 m2 m3 m4 m5 m6 p2 p2 p3 p4 s6 s7 z1 z2'.split(' '),
    dora: ['z6'],
  },
  {
    hand: 'm1 m2 m3 m4 m5 m5 m6 p2 p3 s2 s8 z1 z1 z7'.split(' '),
    dora: ['z6'],
  },
  {
    hand: 'm1 m2 m3 m4 m5 m6 m7 m8 m9 p1 p2 p3 z1 z2'.split(' '),
    rivers: [[], ['z2'], ['z2'], ['z2']],
    dora: ['s9'],
  },
  {
    hand: 'm2 m3 m4 m6 m7 m8 p4 p5 s5 s5 s6 s7 s8 p5'.split(' '),
    dora: ['m9'],
  },
];

function tiles(codes: readonly string[], prefix: string): Tile[] {
  return codes.map((code, index) => ({ id: `${prefix}-${index}`, code }));
}

function playersFor(index: number, hand: Tile[], board: DrillBoard): PlayerView[] {
  return ([0, 1, 2, 3] as Seat[]).map(seat => ({
    seat,
    wind: seat,
    score: 25_000,
    river: tiles(board.rivers?.[seat] ?? [], `efficiency-${index}-river-${seat}`),
    melds: [],
    concealedCount: seat === 0 ? hand.length : 13,
    riichi: false,
  }));
}

/** Build one fixed, fully public virtual position. The answer is calculated only by evaluateEfficiency. */
export function createEfficiencyView(index: number): MatchView {
  const board = DRILL_BOARDS[index];
  const drill = EFFICIENCY_DRILLS[index];
  if (!board || !drill || !Number.isInteger(index)) {
    throw new RangeError(`Unknown efficiency drill index: ${index}`);
  }
  const hand = tiles(board.hand, `efficiency-${drill.id}-hand`).map((tile, tileIndex, all) => ({
    ...tile,
    drawn: tileIndex === all.length - 1,
  }));
  const actions: Action[] = hand.map(tile => ({
    id: `${tile.id}-discard`,
    kind: 'discard',
    tileId: tile.id,
    label: `${tile.code}を切る`,
  }));
  return {
    human: 0,
    phase: 'playing',
    roundWind: 0,
    round: 1,
    honba: 0,
    sticks: 0,
    remaining: 56,
    player: 0,
    players: playersFor(index, hand, board),
    hand,
    dora: tiles(board.dora ?? [], `efficiency-${index}-dora`),
    decision: { id: `efficiency-${drill.id}-decision`, seat: 0, window: 'draw', actions },
    ronRestricted: false,
    publicEvents: [],
    result: null,
    final: null,
  };
}

function copyChoice(choice: EfficiencyChoice): EfficiencyChoice {
  return { ...choice, waits: choice.waits.map(wait => ({ ...wait })) };
}

/**
 * Compare a physical discard action with every distinct tile code in this observation.
 * Duplicate copies share one mathematical result; either physical action is accepted.
 */
export function evaluateEfficiency(view: MatchView, actionId: string): EfficiencyFeedback | null {
  const decision = view.decision;
  if (!decision || decision.seat !== view.human || !actionId) return null;
  const selectedAction = decision.actions.find(action => action.id === actionId);
  if (!selectedAction || selectedAction.kind !== 'discard' || !selectedAction.tileId) return null;
  const selectedTile = view.hand.find(tile => tile.id === selectedAction.tileId);
  if (!selectedTile) return null;

  const observation = coachObservation(view);
  const analyzed = analyzeDiscardShapes(observation, countVisible(observation));
  const byCode = new Map<string, EfficiencyChoice>();
  for (const candidate of analyzed) {
    if (byCode.has(candidate.code)) continue;
    byCode.set(candidate.code, {
      actionId: candidate.action.id,
      code: candidate.code,
      shanten: candidate.shape.shanten,
      total: candidate.shape.total,
      waits: candidate.shape.waits.map(wait => ({ ...wait })),
    });
  }
  const selectedByCode = byCode.get(selectedTile.code);
  if (!selectedByCode) return null;
  const choices = [...byCode.values()];
  const minimumShanten = Math.min(...choices.map(choice => choice.shanten));
  const maximumUkeire = Math.max(...choices
    .filter(choice => choice.shanten === minimumShanten)
    .map(choice => choice.total));
  const tied = choices.filter(choice =>
    choice.shanten === minimumShanten && choice.total === maximumUkeire);
  const best = tied[0];
  if (!best) return null;
  const selected = copyChoice({ ...selectedByCode, actionId: selectedAction.id });
  return {
    selected,
    best: copyChoice(best),
    tied: tied.map(copyChoice),
    verdict: tied.some(choice => choice.code === selected.code)
      ? 'best'
      : selected.shanten > minimumShanten ? 'shanten' : 'ukeire',
  };
}
