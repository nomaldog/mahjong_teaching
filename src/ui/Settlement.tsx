import { useEffect, useRef, useState } from 'react';
import type { MatchView, RoundSettlement, Seat, WinSettlement } from '../engine/types';
import TileFace, { tileName } from './Tile';
import './settlement.css';

const WINDS = ['東', '南', '西', '北'] as const;
const NAMES = ['あなた', '下家', '対面', '上家'] as const;
const fmt = new Intl.NumberFormat('ja-JP');
const points = (value: number) => fmt.format(value);
const signed = (value: number) => value > 0 ? `+${points(value)}` : points(value);
const seatName = (seat: Seat, human: Seat) => NAMES[(seat - human + 4) % 4];
const windName = (seat: Seat, data: RoundSettlement) => WINDS[data.seatsByWind.indexOf(seat)];

function WinningHand({ win, data, human }: { win: WinSettlement; data: RoundSettlement; human: Seat }) {
  const type = win.from === null ? 'ツモ' : 'ロン';
  const winnerName = seatName(win.winner, human);
  const received = win.delta[win.winner];
  const numberLabel = [win.fu && `${win.fu}符`, win.han && `${win.han}翻`, win.limit].filter(Boolean).join(' ');
  const payers = data.seatsByWind.filter(seat => win.delta[seat] < 0);
  return <section className="settlement-winning" data-winning-seat={win.winner} aria-label={`${winnerName}の${type}`}>
    <header className="settlement-win-banner">
      <div>
        <span className="settlement-winner">{windName(win.winner, data)}家 · {winnerName}</span>
        <h2>{type}</h2>
      </div>
      <div className="settlement-win-total" aria-label={`受け取り ${points(received)}点`}>
        <span>受け取り</span>
        <b>{points(received)}<small>点</small></b>
      </div>
    </header>
    <div className="settlement-hand" aria-label="和了した手牌">
      <div className="settlement-hand-group">
        {win.hand.map(tile => <TileFace tile={tile} key={tile.id} className={tile.drawn ? 'settlement-winning-tile' : undefined}
          label={tile.drawn ? `和了牌 ${tileName(tile.code)}` : undefined} />)}
      </div>
      {win.melds.map(meld => <div key={meld[0].id} className="settlement-hand-group" aria-label="副露">
        {meld.map(tile => <TileFace tile={tile} key={tile.id} />)}
      </div>)}
    </div>
    <div className="settlement-breakdown">
      <ul className="settlement-yaku" aria-label="成立した役">
        {win.yaku.map(yaku => <li key={yaku.name}>
          <span>{yaku.name}</span>
          <b>{'han' in yaku ? `${yaku.han}翻` : yaku.yakuman === 1 ? '役満' : `${yaku.yakuman}倍役満`}</b>
        </li>)}
      </ul>
      {win.uraIndicators.length > 0 && <div className="settlement-ura">裏ドラ表示
        {win.uraIndicators.map((code, index) => <TileFace code={code} key={`${code}-${index}`} />)}
      </div>}
      <dl className="settlement-formula">
        <div><dt>和了点{numberLabel && <span>{numberLabel}</span>}</dt><dd>{points(win.handPoints)}点</dd></div>
        {win.honbaPoints > 0 && <div><dt>本場</dt><dd>+{points(win.honbaPoints)}点</dd></div>}
        {win.depositPoints > 0 && <div><dt>立直供託</dt><dd>+{points(win.depositPoints)}点</dd></div>}
      </dl>
      {payers.length > 0 && <ul className="settlement-payers" aria-label="和了による支払い">
        {payers.map(seat => <li key={seat} data-discarder={seat === win.from ? '' : undefined}>
          {seatName(seat, human)}{seat === win.from ? '（放銃）' : ''} <b>{signed(win.delta[seat])}点</b>
        </li>)}
      </ul>}
    </div>
  </section>;
}

