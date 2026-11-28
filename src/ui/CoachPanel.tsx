import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { deriveDecisionContext } from '../coach/decision-context';
import type { DecisionFacts } from '../coach/decision-context';
import type {
  CallShape, CoachAnalysis, CoachDiscard, CoachMark, RiskEvidence, RonOption, Shape,
} from '../coach/types';
import type { MatchView } from '../engine/types';
import { estimatePosition } from '../estimate/position';
import type { EstimatePosition } from '../estimate/types';
import DecisionContext, { DiscardPair } from './DecisionContext';
import EstimatePanel from './EstimatePanel';
import ScorePaths from './ScorePaths';
import TileFace, { tileName } from './Tile';
import './coach-panel.css';

type CoachMode = 'question' | 'compare';
interface CoachPanelProps {
  view: MatchView;
  analysis: CoachAnalysis | null;
  selectedActionId: string | null;
  mode: CoachMode;
  onExplain: () => void;
  onClose: () => void;
  onRiver: (mark: CoachMark) => void;
  onCompare: (actionId: string) => void;
  estimate?: ReactNode;
}

const WINDS = ['東', '南', '西', '北'];
const FORM = { normal: '通常形', pairs: '七対子', orphans: '国士無双' };
const RISK = { genbutsu: '現物', suji: 'スジ', wall: '壁', unknown: '根拠なし' };
const POINTS = new Intl.NumberFormat('ja-JP');

const shantenName = (value: number) => value < 0 ? '和了形' : value === 0 ? 'テンパイ' : `${value}向聴`;
const remainingKind = (shape: Shape) => shape.shanten === 0 ? '待ち' : '受け入れ';
const tileKey = (code: string) => /^[mps]0$/.test(code) ? `${code[0]}5` : code;

function question(view: MatchView): string {
  if (view.decision?.offered) return '鳴くと手は進みますか？ 鳴いたあとに狙える役と、見送った場合の形を見比べましょう。';
  const threat = view.players.find(player => player.seat !== view.human && player.riichi);
  if (threat) return `${WINDS[threat.wind]}家の河に、手牌と同じ牌はありますか？ 待ちの広さを保てるかも考えてみましょう。`;
  return '切ったあと、次にどの牌を引けば手が進みますか？ 残る形を二通り思い浮かべてみましょう。';
}

function compareEfficiency(a: CoachDiscard, b: CoachDiscard): number {
  return a.shape.shanten - b.shape.shanten || b.shape.total - a.shape.total;
}

function provenSafety(candidate: CoachDiscard): number {
  const threats = candidate.risks.some(risk => risk.riichi);
  return candidate.risks.filter(risk => (!threats || risk.riichi) && risk.kind === 'genbutsu').length;
}

function comparisons(candidates: CoachDiscard[], selected: CoachDiscard | undefined) {
  const ordinary = candidates.filter(candidate => candidate.action.kind === 'discard');
  const choices = ordinary.length ? ordinary : candidates;
  const options = [...choices].sort(compareEfficiency);
  const attack = options.find(candidate => candidate.code !== selected?.code) ?? options[0];
  const safetyOptions = options.filter(candidate => provenSafety(candidate) > 0);
  const defense = safetyOptions.sort((a, b) => provenSafety(b) - provenSafety(a) || compareEfficiency(a, b))[0];
  const tags = new Map<string, string[]>();
  const result: CoachDiscard[] = [];
  const add = (candidate: CoachDiscard | undefined, tag: string) => {
    if (!candidate) return;
    const id = candidate.action.id;
    if (!tags.has(id)) {
      tags.set(id, []);
      result.push(candidate);
    }
    tags.get(id)!.push(tag);
  };
  add(selected, 'あなたの候補');
  add(attack, '攻撃の対案');
  add(defense, '守備の対案');
  if (new Set(result.map(candidate => candidate.code)).size < 2) {
    add(options.find(candidate => !result.some(shown => shown.code === candidate.code)), '別の打牌');
  }
  return { result, tags, defense };
}

