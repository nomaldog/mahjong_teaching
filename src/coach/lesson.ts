import { analyzeCoach } from './analyze';
import { deriveDecisionContext, doraForDiscard } from './decision-context';
import { normalizeTile } from './risk';
import type { CoachDiscard, RiskEvidence, Shape } from './types';
import type { ReviewItem } from '../estimate/types';

const WINDS = ['東', '南', '西', '北'];
const MIN_WAIT_DIFFERENCE = 2;

export type LessonVerdict = 'good' | 'improve' | 'tradeoff' | 'uncertain';

export interface BeginnerLesson {
  item: ReviewItem;
  round: string;
  remaining: number;
  chosen: CoachDiscard;
  alternative?: CoachDiscard;
  alternativeLabel?: string;
  verdict: LessonVerdict;
  headline: string;
  explanation: string;
  next: string;
  assistance?: 'live' | 'hint' | 'none';
  assistanceLabel?: string;
  /** Kept for simple rendering and callers that highlight the relevant threat. */
  safeWind: string | null;
  score: number;
}

interface CandidateLesson extends BeginnerLesson {
  sourceIndex: number;
}

const compareShape = (a: CoachDiscard, b: CoachDiscard) =>
  a.shape.shanten - b.shape.shanten || b.shape.total - a.shape.total;
const discardName = (candidate: CoachDiscard) => candidate.action.label.replace(/を切る$/u, '');

const shapeLabel = (shape: Shape) => shape.shanten === 0
  ? `テンパイ・待ち最大${shape.total}枚`
  : `テンパイまで ${shape.shanten}・受け入れ最大${shape.total}枚`;

const actionCode = (item: ReviewItem, actionId: string) => {
  const action = item.position.decision?.actions.find(candidate => candidate.id === actionId);
  return item.position.hand.find(tile => tile.id === action?.tileId)?.code;
};

const genbutsu = (candidate: CoachDiscard) => candidate.risks.filter(
  risk => risk.riichi && risk.kind === 'genbutsu',
);

const threatened = (candidate: CoachDiscard) => candidate.risks.filter(risk => risk.riichi);

const hasSeat = (risks: RiskEvidence[], seat: number) => risks.some(risk => risk.seat === seat);

function distinctDiscards(item: ReviewItem, analyzed: CoachDiscard[], chosen: CoachDiscard) {
  const byCode = new Map<string, CoachDiscard>();
  for (const candidate of analyzed.filter(value => value.action.kind === 'discard')) {
    const previous = byCode.get(candidate.code);
    if (!previous || candidate.action.id === chosen.action.id) byCode.set(candidate.code, candidate);
  }
  // A pair of physically identical tiles is not a meaningful learning choice.
  return [...byCode.values()].filter(candidate => actionCode(item, candidate.action.id));
}

function materiallyBetter(a: CoachDiscard, b: CoachDiscard) {
  return a.shape.shanten < b.shape.shanten ||
    (a.shape.shanten === b.shape.shanten && a.shape.total >= b.shape.total + MIN_WAIT_DIFFERENCE);
}

function shapeContrast(chosen: CoachDiscard, alternative: CoachDiscard) {
  if (chosen.shape.shanten !== alternative.shape.shanten) {
    const difference = Math.abs(chosen.shape.shanten - alternative.shape.shanten);
    return `${discardName(alternative)}を切った方が、${discardName(chosen)}を切るよりテンパイに${difference}段階近づきます。`;
  }
  const difference = alternative.shape.total - chosen.shape.total;
  if (difference > 0) {
    const kind = chosen.shape.shanten === 0 ? '待ち' : '受け入れ';
    return `${discardName(alternative)}を切ると、同じ向聴で${kind}が最大${difference}枚増えます。`;
  }
  if (difference < 0) {
    const kind = chosen.shape.shanten === 0 ? '待ち' : '受け入れ';
    return `${discardName(chosen)}を切った手は、同じ向聴で${kind}が最大${-difference}枚多い形です。`;
  }
  return `${discardName(chosen)}を切る場合も${discardName(alternative)}を切る場合も、向聴数と上限枚数は同じです。`;
}

function assistance(item: ReviewItem) {
  const value = item.assistance;
  const label = value === 'live' ? 'リアルタイム助言を表示して選択'
    : value === 'hint' ? 'ヒントを確認して選択'
      : value === 'none' ? '助言を開かずに選択'
        : undefined;
  return { value, label };
}

