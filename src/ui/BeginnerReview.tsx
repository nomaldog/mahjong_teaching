import { useId, useMemo } from 'react';
import { lessonEmphasis, retryChoice, selectBeginnerLesson } from '../coach/lesson';
import type { RehearsalAttempt } from '../coach/rehearsal-log';
import type { CoachDiscard } from '../coach/types';
import type { ReviewItem } from '../estimate/types';
import TileFace, { tileName } from './Tile';
import './beginner-review.css';

const VERDICT_LABEL = {
  good: '良かった判断', improve: '見直せる点', tradeoff: '比べるポイント', uncertain: '優劣は保留',
} as const;

export function describeBeginnerReview(items: ReviewItem[]) {
  return selectBeginnerLesson(items);
}

function Choice({ label, discard }: { label: string; discard: CoachDiscard }) {
  return <li className="beginner-review__choice">
    <TileFace code={discard.code} decorative />
    <div>
      <small>{label}</small>
      <strong>{tileName(discard.code)}を切る</strong>
    </div>
    <p className="beginner-review__metrics">
      <span>{discard.shape.shanten === 0 ? <b>テンパイ</b> : <>テンパイまで <b>{discard.shape.shanten}</b></>}</span>
      <span>{discard.shape.shanten === 0 ? '待ち' : '受け入れ'}最大<b>{discard.shape.total}</b>枚</span>
    </p>
  </li>;
}

export interface BeginnerReviewProps {
  items: ReviewItem[];
  /** Original attempt when `items` contains a separate retry attempt. */
  reference?: ReviewItem;
  onRetry?: (item: ReviewItem) => void;
  findLastRehearsal?: (item: ReviewItem) => RehearsalAttempt | undefined;
}

export default function BeginnerReview({ items, reference, onRetry, findLastRehearsal }: BeginnerReviewProps) {
  const heading = useId();
  const tip = useMemo(() => describeBeginnerReview(items), [items]);
  const retried = useMemo(() => retryChoice(reference, tip?.item), [reference, tip]);
  if (!tip) return null;
  const previous = findLastRehearsal?.(tip.item);
  const previousAction = tip.item.position.decision?.actions.find(action => action.id === previous?.actionId);
  const previousTile = tip.item.position.hand.find(tile => tile.id === previousAction?.tileId);
  return <section className={`beginner-review beginner-review--${tip.verdict}`} aria-labelledby={heading}
    data-review-verdict={tip.verdict} data-review-emphasis={lessonEmphasis(tip)}>
    <header className="beginner-review__heading">
      <h2 id={heading}>打牌のふり返り</h2>
      <span>{tip.round}・残り{tip.remaining}枚のとき</span>
    </header>
    <p className="beginner-review__headline">
      <span className="beginner-review__verdict">{VERDICT_LABEL[tip.verdict]}</span>
      <strong>{tip.headline}</strong>
    </p>
    {tip.assistanceLabel && <p className="beginner-review__provenance">{tip.assistanceLabel}</p>}
    {retried && <p className="beginner-review__retry-change">
      <strong>解き直し</strong> 前回は{tileName(retried.previous)}、今回は{tileName(retried.current)}を選びました。
      {!retried.changed && ' 同じ判断をもう一度選んでいます。'}
    </p>}
    <ul className="beginner-review__choices">
      <Choice label="今回の打牌" discard={tip.chosen} />
      {tip.alternative && <Choice label={tip.alternativeLabel ?? '比較した別案'} discard={tip.alternative} />}
    </ul>
    <p className="beginner-review__explanation">{tip.explanation}</p>
    <p className="beginner-review__next"><strong>次に試すこと</strong>{tip.next}</p>
    {onRetry && <button type="button" className="beginner-review__retry" onClick={() => onRetry(tip.item)}>
      この局面を解き直す
    </button>}
    {previous && previousTile && <p className="beginner-review__provenance" data-testid="rehearsal-history">
      解き直し {previous.count}回・前回は{previous.assistance === 'none' ? '助言を開かず' : '助言を表示して'}{tileName(previousTile.code)}を選択
    </p>}
    <p className="beginner-review__note">枚数は見えていない牌の上限です。</p>
  </section>;
}
