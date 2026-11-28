import { useId, useMemo } from 'react';
import { analyzeCoach } from '../coach/analyze';
import type { CoachDiscard, Shape } from '../coach/types';
import type { ReviewItem } from '../estimate/types';
import TileFace, { tileName } from './Tile';
import './beginner-review.css';

const WINDS = ['東', '南', '西', '北'];
const compareShape = (a: CoachDiscard, b: CoachDiscard) =>
  a.shape.shanten - b.shape.shanten || b.shape.total - a.shape.total;
const safeAgainst = (candidate: CoachDiscard) => candidate.risks.filter(risk => risk.riichi && risk.kind === 'genbutsu');

export function describeBeginnerReview(items: ReviewItem[]) {
  const item = items.find(candidate => candidate.position.decision?.actions.some(action =>
    action.id === candidate.actionId && action.kind === 'discard'));
  if (!item) return null;
  const candidates = analyzeCoach(item.position).discards.filter(candidate => candidate.action.kind === 'discard');
  const chosen = candidates.find(candidate => candidate.action.id === item.actionId);
  if (!chosen) return null;
  const alternative = candidates.filter(candidate => candidate.code !== chosen.code && compareShape(candidate, chosen) < 0)
    .sort(compareShape)[0];
  const chosenSafety = safeAgainst(chosen);
  const alternateSafety = alternative ? safeAgainst(alternative) : [];
  const givesUp = alternative && chosenSafety.find(risk => !alternateSafety.some(safe => safe.seat === risk.seat));
  return {
    round: `${WINDS[item.position.roundWind]}${item.position.round}局${item.position.honba ? `・${item.position.honba}本場` : ''}`,
    remaining: item.position.remaining,
    chosen,
    alternative,
    safeWind: givesUp ? WINDS[givesUp.wind] : null,
    next: item.position.players.some(player => player.seat !== item.position.human && player.riichi)
      ? '相手が立直したら、その相手が捨てた牌（現物）を先に探し、その中から手が進みやすい牌を見比べましょう。'
      : 'まず「テンパイまで」の数字が小さい牌を探しましょう。数字が同じなら、待ちや受け入れが多いほうを見比べます。',
  };
}

function shapeLabel(shape: Shape) {
  if (shape.shanten === 0) return `テンパイ・待ち最大${shape.total}枚`;
  return `テンパイまで ${shape.shanten}・受け入れ最大${shape.total}枚`;
}

function Choice({ label, discard }: { label: string; discard: CoachDiscard }) {
  return <li className="beginner-review__choice">
    <TileFace code={discard.code} decorative />
    <div>
      <small>{label}</small>
      <strong>{tileName(discard.code)}を切る</strong>
      <span>{shapeLabel(discard.shape)}</span>
    </div>
  </li>;
}

export default function BeginnerReview({ items }: { items: ReviewItem[] }) {
  const heading = useId();
  const tip = useMemo(() => describeBeginnerReview(items), [items]);
  if (!tip) return null;
  return <section className="beginner-review" aria-labelledby={heading}>
    <header className="beginner-review__heading">
      <h2 id={heading}>打牌のふり返り</h2>
      <span>{tip.round}・残り{tip.remaining}枚のとき</span>
    </header>
    <ul className="beginner-review__choices">
      <Choice label="今回の打牌" discard={tip.chosen} />
      {tip.alternative && <Choice label="手の進みやすさを優先する例" discard={tip.alternative} />}
    </ul>
    {tip.safeWind && <p>{tileName(tip.chosen.code)}は{tip.safeWind}家への現物です。上の対案は待ちや受け入れが良くても、{tip.safeWind}家への現物とは確認できません。</p>}
    <p className="beginner-review__next"><strong>次に試すこと</strong>{tip.next}</p>
    <p className="beginner-review__note">枚数は見えていない牌の上限です。この差だけで和了率や打牌の正解は決まりません。</p>
  </section>;
}