function ScoreMovement({ data, human }: { data: RoundSettlement; human: Seat }) {
  const [progress, setProgress] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finishForReducedMotion = () => { if (motion.matches) setProgress(1); };
    if (motion.matches || data.delta.every(value => value === 0)) {
      setProgress(1);
      return;
    }
    const delay = data.wins.length ? 460 : 150;
    let frame = 0;
    let start = 0;
    function tick(now: number) {
      const fraction = motion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 560));
      if (fraction > 0) setProgress(1 - (1 - fraction) ** 3);
      if (fraction < 1) frame = requestAnimationFrame(tick);
    }
    const animate = () => {
      start = performance.now() + delay;
      frame = requestAnimationFrame(tick);
    };
    const element = panel.current;
    const observer = element && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect();
          animate();
        }
      }, { threshold: 0.1 }) : null;
    if (observer && element) observer.observe(element);
    else animate();
    motion.addEventListener('change', finishForReducedMotion);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      motion.removeEventListener('change', finishForReducedMotion);
    };
  }, [data]);

  return <div ref={panel} className="settlement-score-panel" data-settled={progress >= 1 ? 'true' : 'false'}>
    <h2>点数の移動</h2>
    <table className="settlement-score-table">
      <thead><tr><th scope="col">席</th><th scope="col">精算前</th><th scope="col">増減</th><th scope="col">精算後</th></tr></thead>
      <tbody>{data.seatsByWind.map(seat => {
        const change = data.delta[seat];
        const current = data.before[seat] + Math.round(change * progress);
        const sign = change > 0 ? 'plus' : change < 0 ? 'minus' : 'even';
        return <tr key={seat} data-score-seat={seat} data-before={data.before[seat]} data-after={data.after[seat]}
          data-delta={change} data-sign={sign} data-human={seat === human ? '' : undefined}>
          <th scope="row"><b>{windName(seat, data)}</b> {seatName(seat, human)}
            {data.tenpai && <small>{data.tenpai.includes(seat) ? 'テンパイ' : 'ノーテン'}</small>}
          </th>
          <td>{points(data.before[seat])}</td>
          <td className="settlement-change"><b>{signed(change)}</b></td>
          <td className="settlement-score-current" aria-label={`精算後 ${points(data.after[seat])}点`}>
            <b aria-hidden="true">{points(current)}</b>
          </td>
        </tr>;
      })}</tbody>
    </table>
    {data.riichiPaid.some(value => value > 0) && <p className="settlement-riichi-note">この局の立直支払いは精算前の点数に反映済み
      <span>{data.seatsByWind.filter(seat => data.riichiPaid[seat] > 0)
        .map(seat => `${seatName(seat, human)} ${signed(-data.riichiPaid[seat])}点`).join('／')}</span>
    </p>}
  </div>;
}

export default function Settlement({ view }: { view: MatchView }) {
  const data = view.result?.settlement;
  if (!data) return null;
  const finalScores = view.phase === 'match-end' ? view.final?.scores : undefined;
  const remainingSticksAward = finalScores && data.seatsByWind.find(seat => finalScores[seat] > data.after[seat]);
  return <section className="round-settlement" data-testid="round-settlement" aria-label="局の精算">
    {view.phase === 'match-end' && <h2 className="settlement-last-round">{WINDS[data.roundWind]}{data.round}局の精算</h2>}
    {data.wins.map(win => <WinningHand key={win.winner} win={win} data={data} human={view.human} />)}
    <ScoreMovement key={`${data.roundWind}-${data.round}-${data.before.join(',')}`} data={data} human={view.human} />
    {remainingSticksAward !== undefined && finalScores && <p className="settlement-riichi-note">
      終局時の供託を {seatName(remainingSticksAward, view.human)} が回収
      <span>{signed(finalScores[remainingSticksAward] - data.after[remainingSticksAward])}点</span>
    </p>}
  </section>;
}