function lessonFor(item: ReviewItem, sourceIndex: number): CandidateLesson | null {
  if (!item.position.decision?.actions.some(action => action.id === item.actionId && action.kind === 'discard')) {
    return null;
  }
  let candidates: CoachDiscard[];
  try {
    candidates = analyzeCoach(item.position).discards;
  } catch {
    return null;
  }
  const chosen = candidates.find(candidate => candidate.action.id === item.actionId);
  if (!chosen) return null;
  const distinct = distinctDiscards(item, candidates, chosen);
  if (distinct.length < 2) return null;

  const ordered = [...distinct].sort(compareShape);
  const fastest = ordered[0];
  const chosenSafe = genbutsu(chosen);
  const threats = threatened(chosen);
  const safeAlternative = [...distinct]
    .filter(candidate => candidate.code !== chosen.code && genbutsu(candidate).some(risk =>
      threats.some(threat => threat.seat === risk.seat && !hasSeat(chosenSafe, risk.seat))))
    .sort((a, b) => genbutsu(b).length - genbutsu(a).length || compareShape(a, b))[0];
  const fasterAlternative = fastest.code !== chosen.code && materiallyBetter(fastest, chosen) ? fastest : undefined;
  const facts = deriveDecisionContext(item.position);
  const doraLeft = (candidate: CoachDiscard) => doraForDiscard(facts, { code: candidate.code }).retained.total;
  const doraContrast = (alternative: CoachDiscard) => {
    const original = doraLeft(chosen);
    const other = doraLeft(alternative);
    return original === other ? '' : `残るドラは今回が${original}枚、対案が${other}枚です。ドラ単独では役になりません。`;
  };
  const hasAvailableRon = (candidate: CoachDiscard) => candidate.shape.shanten === 0 &&
    !candidate.furiten && candidate.ron?.some(option => option.points !== null &&
      candidate.shape.waits.some(wait => wait.remaining > 0 && normalizeTile(wait.code) === normalizeTile(option.code))) === true;
  const aid = assistance(item);
  const base = {
    item,
    round: `${WINDS[item.position.roundWind]}${item.position.round}局${item.position.honba ? `・${item.position.honba}本場` : ''}`,
    remaining: item.position.remaining,
    chosen,
    assistance: aid.value,
    assistanceLabel: aid.label,
    sourceIndex,
  };

  if (safeAlternative) {
    const alternativeSafe = genbutsu(safeAlternative);
    const evidence = alternativeSafe.find(risk =>
      threats.some(threat => threat.seat === risk.seat && !hasSeat(chosenSafe, risk.seat)))!;
    const improvesWithoutTradeoff = compareShape(safeAlternative, chosen) <= 0 &&
      chosenSafe.every(risk => hasSeat(alternativeSafe, risk.seat)) && doraLeft(safeAlternative) >= doraLeft(chosen) &&
      (!hasAvailableRon(chosen) || hasAvailableRon(safeAlternative));
    return {
      ...base,
      alternative: safeAlternative,
      alternativeLabel: `${WINDS[evidence.wind]}家への現物の例`,
      verdict: improvesWithoutTradeoff ? 'improve' : 'tradeoff',
      headline: improvesWithoutTradeoff ? '向聴数と枚数を保てる現物があります' : '手の速さと守備を比べられる一打です',
      explanation: `${shapeContrast(chosen, safeAlternative)}${discardName(safeAlternative)}は立直した${WINDS[evidence.wind]}家の現物で、${discardName(chosen)}は現物と確認できません。${doraContrast(safeAlternative)}`,
      next: improvesWithoutTradeoff ? `立直されたら、手の速さを落とさずに切れる${WINDS[evidence.wind]}家の現物がないか探しましょう。`
        : `立直を受けたら、${WINDS[evidence.wind]}家の現物と手が進む候補を一つずつ比べてみましょう。`,
      safeWind: WINDS[evidence.wind],
      score: 120 + genbutsu(safeAlternative).length,
    };
  }

  if (fasterAlternative) {
    const lostSafety = chosenSafe.find(risk => !hasSeat(genbutsu(fasterAlternative), risk.seat));
    if (lostSafety) {
      return {
        ...base,
        alternative: fasterAlternative,
        alternativeLabel: '手の進みやすさを優先する例',
        verdict: 'tradeoff',
        headline: '守備を優先できています',
        explanation: `${discardName(chosen)}は立直した${WINDS[lostSafety.wind]}家の現物です。${shapeContrast(chosen, fasterAlternative)}${doraContrast(fasterAlternative)}ただし${discardName(fasterAlternative)}は${WINDS[lostSafety.wind]}家の現物と確認できません。候補の良し悪しは待ち枚数だけでは決まりません。`,
        next: '現物で守れる候補と手が進む候補を一つずつ挙げ、両方の差を言葉にしてから選びましょう。',
        safeWind: WINDS[lostSafety.wind],
        score: 115,
      };
    }
    const losesRon = hasAvailableRon(chosen) && fasterAlternative.shape.shanten === 0 &&
      fasterAlternative.ron !== undefined && !hasAvailableRon(fasterAlternative);
    if (doraLeft(chosen) > doraLeft(fasterAlternative) || losesRon) return {
      ...base,
      alternative: fasterAlternative,
      alternativeLabel: '手の進みやすさを優先する例',
      verdict: 'tradeoff',
      headline: losesRon ? '待ち枚数だけではロンできるか分かりません' : '手の速さと残るドラを比べられる一打です',
      explanation: `${shapeContrast(chosen, fasterAlternative)}${doraContrast(fasterAlternative)}${losesRon
        ? 'ただし対案には、立直せずロンできる残り牌を確認できません。' : '和了したときの打点も変わり得ます。'}`,
      next: losesRon ? 'テンパイしたら、待ちだけでなく役とフリテンを先に確かめましょう。'
        : '向聴数と受け入れを比べたら、ドラを切るか残すかも別に確かめましょう。',
      safeWind: null,
      score: 108,
    };
    return {
      ...base,
      alternative: fasterAlternative,
      alternativeLabel: '手を進める対案',
      verdict: 'improve',
      headline: '手を進める具体的な対案があります',
      explanation: `${shapeContrast(chosen, fasterAlternative)}${doraContrast(fasterAlternative)}公開情報から数えられる形の差なので、次はこの順で候補を絞れます。`,
      next: 'まず向聴数が小さくなる打牌を探し、同じ向聴なら受け入れや待ちの上限枚数を比べましょう。',
      safeWind: null,
      score: 90 + Math.max(0, chosen.shape.shanten - fasterAlternative.shape.shanten) * 10,
    };
  }

  const safeThreat = chosenSafe[0];
  const runnerUp = ordered.find(candidate => candidate.code !== chosen.code);
  if (fastest.code === chosen.code && (safeThreat || (runnerUp && materiallyBetter(chosen, runnerUp)))) {
    return {
      ...base,
      alternative: runnerUp,
      alternativeLabel: runnerUp ? '比較した別案' : undefined,
      verdict: 'good',
      headline: safeThreat ? '手の速さを落とさず現物を選べています' : '手の進みやすさを捉えられています',
      explanation: safeThreat
        ? `${discardName(chosen)}を切ると手を進めやすく、立直した${WINDS[safeThreat.wind]}家の現物も切れます。他家への安全は別に確認します。`
        : `${discardName(chosen)}を切ると、公開情報で数えて${shapeLabel(chosen.shape)}の形が残ります。`,
      next: safeThreat
        ? '次も、向聴数を悪化させない現物があるかを先に探してみましょう。'
        : '次も向聴数を先に比べ、同じなら上限枚数の多い候補を探してみましょう。',
      safeWind: safeThreat ? WINDS[safeThreat.wind] : null,
      score: safeThreat ? 80 : 60,
    };
  }

  return {
    ...base,
    alternative: runnerUp,
    alternativeLabel: runnerUp ? '比較した別案' : undefined,
    verdict: 'uncertain',
    headline: '形だけでは優劣は決まりません',
    explanation: runnerUp
      ? `${shapeContrast(chosen, runnerUp)}この差だけでは和了率や最終的な正解は決まりません。`
      : '公開情報から、はっきりした対案を一つに絞れませんでした。',
    next: threats.length
      ? '立直者ごとの現物を確認し、手の進み方と別々に比べましょう。'
      : '向聴数・上限枚数・役の見込みを一つずつ確認して選びましょう。',
    safeWind: null,
    score: 10,
  };
}

