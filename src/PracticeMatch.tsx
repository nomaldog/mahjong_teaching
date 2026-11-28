import { useRef, useState } from 'react';
import { createPracticeView } from './coach/practice';
import type { Levels, MatchView } from './engine/types';
import { recordReview } from './estimate/position';
import type { ReviewItem } from './estimate/types';
import GameScreen from './ui/GameScreen';

const NO_CPUS: Levels = ['beginner', 'beginner', 'beginner', 'beginner'];

/** Fixed public position, played separately from any saved live match. */
export default function PracticeMatch() {
  const [view, setView] = useState(createPracticeView);
  const [review, setReview] = useState<ReviewItem[]>([]);
  const committed = useRef(false);
  const restart = () => {
    committed.current = false;
    setView(createPracticeView());
    setReview([]);
  };
  const discard = (decisionId: string, actionId: string) => {
    if (committed.current || view.decision?.id !== decisionId) return;
    const action = view.decision.actions.find(candidate => candidate.id === actionId && candidate.kind === 'discard');
    const tile = view.hand.find(candidate => candidate.id === action?.tileId);
    if (!tile) return;
    const item = recordReview(view, actionId);
    if (item) setReview([item]);
    committed.current = true;
    setView((before): MatchView => ({
      ...before,
      hand: before.hand.filter(candidate => candidate.id !== tile.id),
      players: before.players.map(player => player.seat === before.human
        ? { ...player, concealedCount: player.concealedCount - 1, river: [...player.river, tile] }
        : player),
      decision: null,
    }));
  };
  return <GameScreen view={view} levels={NO_CPUS} hasResume={false} busy={false}
    notice={null} review={review} canUndo={committed.current} onUndo={restart}
    onStart={restart} onResume={restart} onAction={discard} onNext={restart} onHome={restart}
    onLevels={() => {}} onPause={() => {}} practice />;
}
