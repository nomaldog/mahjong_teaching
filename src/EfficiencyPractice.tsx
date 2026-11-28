import { useMemo, useRef, useState } from 'react';
import { createEfficiencyView, EFFICIENCY_DRILLS, evaluateEfficiency } from './coach/efficiency-practice';
import type { EfficiencyFeedback } from './coach/efficiency-practice';
import type { Levels, MatchView } from './engine/types';
import GameScreen from './ui/GameScreen';

const NO_CPUS: Levels = ['beginner', 'beginner', 'beginner', 'beginner'];

export default function EfficiencyPractice() {
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState<EfficiencyFeedback | null>(null);
  const [firstAnswers, setFirstAnswers] = useState<Record<number, boolean>>({});
  const committing = useRef(false);
  const drill = EFFICIENCY_DRILLS[index];
  const initial = useMemo(() => createEfficiencyView(index), [index]);
  const selectedId = feedback?.selected.actionId;
  const action = initial.decision?.actions.find(candidate => candidate.id === selectedId);
  const tile = initial.hand.find(candidate => candidate.id === action?.tileId);
  const view: MatchView = tile ? {
    ...initial,
    hand: initial.hand.filter(candidate => candidate.id !== tile.id),
    players: initial.players.map(player => player.seat === initial.human
      ? { ...player, concealedCount: player.concealedCount - 1, river: [...player.river, tile] } : player),
    decision: null,
  } : initial;

  function retake() {
    committing.current = false;
    setFeedback(null);
  }

  function advance() {
    if (!feedback) return;
    retake();
    if (index + 1 < EFFICIENCY_DRILLS.length) setIndex(index + 1);
    else {
      setIndex(0);
      setFirstAnswers({});
    }
  }

  function discard(decisionId: string, actionId: string) {
    if (committing.current || initial.decision?.id !== decisionId) return;
    const answer = evaluateEfficiency(initial, actionId);
    if (!answer) return;
    committing.current = true;
    setFeedback(answer);
    setFirstAnswers(previous => Object.hasOwn(previous, index) ? previous : {
      ...previous, [index]: answer.verdict === 'best',
    });
  }

  return <GameScreen view={view} levels={NO_CPUS} hasResume={false} busy={false}
    notice={null} canUndo={false} onUndo={retake} onStart={retake} onResume={retake}
    onAction={discard} onNext={advance} onHome={retake} onLevels={() => {}} onPause={() => {}}
    practice onPracticeExit={() => { window.location.hash = ''; }}
    efficiency={{ index, title: drill.title, focus: drill.focus, total: EFFICIENCY_DRILLS.length,
      feedback, firstCorrect: Object.values(firstAnswers).filter(Boolean).length }} />;
}
