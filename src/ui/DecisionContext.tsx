import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { doraForDiscard } from '../coach/decision-context';
import type { DecisionFacts, DoraCount } from '../coach/decision-context';
import type { CoachDiscard, RiskEvidence } from '../coach/types';
import type { Tile } from '../engine/types';
import type { PinnedPair } from '../estimate/position';
import TileFace, { tileName } from './Tile';
import './decision-context.css';

const WINDS = ['東', '南', '西', '北'];
const RISK = { genbutsu: '現物', suji: 'スジ', wall: '壁', unknown: '根拠なし' };
const points = new Intl.NumberFormat('ja-JP');

function DoraMeasure({ count }: { count: DoraCount }) {
  return <><b>{count.total}</b><span className="decision-dora-breakdown">（表示{count.indicator}・赤{count.red}）</span></>;
}

export default function DecisionContext({ facts }: { facts: DecisionFacts }) {
  const { score, dora, ownDora, ownDiscards, remaining, opponents } = facts;
  const heading = useId();
  return <section className="decision-context" aria-labelledby={heading}>
    <h3 className="decision-context__name" id={heading}>局面の判断材料</h3>
    <details>
      <summary className="decision-context__summary" aria-label="持ち点・ドラ・相手の公開情報">
        <span>
          {score && <b>{WINDS[score.wind]}家（{score.wind === 0 ? '親' : '子'}） {points.format(score.own)}点</b>}
          <span>山の残り <b>{remaining}枚</b></span>
        </span>
      </summary>
    <div className="decision-context__score">
      {score && <>
        <span>現在{score.rank}位{score.tied > 1 ? `（同点${score.tied}人）` : ''}</span>
        {score.toLeader > 0
          ? <span>首位との差 <b>{points.format(score.toLeader)}点</b></span>
          : score.leadOverNext > 0 && <span>2位との差 <b>{points.format(score.leadOverNext)}点</b></span>}
      </>}
      <span>自分の捨て牌 {ownDiscards}枚</span>
    </div>
    {dora.length > 0 && <div className="decision-context__dora">
      <span>表示牌 → ドラ</span>
      <ul aria-label="表示牌と実際のドラ">
        {dora.map(pair => <li key={pair.id} aria-label={`表示牌 ${tileName(pair.indicator)}、ドラ ${tileName(pair.dora)}`}>
          <TileFace code={pair.indicator} decorative /><span aria-hidden="true">→</span><TileFace code={pair.dora} decorative />
        </li>)}
      </ul>
      <span>自分のドラ・赤ドラ <DoraMeasure count={ownDora} /></span>
    </div>}
    <ul className="decision-context__opponents" aria-label="相手の公開情報">
      {opponents.map(opponent => <li key={opponent.seat} data-opponent-seat={opponent.seat}>
        <b>{WINDS[opponent.wind]}家{opponent.wind === 0 ? '（親）' : ''}</b>
        <span>{opponent.riichi && <strong className="decision-context__riichi">立直 </strong>}
          副露{opponent.openMelds}組{opponent.closedKans > 0 ? `・暗槓${opponent.closedKans}` : ''}</span>
        {opponent.honorYaku.length > 0 && <small>見えている役牌
          {opponent.honorYaku.map(({ code, han }) => `${tileName(code)}（${han}翻）`).join('・')}</small>}
      </li>)}
    </ul>
    <p className="decision-context__note">副露だけでは相手のテンパイは分かりません。</p>
    </details>
  </section>;
}

type Slot = 'A' | 'B';
type CompareChoice = { candidate: CoachDiscard; tile: Tile; label: string };

function CandidateSlot({ slot, choice, other, choices, facts, onChange }: {
  slot: Slot;
  choice: CompareChoice;
  other: CompareChoice;
  choices: CompareChoice[];
  facts: DecisionFacts;
  onChange: (actionId: string) => void;
}) {
  const { shape, action, code } = choice.candidate;
  const { discarded, retained } = doraForDiscard(facts, choice.tile);
  const riichi = choice.candidate.risks.filter(risk => risk.riichi);
  return <div className="decision-pair__slot" data-compare-slot={slot} data-compare-code={code}
    data-retained-dora={retained.total} data-discarded-dora={discarded.total}>
    <label><span className="decision-pair__slot-id" aria-hidden="true">{slot}</span>
      <select aria-label={`候補${slot}`} value={action.id} onChange={event => onChange(event.currentTarget.value)}>
        {choices.map(({ candidate, label }) =>
          <option key={candidate.action.id} value={candidate.action.id} disabled={candidate.action.id === other.candidate.action.id}>
            {label}
          </option>)}
      </select>
    </label>
    <p className="decision-pair__main">
      <b>{shape.shanten === 0 ? 'テンパイ' : `${shape.shanten}向聴`}</b>
      <small>{shape.shanten === 0 ? '待ち' : '受け入れ'} 最大<strong>{shape.total}</strong>枚</small>
    </p>
    <div className="decision-pair__dora">
      <span>ドラ <b>残{retained.total}</b>
        <b data-dora-loss={discarded.total > 0 ? '' : undefined}> 切{discarded.total}</b></span>
      {retained.red + discarded.red > 0 && <small>うち赤ドラ 残{retained.red}・切{discarded.red}</small>}
    </div>
    {riichi.length > 0 && <small className="decision-pair__quick-safety">
      {riichi.map(risk => <span key={risk.seat} data-genbutsu={risk.kind === 'genbutsu' ? '' : undefined}>
        {WINDS[risk.wind]}家 {risk.kind === 'genbutsu' ? '現物' : '現物なし'}
      </span>)}
    </small>}
  </div>;
}