/** Select the most instructive supported decision, not merely the latest one. */
export function selectBeginnerLesson(items: ReviewItem[]): BeginnerLesson | null {
  const lessons = items.map(lessonFor).filter((lesson): lesson is CandidateLesson => lesson !== null);
  lessons.sort((a, b) => b.score - a.score || a.sourceIndex - b.sourceIndex);
  return lessons[0] ?? null;
}

/** At a round result, never make the player guess why a different round's hand appeared. */
export function reviewItemsForRound(items: ReviewItem[], round: Pick<ReviewItem['position'], 'roundWind' | 'round' | 'honba'>) {
  return items.filter(({ position }) => position.roundWind === round.roundWind &&
    position.round === round.round && position.honba === round.honba);
}

/** Emphasis reflects the concrete teaching comparison, not a rating of the player. */
export function lessonEmphasis({ verdict, chosen, alternative, safeWind }: BeginnerLesson) {
  if (verdict === 'tradeoff' || verdict === 'uncertain' || !alternative) return 'none';
  const shantenGap = Math.abs(chosen.shape.shanten - alternative.shape.shanten);
  const tilesGap = Math.abs(chosen.shape.total - alternative.shape.total);
  if (shantenGap >= 2 || (!shantenGap && tilesGap >= 8)) return 'strong';
  if (shantenGap === 1 || tilesGap >= 4 || safeWind !== null) return 'medium';
  return 'subtle';
}

export function retryChoice(reference: ReviewItem | undefined, current: ReviewItem | undefined) {
  if (!reference || !current || reference === current) return null;
  const previous = actionCode(reference, reference.actionId);
  const next = actionCode(current, current.actionId);
  if (!previous || !next) return null;
  return { previous, current: next, changed: previous !== next };
}