function WaitStrip({ shape, visibility }: { shape: Shape; visibility: CoachAnalysis['visibility'] }) {
  return <section className="coach-section" aria-label={remainingKind(shape)}>
    <div className="coach-section-title">
      <h3>{remainingKind(shape)}</h3>
      <span>{shape.waits.filter(wait => wait.remaining > 0).length}種 <b>最大{shape.total}枚</b></span>
    </div>
    {shape.waits.length ? <ul className="coach-waits">
      {shape.waits.map(wait => {
        const known = visibility[tileKey(wait.code)] ?? 4 - wait.remaining;
        const label = `${tileName(wait.code)}、見えている${known}枚、残り最大${wait.remaining}枚`;
        return <li key={wait.code} className={wait.remaining === 0 ? 'coach-wait-empty' : undefined}
          aria-label={label} title={label}>
          <TileFace code={wait.code} decorative />
          <small>{wait.remaining}枚</small>
        </li>;
      })}
    </ul> : <p className="coach-note">公開情報から数えられる牌はありません。</p>}
    <p className="coach-note">手牌・河・副露・ドラ表示にない枚数の上限です。山に残っている枚数ではありません。</p>
  </section>;
}

function HandForm({ shape }: { shape: Shape }) {
  const [open, setOpen] = useState(false);
  const blocks = open ? shape.blocks : undefined;
  return <details className="coach-detail" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>形の内訳 · {FORM[shape.form]}</summary>
    {open && (blocks?.length ? <>
      <div className="coach-blocks" aria-label="手牌のブロック例">
        {blocks.map((block, index) => <div key={index} className="coach-block">
          {block.map((code, tileIndex) => <TileFace key={tileIndex} code={code} />)}
        </div>)}
      </div>
      <p className="coach-note">牌のまとまり方の一例です。引く牌によって組み替えられます。</p>
    </> : <p className="coach-note">{shape.form === 'pairs'
      ? '同じ牌2枚の組を七つ作る形です。'
      : shape.form === 'orphans'
        ? '一・九・字牌の13種類と、そのうち1種類の対子をそろえる形です。'
        : '四つの面子と一つの雀頭をそろえる形です。'}</p>)}
  </details>;
}

function RiskRows({ risks, onRiver }: { risks: RiskEvidence[]; onRiver: CoachPanelProps['onRiver'] }) {
  const prioritized = [...risks].sort((a, b) => Number(b.riichi) - Number(a.riichi));
  return <section className="coach-section" aria-label="相手別の守備根拠">
    <div className="coach-section-title"><h3>相手別の根拠</h3><span>公開情報のみ</span></div>
    <ul className="coach-risks">
      {prioritized.map(risk => {
        const label = `${WINDS[risk.wind]}家`;
        return <li key={risk.seat}>
          <div className="coach-risk-heading">
            <b>{label}</b>{risk.riichi && <span className="coach-riichi-flag">立直</span>}
            <span className={`coach-risk-kind coach-risk-kind--${risk.kind}`}>{RISK[risk.kind]}</span>
          </div>
          <p>{risk.text}</p>
          {risk.riverIds.length !== 0 && <button type="button" className="coach-link"
            onClick={() => onRiver({ seat: risk.seat, riverIds: risk.riverIds })}>{label}の河を確認</button>}
        </li>;
      })}
    </ul>
  </section>;
}

function RonList({ name, list }: { name: string; list: RonOption[] }) {
  return <div className="coach-ron-column">
    <h4>{name}</h4>
    {list.length ? <ul>
      {list.map(item => <li key={item.code}>
        <TileFace code={item.code} />
        <span>{item.yaku.length ? item.yaku.join('・') : '役なし'}
          <small>{item.points === null ? item.yaku.length ? '点数なし' : 'ロン不可' : `${POINTS.format(item.points)}点`}</small>
        </span>
      </li>)}
    </ul> : <p className="coach-note">ロンできる待ちなし</p>}
  </div>;
}

function RiichiDetail({ candidate }: { candidate: CoachDiscard }) {
  const info = candidate.comparison;
  if (!info) {
    if (candidate.furiten) return <p className="coach-furiten">フリテンのためロンできません。ツモの待ち牌は上記のとおりです。</p>;
    if (!candidate.ron) return null;
    return <section className="coach-section" aria-label="ロンできる役">
      <div className="coach-section-title"><h3>ロンできる役</h3><span>立直を宣言しない場合</span></div>
      <RonList name="ダマ" list={candidate.ron} />
    </section>;
  }
  return <section className="coach-section" aria-label="立直とダマ">
    <div className="coach-section-title"><h3>立直とダマ</h3><span>同じ牌を切る場合</span></div>
    {info.furiten && <p className="coach-furiten">フリテンのため、どちらもロンできません。</p>}
    <div className="coach-ron-grid">
      <RonList name="ダマ" list={info.dama} />
      <RonList name="立直" list={info.riichi} />
    </div>
    <p className="coach-note">立直は供託${POINTS.format(info.deposit)}点。成立後は原則ツモ切り。打点はロンの場合で、一発・裏ドラは含みません。</p>
  </section>;
}