function SafetyCell({ risk, slot }: { risk: RiskEvidence | undefined; slot: Slot }) {
  if (!risk) return <td>根拠なし</td>;
  return <td>
    <details className="decision-pair__reason">
      <summary data-risk={risk.kind} aria-label={`候補${slot} ${WINDS[risk.wind]}家 ${RISK[risk.kind]}の根拠`}>
        {RISK[risk.kind]}
      </summary>
      <p>{risk.text}</p>
    </details>
  </td>;
}

export function DiscardPair({ facts, tiles, candidates, suggested, renderScorePaths, renderEstimate }: {
  facts: DecisionFacts;
  tiles: Tile[];
  candidates: CoachDiscard[];
  suggested: CoachDiscard[];
  renderScorePaths?: (choices: readonly [CoachDiscard, CoachDiscard]) => ReactNode;
  renderEstimate?: (ids: PinnedPair) => ReactNode;
}) {
  const heading = useId();
  const safetyId = useId();
  const estimateId = useId();
  const [pins, setPins] = useState<Partial<Record<Slot, string>>>({});
  const [showEstimate, setShowEstimate] = useState(false);
  const [showScorePaths, setShowScorePaths] = useState(false);
  const scoresId = useId();
  const [showSafety, setShowSafety] = useState(false);
  const choices: CompareChoice[] = candidates.flatMap(candidate => {
    const index = tiles.findIndex(tile => tile.id === candidate.action.tileId);
    if (index < 0) return [];
    const tile = tiles[index];
    const position = tile.drawn ? 'ツモ' : `手牌${index + 1}`;
    return [{ candidate, tile, label: `${position}・${tileName(tile.code)}${candidate.action.kind === 'riichi' ? 'で立直' : ''}` }];
  });
  if (choices.length < 2) return null;
  const find = (id: string | undefined) => id == null ? undefined : choices.find(choice => choice.candidate.action.id === id);
  const a = find(pins.A) ?? find(suggested[0]?.action.id) ?? choices[0];
  const difference = (choice: CompareChoice) => choice.candidate.code !== a.candidate.code;
  const b = find(pins.B) ??
    suggested.map(candidate => find(candidate.action.id)).find(choice => choice && difference(choice)) ??
    choices.find(difference) ?? choices.find(choice => choice !== a)!;
  const pin = (slot: Slot, id: string) => setPins({ A: a.candidate.action.id, B: b.candidate.action.id, [slot]: id });
  return <section className="decision-pair" aria-labelledby={heading}>
    <h3 id={heading}>二候補を比較</h3>
    <div className="decision-pair__slots">
      <CandidateSlot slot="A" choice={a} other={b} choices={choices} facts={facts} onChange={id => pin('A', id)} />
      <CandidateSlot slot="B" choice={b} other={a} choices={choices} facts={facts} onChange={id => pin('B', id)} />
    </div>
    {facts.ownDora.total > 0 && <p className="decision-context__note">ドラは和了時の加点です。ドラだけでは和了できません。</p>}
    <div className={`decision-pair__tools${renderScorePaths ? ' decision-pair__tools--with-points' : ''}`}>
      {renderScorePaths && <button type="button" aria-controls={scoresId} aria-expanded={showScorePaths}
        onClick={() => setShowScorePaths(value => !value)}>打点の道</button>}
      <button type="button" aria-controls={safetyId} aria-expanded={showSafety}
        onClick={() => setShowSafety(value => !value)}>相手別の守備根拠</button>
      {renderEstimate && <button type="button" aria-controls={estimateId} aria-expanded={showEstimate}
        onClick={() => setShowEstimate(value => !value)}>この二候補だけを試算</button>}
    </div>
    {renderScorePaths && <div id={scoresId} hidden={!showScorePaths}>
      {showScorePaths && renderScorePaths([a.candidate, b.candidate])}
    </div>}
    {renderEstimate && <div id={estimateId} hidden={!showEstimate}>
      {showEstimate && renderEstimate([a.candidate.action.id, b.candidate.action.id])}
    </div>}
    <div id={safetyId} hidden={!showSafety}>
    <table className="decision-pair__safety" aria-label="相手別の守備根拠を二候補で比較">
      <thead><tr><th scope="col">相手</th><th scope="col">候補A</th><th scope="col">候補B</th></tr></thead>
      <tbody>{facts.opponents.map(opponent => <tr key={opponent.seat}>
        <th scope="row">{WINDS[opponent.wind]}家{opponent.riichi && <span className="decision-context__riichi"> 立直</span>}</th>
        <SafetyCell slot="A" risk={a.candidate.risks.find(risk => risk.seat === opponent.seat)} />
        <SafetyCell slot="B" risk={b.candidate.risks.find(risk => risk.seat === opponent.seat)} />
      </tr>)}</tbody>
    </table>
    <p className="decision-context__note">現物はその相手に限ります。</p>
    </div>
  </section>;
}
