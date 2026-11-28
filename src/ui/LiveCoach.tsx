import type { ReactNode } from 'react';
import type { LiveCue, LiveRow } from '../coach/live-types';
import TileFace, { tileName } from './Tile';
import './live-coach.css';

const shantenLabel = (value: number) =>
  value < 0 ? '和了形' : value === 0 ? 'テンパイ' : `${value}向聴`;

const SHORT_ROLE = {
  focus: '注目', efficiency: '速さ', safety: '現物',
  alternative: '対案', pass: '見送り', call: '鳴き',
} satisfies Record<LiveRow['kind'], string>;

function Candidate({ row, maximum }: { row: LiveRow; maximum: number | null }) {
  const tileChoice = row.code && !['call', 'pass'].includes(row.kind) ? tileName(row.code) : row.label;
  const shortRole = row.kind === 'focus' && row.title === '手の速さ' ? '速さ' : SHORT_ROLE[row.kind];
  return <li className="live-coach__candidate" data-live-role={row.kind} data-live-code={row.code}>
    <span className="live-coach__role" aria-label={row.title}>
      <span className="live-coach__role-full">{row.title}</span>
      <span className="live-coach__role-short">{shortRole}</span>
    </span>
    <span className="live-coach__choice">
      {row.code && <TileFace code={row.code} decorative />}
      <strong title={row.label}>{row.kind === 'pass' ? '鳴かない' : tileChoice}</strong>
    </span>
    <span className="live-coach__metrics">
      {row.shanten !== null && <span>{shantenLabel(row.shanten)}</span>}
      {row.total !== null && <span className="live-coach__count">
        <span className="live-coach__upper">最大</span><b>{row.total}</b>枚
      </span>}
    </span>
    {maximum !== null && row.total !== null &&
      <span className="live-coach__track" data-live-bar aria-hidden="true">
        <span style={{ width: `${row.total / maximum * 100}%` }} />
      </span>}
  </li>;
}

export default function LiveCoach({ cue, callHint }: { cue: LiveCue; callHint?: ReactNode }) {
  const groups = new Map<number, number[]>();
  for (const row of cue.rows) {
    if (row.shanten === null || row.total === null) continue;
    const values = groups.get(row.shanten) ?? [];
    values.push(row.total);
    groups.set(row.shanten, values);
  }
  const barMaximum = (row: LiveRow) => {
    const values = row.shanten === null ? undefined : groups.get(row.shanten);
    return values && values.length > 1 ? Math.max(1, ...values) : null;
  };
  const label = cue.waitSource?.shanten === 0 ? '待ち' : '受け入れ';
  const available = [...cue.waits].filter(wait => wait.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining || a.code.localeCompare(b.code));
  const visible = available.slice(0, 4);
  const others = available.length - visible.length;

  return <aside className="live-coach" aria-label="リアルタイム助言" data-testid="live-coach" data-live-context={cue.context}>
    <header className={`live-coach__header${callHint != null ? ' live-coach__header--call' : ''}`}>
      <h2>{cue.context === 'call' ? '鳴きと見送り' : '打牌候補'}</h2>
      {callHint != null && <span className="live-coach__call-hint">{callHint}</span>}
      <span className="live-coach__legend" title="左が向聴数、右が見えていない有効牌の上限枚数">テンパイまで｜上限枚数</span>
    </header>
    <p className="live-coach__message" role="status" aria-live="polite">{cue.message}</p>
    {cue.rows.length > 0 && <ul className="live-coach__rows" aria-label="向聴数と、見えていない牌の上限">
      {cue.rows.map(row => <Candidate key={row.kind} row={row} maximum={barMaximum(row)} />)}
    </ul>}
    {available.length > 0 && <div className="live-coach__wait">
      <div className="live-coach__wait-label">
        {cue.waitSource && <span>{cue.waitSource.label.replace(/を切る$/u, '切り')}</span>}<b>{label}</b>
      </div>
      <ul aria-label={`${cue.waitSource ? `${cue.waitSource.label}・` : ''}${label}の牌と、見えていない枚数の上限`}>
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
