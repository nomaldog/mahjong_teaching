import type { PlayerView, Seat, Tile } from '../engine/types';
import { normalizeTile } from './risk';
import type { CoachObservation } from './types';

export interface DoraCount {
  indicator: number;
  red: number;
  total: number;
}

export interface DoraPair {
  id: string;
  indicator: string;
  dora: string;
}

export interface OpponentFacts {
  seat: Seat;
  wind: Seat;
  riichi: boolean;
  openMelds: number;
  closedKans: number;
  honorYaku: { code: string; han: number }[];
}

type ScoreFacts = {
  own: number;
  wind: Seat;
  rank: number;
  tied: number;
  toLeader: number;
  leadOverNext: number;
};

export interface DecisionFacts {
  dora: DoraPair[];
  ownDora: DoraCount;
  score: ScoreFacts | null;
  remaining: number;
  ownDiscards: number;
  opponents: OpponentFacts[];
}

/** Actual dora cycles separately for suit ranks, winds and dragons. */
export function doraForIndicator(code: string): string | null {
  const normalized = normalizeTile(code);
  if (!/^(?:[mps][1-9]|z[1-7])$/.test(normalized)) return null;
  const [suit, value] = normalized;
  const rank = Number(value);
  return suit !== 'z' ? suit + (rank % 9 + 1)
    : rank <= 4 ? 'z' + (rank % 4 + 1) : 'z' + ((rank - 4) % 3 + 5);
}

function countDora(tile: Pick<Tile, 'code'>, pairs: DoraPair[]): DoraCount {
  const indicator = pairs.filter(pair => pair.dora === normalizeTile(tile.code)).length;
  const red = Number(/^[mps]0$/.test(tile.code));
  return { indicator, red, total: indicator + red };
}

function addDora(a: DoraCount, b: DoraCount): DoraCount {
  return { indicator: a.indicator + b.indicator, red: a.red + b.red, total: a.total + b.total };
}

function opponentFacts(player: PlayerView, roundWind: Seat): OpponentFacts {
  const open = player.melds.filter(meld => meld.length >= 3 && meld.every(tile => !tile.concealed));
  const closedKans = player.melds.filter(meld => meld.length === 4 && meld.some(tile => tile.concealed)).length;
  // An exposed honor triplet is a fact about the meld, never a claim about
  // another player's concealed hand, tenpai, or final scoring.
  const honorYaku = open.flatMap(meld => {
    const code = normalizeTile(meld[0].code);
    if (!/^z[1-7]$/.test(code) || meld.some(tile => normalizeTile(tile.code) !== code)) return [];
    const rank = Number(code[1]);
    const han = rank >= 5 ? 1 : Number(rank === roundWind + 1) + Number(rank === player.wind + 1);
    return han ? [{ code, han }] : [];
  });
  return { seat: player.seat, wind: player.wind, riichi: player.riichi, openMelds: open.length, closedKans, honorYaku };
}

function scoreFacts(view: CoachObservation, own: PlayerView): ScoreFacts {
  const scores = view.players.map(player => player.score);
  const below = scores.filter(score => score < own.score);
  const above = scores.filter(score => score > own.score);
  const tied = scores.filter(score => score === own.score).length;
  return {
    own: own.score, wind: own.wind, rank: above.length + 1, tied,
    toLeader: above.length ? Math.max(...above) - own.score : 0,
    leadOverNext: above.length || tied !== 1 || !below.length ? 0 : own.score - Math.max(...below),
  };
}

/** Adapts already visible board data only. No unseen tiles or inferred probabilities. */
export function deriveDecisionContext(view: CoachObservation): DecisionFacts {
  const dora = view.dora.flatMap(tile => {
    if (tile.concealed) return [];
    const code = doraForIndicator(tile.code);
    return code ? [{ id: tile.id, indicator: tile.code, dora: code }] : [];
  });
  const own = view.players.find(player => player.seat === view.human);
  const ownDora = [...view.hand, ...(own?.melds.flat() ?? [])].reduce(
    (count, tile) => addDora(count, countDora(tile, dora)), { indicator: 0, red: 0, total: 0 },
  );
  const opponents = view.players.filter(player => player.seat !== view.human)
    .map(player => opponentFacts(player, view.roundWind))
    .sort((a, b) => Number(b.riichi) - Number(a.riichi) || b.openMelds - a.openMelds || a.wind - b.wind);

  return { dora, ownDora, opponents, remaining: view.remaining, ownDiscards: own?.river.length ?? 0,
    score: own ? scoreFacts(view, own) : null };
}

/** Subtract only the concrete tile being compared, not every copy of its face. */
export function doraForDiscard(facts: DecisionFacts, tile: Pick<Tile, 'code'>) {
  const discarded = countDora(tile, facts.dora);
  const retained = {
    indicator: facts.ownDora.indicator - discarded.indicator,
    red: facts.ownDora.red - discarded.red,
    total: facts.ownDora.total - discarded.total,
  };
  return { discarded, retained };
}
