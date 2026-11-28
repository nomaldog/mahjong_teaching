import { useId } from 'react';

import type { EfficiencyChoice, EfficiencyFeedback } from '../coach/efficiency-practice';
import TileFace, { tileName } from './Tile';
import './efficiency-practice-result.css';

export interface EfficiencyPracticeResultProps {
  feedback: EfficiencyFeedback;
}

function distanceLabel(shanten: number) {
  return shanten === 0 ? 'テンパイ' : `${shanten}向聴`;
}

function metricLabel(choice: EfficiencyChoice) {
  return choice.shanten === 0 ? '待ち' : '受け入れ';
}

function sameAction(left: EfficiencyChoice, right: EfficiencyChoice) {
  return left.code === right.code;
}

function uniqueChoices(choices: EfficiencyChoice[]) {
  return choices.filter((choice, index) =>
    choices.findIndex(candidate => candidate.code === choice.code) === index);
}

function Waits({ choice }: { choice: EfficiencyChoice }) {
  const kind = metricLabel(choice);
  return <details className="efficiency-result__waits">
    <summary>{kind === '待ち' ? '待ちの内訳' : '有効牌の内訳'}</summary>
    {choice.waits.length > 0 ? <ul aria-label={`${tileName(choice.code)}切りの${kind}`}>
      {choice.waits.map(wait => <li key={wait.code} data-exhausted={wait.remaining === 0 ? '' : undefined}>
        <TileFace code={wait.code} />
        <span>残り <b>{wait.remaining}</b>枚
          {wait.remaining === 0 && <small>4枚とも見えている</small>}
        </span>
      </li>)}
    </ul> : <p className="efficiency-result__empty">有効牌は残っていません</p>}
  </details>;
}

function ChoiceCard({ choice, label, qualifier, card, tone }: {
  choice: EfficiencyChoice;
  label: string;
  qualifier: string;
  card: 'chosen' | 'best';
  tone: 'positive' | 'improve';
}) {
  return <article className={`efficiency-result__choice efficiency-result__choice--${tone}`}
    data-efficiency-card={card}>
    <header>
      <TileFace code={choice.code} decorative />
      <span><small>{label}</small><strong>{tileName(choice.code)}を切る</strong></span>
    </header>
    <span className="efficiency-result__qualifier">{qualifier}</span>
    <dl>
      <div><dt>{choice.shanten === 0 ? '手の形' : 'テンパイまで'}</dt><dd>{distanceLabel(choice.shanten)}</dd></div>
      <div><dt>{metricLabel(choice)}</dt><dd>最大 <b>{choice.total}</b>枚</dd></div>
    </dl>
    <Waits choice={choice} />
  </article>;
}

function explanation({ selected, best, verdict }: EfficiencyFeedback) {
  if (verdict === 'shanten') {
    return <>
      牌効率では、まず向聴数が小さい方を優先します。
      {tileName(best.code)}切りは<strong>{distanceLabel(best.shanten)}</strong>で、
      選んだ形の<strong>{distanceLabel(selected.shanten)}</strong>よりテンパイへ近づきます。
    </>;
  }
  if (verdict === 'ukeire') {
    const kind = metricLabel(best);
    return <>
      どちらも<strong>{distanceLabel(best.shanten)}</strong>です。
      同じ{best.shanten === 0 ? 'テンパイ' : '向聴数'}なら、{kind}が
      <strong>{selected.total}枚から{best.total}枚</strong>に広がる方を選びます。
    </>;
  }
  if (!sameAction(selected, best)) {
    return <>
      {tileName(selected.code)}切りも
      <strong>{distanceLabel(selected.shanten)}・{metricLabel(selected)}最大{selected.total}枚</strong>。
      別の最速候補と同じ速さなので、この練習では同率です。
    </>;
  }
  return <>
    向聴数を先に、同じなら{metricLabel(selected)}枚数を比べます。
    選んだ一打が
    <strong>{distanceLabel(selected.shanten)}・{metricLabel(selected)}最大{selected.total}枚</strong>で最速です。
  </>;
}

const VERDICT = {
  best: { label: '牌効率では最速', heading: 'この形で進めます' },
  shanten: { label: '形を一歩進める', heading: 'まず向聴数を小さく' },
  ukeire: { label: '受け入れを広げる', heading: '同じ向聴なら枚数を比べる' },
} as const;

export default function EfficiencyPracticeResult({ feedback }: EfficiencyPracticeResultProps) {
  const heading = useId();
  const verdict = VERDICT[feedback.verdict];
  const exactBest = sameAction(feedback.selected, feedback.best);
  const bestChoices = uniqueChoices([feedback.best, ...feedback.tied]);
  const chosenQualifier = feedback.verdict === 'best'
    ? exactBest ? '最速の一打' : '同率の最速'
    : '形を見直せる一打';
  const bestQualifier = exactBest ? '今回と同じ形' : feedback.verdict === 'best' ? '同じ速さ' : 'より速い形';

  return <section className={`efficiency-result efficiency-result--${feedback.verdict}`} aria-labelledby={heading}
    data-efficiency-verdict={feedback.verdict}>
    <header className="efficiency-result__heading">
      <span>{verdict.label}</span>
      <h2 id={heading}>{verdict.heading}</h2>
    </header>

    <p className="efficiency-result__reason" aria-live="polite">{explanation(feedback)}</p>

    <div className={`efficiency-result__comparison${exactBest ? ' efficiency-result__comparison--single' : ''}`}>
      <ChoiceCard choice={feedback.selected} label="選んだ一打" qualifier={chosenQualifier} card="chosen"
        tone={feedback.verdict === 'best' ? 'positive' : 'improve'} />
      {!exactBest && <ChoiceCard choice={feedback.best} label="牌効率の最速" qualifier={bestQualifier}
        card="best" tone="positive" />}
    </div>

    {bestChoices.length > 1 && <div className="efficiency-result__ties">
      <strong>同じ最速</strong>
      <ul aria-label="同率の最速候補">
        {bestChoices.map(choice => <li key={choice.actionId}>
          <TileFace code={choice.code} decorative />
          <span>{tileName(choice.code)}切り</span>
        </li>)}
      </ul>
    </div>}

  </section>;
}