/** Describes the difference without conflating wider waits with a better play. */
function tradeoff(focused: CoachDiscard, actual: CoachDiscard | undefined): string | null {
  if (!actual || actual.action.id === focused.action.id) return null;
  const lines: string[] = [];
  const toward = actual.shape.shanten - focused.shape.shanten;
  if (toward !== 0) {
    lines.push(`仮選択に比べ、和了に向けて${Math.abs(toward)}段階${toward > 0 ? '近づき' : '遠のき'}ます。`);
  } else {
    const spread = focused.shape.total - actual.shape.total;
    const kind = remainingKind(focused.shape);
    if (spread !== 0) lines.push(`同じ向聴で、${kind}は仮選択より最大${Math.abs(spread)}枚${spread > 0 ? '多く' : '少なく'}なります。`);
    else lines.push(`向聴数と${kind}の合計枚数は仮選択と同じです。`);
  }
  const lost = focused.risks.find(risk => risk.riichi && risk.kind !== 'genbutsu' &&
    actual.risks.some(before => before.seat === risk.seat && before.kind === 'genbutsu'));
  const gained = focused.risks.find(risk => risk.riichi && risk.kind === 'genbutsu' &&
    actual.risks.some(before => before.seat === risk.seat && before.kind !== 'genbutsu'));
  if (lost) lines.push(`一方、この牌は${WINDS[lost.wind]}家の現物ではありません。`);
  else if (gained) lines.push(`この牌は立直した${WINDS[gained.wind]}家の現物ですが、他家は別に確認します。`);
  return lines.join('');
}

function approach(candidate: CoachDiscard, legal: CoachDiscard[]): string | null {
  const threats = candidate.risks.filter(risk => risk.riichi);
  if (!threats.length) return null;
  const safe = threats.filter(risk => risk.kind === 'genbutsu').map(risk => `${WINDS[risk.wind]}家`).join('・');
  const unchecked = threats.filter(risk => risk.kind !== 'genbutsu').map(risk => `${WINDS[risk.wind]}家`).join('・');
  const nearest = Math.min(...legal.map(option => option.shape.shanten));
  const distance = candidate.shape.shanten - nearest;
  const caution = unchecked ? `${unchecked}には現物ではありません。` : '他家への安全は別に考えます。';
  if (safe) {
    if (distance > 0) return `${safe}の現物を切って守備を優先する案です。最短の形より${distance}段階遠くなります。${caution}`;
    if (candidate.shape.shanten === 0) return `${safe}に対して現物でテンパイを保つ選択です。${caution}`;
    return `${safe}の現物を使い、向聴数を悪化させずに回す案です。${caution}`;
  }
  if (distance === 0) return `向聴数を保って押す場合の形です。ただし${unchecked}への安全は確認できません。`;
  return `向聴数は最短の形より深く、${unchecked}への安全も確認できません。`;
}

function DiscardButton({ candidate, focused, tags, onClick }: {
  candidate: CoachDiscard;
  focused: boolean;
  tags: string[];
  onClick: () => void;
}) {
  const strongestRisk = candidate.risks.find(risk => risk.kind === 'genbutsu' && risk.riichi);
  const name = tileName(candidate.code);
  return <button type="button" className="coach-candidate" aria-pressed={focused} onClick={onClick}
    data-coach-action={candidate.action.id}>
    <TileFace code={candidate.code} decorative />
    <span className="coach-candidate-info">
      <b>{name}{candidate.action.kind === 'riichi' ? 'で立直' : ''}</b>
      {!!tags.length && <small>{tags.join(' / ')}</small>}
      {candidate.drawn && <small>ツモ切り</small>}
    </span>
    <span className="coach-candidate-stat">
      <b>{shantenName(candidate.shape.shanten)}</b>
      <small>{remainingKind(candidate.shape)}最大{candidate.shape.total}枚</small>
      {strongestRisk && <small className="coach-proven">{WINDS[strongestRisk.wind]}家の現物</small>}
    </span>
  </button>;
}

