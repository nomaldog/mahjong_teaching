import type { LiveCue, LiveRow } from '../coach/live-types';
import TileFace, { tileName } from './Tile';
import './live-coach.css';

const CONTEXT = {
  discard: '何を切るか',
  call: '鳴くか見送るか',
  riichi: '立直かダマか',
} satisfies Record<LiveCue['context'], string>;

const shantenLabel = (value: number) =>
  value < 0 ? '和了形' : value === 0 ? 'テンパイ' : `${value}向聴`;

function Candidate({ row, maximum }: { row: LiveRow; maximum: number | null }) {
  return <li className="live-coach__candidate" data-live-role={row.kind}>
    <span className="live-coach__role">{row.title}</span>
    <span className="live-coach__choice">
      {row.code && <TileFace code={row.code} decorative />}
      <strong title={row.label}>{row.label}</strong>
    </span>
    <span className="live-coach__metrics">
      {row.shanten !== null && <span>{shantenLabel(row.shanten)}</span>}
      {row.total !== null && <span className="live-coach__count">最大<b>{row.total}</b>枚</span>}
    </span>
    {maximum !== null && row.total !== null &&
      <span className="live-coach__track" data-live-bar aria-hidden="true">
        <span style={{ width: `${row.total / maximum * 100}%` }} />
      </span>}
  </li>;
}

export default function LiveCoach({ cue }: { cue: LiveCue }) {
  const measurable = cue.rows.filter(row => row.shanten !== null && row.total !== null);
  const maximum = measurable.length > 1 && measurable.every(row => row.shanten === measurable[0].shanten)
    ? Math.max(1, ...measurable.map(row => row.total!))
    : null;
  const focus = cue.rows.find(row => row.kind === 'focus') ?? cue.rows[0];
  const label = focus?.shanten === 0 ? '待ち' : '受け入れ';
  const available = [...cue.waits].filter(wait => wait.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining || a.code.localeCompare(b.code));
  const visible = available.slice(0, 6);
  const others = available.length - visible.length;

  return <aside className="live-coach" aria-label="リアルタイム助言" data-testid="live-coach" data-live-context={cue.context}>
    <header className="live-coach__header">
      <h2>リアルタイム助言</h2>
      <span>{CONTEXT[cue.context]}</span>
    </header>
    <p className="live-coach__message" role="status" aria-live="polite">{cue.message}</p>
    {cue.rows.length > 0 && <ul className="live-coach__rows" aria-label="向聴数と、見えていない牌の上限">
      {cue.rows.map((row, i) => <Candidate key={`${row.kind}-${i}`} row={row} maximum={maximum} />)}
    </ul>}
    {available.length > 0 && <div className="live-coach__wait">
      <div className="live-coach__wait-label"><b>{label}</b><small>各上限</small></div>
      <ul aria-label={`${label}の牌と、見えていない枚数の上限`}>
        {visible.map(wait => <li key={wait.code} data-live-wait={wait.code}
          aria-label={`${tileName(wait.code)} 最大${wait.remaining}枚`}>
          <TileFace code={wait.code} decorative />
          <span>{wait.remaining}</span>
        </li>)}
      </ul>
      {others > 0 && <span className="live-coach__more">ほか{others}種</span>}
    </div>}
  </aside>;
}
