import type { MatchView } from '../engine/types';
import { analyzeCallShapes, analyzeDiscardShapes } from './shapes';
import { assessRisk, countVisible } from './risk';
import type { CoachAnalysis, CoachObservation } from './types';

/** Select only documented observations. The coach never receives a match engine or save log. */
export function coachObservation(view: MatchView): CoachObservation {
  const { human, roundWind, round, honba, remaining, players, hand, dora, decision, ronRestricted } = view;
  return { human, roundWind, round, honba, remaining, players, hand, dora, decision, ronRestricted };
}

export function analyzeCoach(observation: CoachObservation): CoachAnalysis {
  const visibility = countVisible(observation);
  return {
    visibility,
    discards: analyzeDiscardShapes(observation, visibility).map(discard => ({
      ...discard, risks: assessRisk(observation, discard.code, visibility),
    })),
    calls: analyzeCallShapes(observation, visibility),
  };
}