function DiscardComparison({ analysis, facts, tiles, position, estimate, selectedActionId, onRiver, onCompare }: {
  analysis: CoachAnalysis;
  facts: DecisionFacts;
  tiles: MatchView['hand'];
  position: EstimatePosition;
  estimate?: ReactNode;
  selectedActionId: string | null;
  onRiver: CoachPanelProps['onRiver'];
  onCompare: CoachPanelProps['onCompare'];
}) {
  const [showAll, setShowAll] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const details = useRef<HTMLDivElement>(null);
  const expanded = useId();
  const selected = analysis.discards.find(candidate => candidate.action.id === selectedActionId);
  const options = comparisons(analysis.discards, selected);
  const visible = showAll ? analysis.discards : options.result;
  const focused = visible.find(candidate => candidate.action.id === focusId) ?? selected ?? visible[0];
  const contrast = focused ? tradeoff(focused, selected) : null;
  const rationale = focused ? approach(focused, analysis.discards) : null;
  const focusComparison = (candidate: CoachDiscard) => {
    setFocusId(candidate.action.id);
    onCompare(candidate.action.id);
    if (!showAll) return;
    requestAnimationFrame(() => {
      const target = details.current;
      const body = target?.closest<HTMLElement>('.coach-body');
      if (!target || !body) return;
      body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
      target.focus({ preventScroll: true });
    });
  };

  return <>
    <DiscardPair facts={facts} tiles={tiles} candidates={analysis.discards} suggested={options.result}
      renderScorePaths={choices => <ScorePaths position={position} choices={choices} />}
      renderEstimate={ids => <EstimatePanel position={position} analysis={analysis} forcedActionIds={ids} />} />
    {estimate}
    <div className={`coach-candidates${showAll ? ' coach-candidates--all' : ''}`} id={expanded}
      role="group" aria-label={showAll ? '全候補' : '比較候補'}>
      {visible.map(candidate => <DiscardButton key={candidate.action.id} candidate={candidate}
        focused={focused?.action.id === candidate.action.id} tags={options.tags.get(candidate.action.id) ?? []}
        onClick={() => focusComparison(candidate)} />)}
    </div>
    {analysis.discards.length > options.result.length && <button type="button" className="coach-toggle"
      aria-expanded={showAll} aria-controls={expanded} onClick={() => setShowAll(value => !value)}>
      {showAll ? '比較候補に戻す' : `全候補（${analysis.discards.length}件）`}
    </button>}
    {!options.defense && <p className="coach-note">現物を根拠に挙げられる守備の対案はありません。</p>}
    {focused && <div className="coach-focused" role="group" ref={details} tabIndex={-1}
      aria-label={`${tileName(focused.code)}の比較結果`}>
      <div className="coach-focused-heading">
        <TileFace code={focused.code} decorative />
        <span><small>比較中の候補</small><b>{focused.action.label}</b></span>
      </div>
      {(contrast || rationale) && <div className="coach-tradeoff">
        {rationale && <p>{rationale}</p>}
        {contrast && <p>{contrast}</p>}
      </div>}
      <WaitStrip shape={focused.shape} visibility={analysis.visibility} />
      <RiskRows risks={focused.risks} onRiver={onRiver} />
      <HandForm shape={focused.shape} />
      <RiichiDetail candidate={focused} />
    </div>}
    <p className="coach-note">牌の下は左がテンパイまでの向聴数、右が有効牌の上限枚数。右が多いほど手を進める候補が増えますが、放銃のしやすさは別です。</p>
  </>;
}

