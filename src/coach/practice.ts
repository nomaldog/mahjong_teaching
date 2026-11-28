import { board, honba, riichiDeposits } from '../../docs/decision-example.json';
import type { MatchView, PublicEvent, Seat, Tile } from '../engine/types';
import { tileName } from '../ui/Tile';

const positions = ['self', 'right', 'front', 'left'] as const;
const winds = ['東', '南', '西', '北'];
const practiceDecision = 'practice-east1-south-nine';

function practiceHistory(hand: Tile[]): PublicEvent[] {
  const events: PublicEvent[] = [];
  const order = ([0, 1, 2, 3] as Seat[]).sort((a, b) =>
    winds.indexOf(board.seats[positions[a]]) - winds.indexOf(board.seats[positions[b]]),
  );
  for (let index = 0; index < board.turn; index++) {
    for (const seat of order) {
      const position = positions[seat];
      const code = board.rivers[position][index];
      if (!code) continue;
      events.push({ type: 'draw', seat });
      events.push({
        type: 'discard', seat, code, drawn: false,
        riichi: position === board.riichi.seat && index === board.riichi.index,
      });
    }
  }
  events.push({ type: 'draw', seat: 0, code: hand.at(-1)?.code });
  return events;
}

/** The same public position used to independently validate the coach's counts. */
export function createPracticeView(): MatchView {
  const hand = board.hand.map<Tile>((code, index) => ({
    id: `practice-hand-${index}`, code, drawn: index === board.hand.length - 1,
  }));
  return {
    human: 0, player: 0, phase: 'playing', roundWind: 0, round: 1,
    honba, sticks: riichiDeposits, remaining: board.wall,
    players: positions.map((position, index) => {
      const riichi = board.riichi.seat === position;
      return {
        seat: index as Seat, wind: winds.indexOf(board.seats[position]) as Seat, score: board.scores[position],
        concealedCount: index === 0 ? hand.length : 13, melds: [],
        riichi,
        river: board.rivers[position].map((code, tileIndex) => ({
          id: `practice-river-${index}-${tileIndex}`, code,
          riichi: riichi && tileIndex === board.riichi.index,
          sideways: riichi && tileIndex === board.riichi.index,
        })),
      };
    }),
    hand, dora: [{ id: 'practice-dora', code: board.indicator }],
    decision: {
      id: practiceDecision, seat: 0, window: 'draw',
      actions: hand.map(tile => ({
        id: `${tile.id}-discard`, kind: 'discard', tileId: tile.id, label: `${tileName(tile.code)}を切る`,
      })),
    },
    ronRestricted: false, publicEvents: practiceHistory(hand), result: null, final: null,
  };
}