function CallComparison({ calls, visibility, selectedActionId, onCompare }: {
  calls: CallShape[];
  visibility: CoachAnalysis['visibility'];
  selectedActionId: string | null;
  onCompare: CoachPanelProps['onCompare'];
}) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const candidates = [...calls].sort((a, b) => Number(b.action.kind === 'pass') - Number(a.action.kind === 'pass'));
  const selected = candidates.find(candidate => candidate.action.id === selectedActionId);
  const focused = candidates.find(candidate => candidate.action.id === focusId) ?? selected ?? candidates[0];
  return <>
    <p className="coach-commit-state">{selected ? <><b>仮選択中</b> {selected.action.label}</>
      : <><b>鳴いたあとの手の進み方と役</b> テンパイに近づいても、役がなければ和了できません。</>}</p>
    <div className="coach-candidates" role="group" aria-label="鳴き・見送りの候補">
      {candidates.map(candidate => <button type="button" className="coach-candidate" key={candidate.action.id}
        data-coach-action={candidate.action.id} aria-pressed={focused?.action.id === candidate.action.id}
        onClick={() => { setFocusId(candidate.action.id); onCompare(candidate.action.id); }}>
        {candidate.action.tiles?.length ? <span className="coach-call-tiles">
          {candidate.action.tiles.map((code, index) => <TileFace key={index} code={code} label={tileName(code)} />)}
        </span> : null}
        <span className="coach-candidate-info"><b>{candidate.action.label}</b>
          {candidate.afterDiscard && <small>{tileName(candidate.afterDiscard)}を切る場合</small>}</span>
        {candidate.shape && <span className="coach-candidate-stat">
          <b>{shantenName(candidate.shape.shanten)}</b>
          <small>{remainingKind(candidate.shape)}最大{candidate.shape.total}枚</small>
        </span>}
      </button>)}
    </div>
    {focused && <div className="coach-focused" aria-label={`${focused.action.label}の比較結果`}>
      <div className="coach-focused-heading"><span><small>比較中の候補</small><b>{focused.action.label}</b></span></div>
      {focused.yaku.length !== 0 && <p className="coach-call-yaku"><b>役の候補</b> {focused.yaku.join('・')}</p>}
      {focused.notes.map(note => <p key={note} className="coach-note">{note}</p>)}
      {focused.shape && <WaitStrip shape={focused.shape} visibility={visibility} />}
    </div>}
  </>;
}

export default function CoachPanel({ view, analysis, selectedActionId, mode, onExplain, onClose, onRiver, onCompare, estimate }: CoachPanelProps) {
  const heading = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const isQuestion = mode === 'question';
  const facts = useMemo(() => isQuestion ? null : deriveDecisionContext(view), [isQuestion, view]);
  const position = useMemo(() => isQuestion ? null : estimatePosition(view), [isQuestion, view]);
  const showCallFirst = !!analysis?.calls.length && (!analysis.discards.length ||
    analysis.calls.some(candidate => candidate.action.id === selectedActionId));
  const title = isQuestion ? '考えるヒント' : (showCallFirst ? '鳴き・見送りの比較' : '打牌の比較');
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const panel = panelRef.current;
    if (previous instanceof HTMLElement && previous.matches('.coach-trigger')) {
      headingRef.current?.focus({ preventScroll: true });
    }
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && panel?.contains(document.activeElement)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  return <aside ref={panelRef} className={`coach-panel coach-panel--${mode}`} aria-labelledby={heading}
    onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    }}>
    <header className="coach-header">
      <h2 ref={headingRef} tabIndex={-1} id={heading}>{title}</h2>
      <button className="coach-close" type="button" aria-label="助言を閉じる" onClick={onClose}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </header>
    <div className="coach-body">
      {facts && <DecisionContext facts={facts} />}
      {!isQuestion && (!analysis?.discards.length || showCallFirst) && estimate}
      {isQuestion ? <>
        <p className="coach-question">{question(view)}</p>
        <button className="coach-primary" type="button" onClick={onExplain}>候補を比較</button>
      </> : analysis ? <>
        {showCallFirst && <CallComparison key={`calls-${view.decision?.id}`}
          calls={analysis.calls} visibility={analysis.visibility} selectedActionId={selectedActionId} onCompare={onCompare} />}
        {facts && position && analysis.discards.length !== 0 && <DiscardComparison key={view.decision?.id}
          analysis={analysis} facts={facts} tiles={view.hand} position={position}
          estimate={showCallFirst ? undefined : estimate}
          selectedActionId={selectedActionId} onRiver={onRiver} onCompare={onCompare} />}
        {!showCallFirst && analysis.calls.length !== 0 && <CallComparison key={`calls-${view.decision?.id}`}
          calls={analysis.calls} visibility={analysis.visibility} selectedActionId={selectedActionId} onCompare={onCompare} />}
        {!analysis.discards.length && !analysis.calls.length && <p className="coach-note">この手番に比較できる候補はありません。</p>}
      </> : <p className="coach-note" role="status">この局面の比較を表示できません。対局は続けられます。</p>}
    </div>
  </aside>;
}
