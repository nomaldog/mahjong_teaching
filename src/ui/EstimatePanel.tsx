import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeCoach } from '../coach/analyze';
import type { CoachAnalysis } from '../coach/types';
import type { EstimateMessage } from '../estimate/estimate.worker';
import { selectCandidates } from '../estimate/position';
import type { PinnedPair } from '../estimate/position';
import { balanceScore, ESTIMATE_VERSION, PRACTICAL_DIFFERENCE, WIDTH_LIMIT } from '../estimate/statistics';
import { BUDGET_SAMPLES, type Budget, type CandidateEstimate, type EstimatePosition, type EstimateResult,
  type Interval, type PairedDifference, type ReviewItem } from '../estimate/types';
import { pointTone } from './point-tone';
import { tileName } from './Tile';
import './estimate-panel.css';

const cache = new Map<string, EstimateResult>();
const seeds: Record<Budget, number> = { quick: 0x7ac58d31, deep: 0xe42d150b, precise: 0xa3f48ef2 };
const points = new Intl.NumberFormat('ja-JP');
const signed = (value: number) => {
  const rounded = Math.round(value / 100) * 100 || 0;
  return `${rounded > 0 ? '+' : ''}${points.format(rounded)}`;
};
const exact = (value: number) => `${value > 0 ? '+' : ''}${points.format(value || 0)}点`;
const intervalText = ({ low, high }: Interval, isLoss = false) => {
  const [from, to] = isLoss ? [-high, -low] : [low, high];
  return `${exact(Math.floor(from))}〜${exact(Math.ceil(to))}`;
};

type Job = { key: string; status: 'running' | 'cancelled' | 'failed' | 'done'; n?: number; target?: number;
  result?: EstimateResult; held?: EstimateResult };

function estimateTone(value: number, interval: Interval, available: boolean) {
  const tone = available && interval.half > 0 && (interval.low > 0 || interval.high < 0)
    ? pointTone(value, interval)
    : pointTone(0);
  return { 'data-point-direction': tone.direction, 'data-point-strength': tone.strength };
}

function Difference({ pair, labels, allowTone, pinned = false }: {
  pair: PairedDifference;
  labels: Map<string, string>;
  allowTone: boolean;
  pinned?: boolean;
}) {
  const { interval, mean } = pair;
  const direction = interval.half <= 0 ? 0
    : interval.low > PRACTICAL_DIFFERENCE ? 1 : interval.high < -PRACTICAL_DIFFERENCE ? -1 : 0;
  const moreDealIn = direction !== 0 && direction * pair.dealInRateDelta > 0;
  const halfScale = Math.max(500, Math.ceil(Math.max(Math.abs(interval.low), Math.abs(interval.high)) / 500) * 500);
  const percent = (value: number) => 50 + value / halfScale * 50;
  const title = `${labels.get(pair.a)} − ${labels.get(pair.b)}`;
  return <li className="estimate-pair" data-paired-conclusion={direction === 0 ? 'held' : 'supported'}
    {...estimateTone(mean, interval, allowTone && direction !== 0)}>
    <div className="estimate-pair-heading">
      <span title={title}>{pinned ? '差し引きの差（A − B）' : title}</span>
      <strong>約{signed(mean)}<small>点</small></strong>
    </div>
    <>
      <b>{interval.half === 0 ? '試算内で候補差のばらつきが観測されませんでした。'
        : direction === 0 ? '差し引きの優劣は保留'
        : `試算上、差し引きは${labels.get(direction === 1 ? pair.a : pair.b)}方が高め`}</b>
      {interval.half > 0 && <div className="estimate-range" role="img"
        aria-label={`差が0点を基準とする約95％の区間。下限${signed(interval.low)}点、上限${signed(interval.high)}点`}>
        <span className="estimate-range-zero" aria-hidden="true" />
        <span className="estimate-range-band" aria-hidden="true"
          style={{ left: `${percent(interval.low)}%`, width: `${percent(interval.high) - percent(interval.low)}%` }} />
        <span className="estimate-range-mean" aria-hidden="true" style={{ left: `${percent(mean)}%` }} />
      </div>}
      {interval.half > 0 && <small>約95%の区間 {intervalText(interval)}</small>}
      {moreDealIn && <small>ただし、その候補はこの試算での放銃件数も多めです。</small>}
    </>
  </li>;
}

function Balance({ candidate, label, allowTone }: {
  candidate: CandidateEstimate;
  label?: string;
  allowTone: boolean;
}) {
  const gain = Math.round(candidate.gainMean);
  const loss = Math.round(candidate.lossMean);
  const net = gain - loss;
  const score = balanceScore(candidate.mean);
  const low = balanceScore(candidate.interval.low);
  const high = balanceScore(candidate.interval.high);
  const lossInterval = { low: -candidate.lossInterval.high, high: -candidate.lossInterval.low, half: candidate.lossInterval.half };
  return <li className="estimate-balance" data-estimate-balance={candidate.id} data-gain={gain} data-loss={loss}
    data-net={net} data-score={score} data-score-low={low} data-score-high={high}
    {...estimateTone(net, candidate.interval, allowTone)}>
    <div className="estimate-balance-heading">
      <strong>{label}</strong>
      <b className="estimate-balance-score">{score}<small> / 100</small></b>
    </div>
    <p className="estimate-balance-range">
      {candidate.interval.half > 0 ? <>スコアの推定幅 {low}〜{high}{candidate.interval.half > WIDTH_LIMIT && '（幅が広い）'}</>
        : 'この試算では収支にばらつきなし'}
    </p>
    <dl>
      <div><dt>獲得期待</dt><dd className="estimate-balance-gain" {...estimateTone(gain, candidate.gainInterval, allowTone)}>{exact(gain)}</dd>
        {candidate.gainHits === 0 && <small>獲得は未観測</small>}</div>
      <div><dt>支払い期待</dt><dd className="estimate-balance-loss" {...estimateTone(-loss, lossInterval, allowTone)}>{exact(-loss)}</dd>
        {candidate.lossHits === 0 && <small>支払いは未観測</small>}</div>
      <div className="estimate-balance-net"><dt>差し引き</dt><dd>{exact(net)}</dd></div>
    </dl>
    {candidate.interval.half > 0 && <small className="estimate-balance-net-range">差し引きの推定幅 {intervalText(candidate.interval)}</small>}
    {candidate.riichiPaidMean > 0 && <small className="estimate-note">支払いのうち立直供託 {exact(-Math.round(candidate.riichiPaidMean))}</small>}
    {(candidate.gainInterval.half > 0 || candidate.lossInterval.half > 0) && <details className="estimate-balance-detail">
      <summary>獲得・支払いそれぞれの推定幅</summary>
      <ul>
        {candidate.gainHits > 0 && candidate.gainInterval.half > 0 && <li>獲得 {intervalText(candidate.gainInterval)}</li>}
        {candidate.lossHits > 0 && candidate.lossInterval.half > 0 && <li>支払い {intervalText(candidate.lossInterval, true)}</li>}
      </ul>
    </details>}
  </li>;
}

export default function EstimatePanel({ position, analysis, selectedId, reviewing = false, forcedActionIds }: {
  position: EstimatePosition;
  analysis: CoachAnalysis;
  selectedId?: string;
  reviewing?: boolean;
  forcedActionIds?: PinnedPair;
}) {
  const [pinnedA, pinnedB] = forcedActionIds ?? [];
  const candidates = useMemo(() => selectCandidates(position, analysis, selectedId,
    pinnedA != null && pinnedB != null ? [pinnedA, pinnedB] : undefined), [position, analysis, selectedId, pinnedA, pinnedB]);
  const key = useMemo(() => JSON.stringify([ESTIMATE_VERSION, position, candidates]), [position, candidates]);
  const labels = new Map(candidates.map((candidate, index) => {
    const tileIndex = position.hand.findIndex(piece => piece.id === candidate.action.tileId);
    const tile = position.hand[tileIndex];
    const label = candidate.afterDiscard
      ? `${candidate.action.label}して${tileName(candidate.afterDiscard)}を切る`
      : `${candidate.action.label}${tile?.drawn ? '（ツモ切り）' : forcedActionIds && tile ? `（手牌${tileIndex + 1}枚目）` : ''}`;
    return [candidate.action.id, forcedActionIds ? `${index === 0 ? 'A' : 'B'}・${label}` : label];
  }));
  const [job, setJob] = useState<Job | null>(null);
  const current = job?.key === key ? job : null;
  const worker = useRef<Worker | null>(null);
  const serial = useRef(0);

  function stop() {
    serial.current++;
    worker.current?.terminate();
    worker.current = null;
  }

  useEffect(() => {
    // Switching away from a pinned pair cancels its job. Returning to it
    // cannot resurrect a cancelled "running" view without a worker.
    setJob(previous => previous?.key === key ? previous : null);
    return () => stop();
  }, [key]);

  function start(budget: Budget) {
    stop();
    const previous = current?.result;
    const cacheKey = `${key}:${budget}:${seeds[budget]}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      setJob({ key, status: 'done', result: cached });
      return;
    }
    const requestId = serial.current;
    try {
      const task = new Worker(new URL('../estimate/estimate.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      setJob({ key, status: 'running', n: 0, target: BUDGET_SAMPLES[budget], result: previous });
      task.onmessage = (event: MessageEvent<EstimateMessage>) => {
        if (requestId !== serial.current || worker.current !== task) return;
        if (event.data.type === 'progress') {
          setJob({ key, status: 'running', n: event.data.n, target: event.data.target, result: previous });
        } else {
          const result = event.data.result;
          if (result.status === 'complete') {
            cache.set(cacheKey, result);
            if (cache.size > 16) cache.delete(cache.keys().next().value!);
          }
          stop();
          setJob({ key, status: 'done', result: result.status === 'complete' ? result : previous,
            held: result.status === 'held' ? result : undefined });
        }
      };
      task.onerror = () => {
        if (requestId === serial.current) { stop(); setJob({ key, status: 'failed', result: previous }); }
      };
      task.postMessage({ position, candidates, seed: seeds[budget], budget });
    } catch {
      stop();
      setJob({ key, status: 'failed', result: previous });
    }
  }

  if (candidates.length < 2) return null;
  const result = current?.result;
  const held = current?.held;
  const allowTone = result?.status === 'complete' && !held && current?.status !== 'failed';
  const pairedList = result && <ul className="estimate-pairs" aria-label="同じ局面条件での候補差">{result.differences.map(pair =>
    <Difference key={`${pair.a}:${pair.b}`} pair={pair} labels={labels} pinned={!!forcedActionIds} allowTone={allowTone} />)}</ul>;
  const prominentPair = result?.differences.length === 1;
  return <section className="estimate-panel" aria-label={forcedActionIds ? '二候補の推定局収支' : '推定局収支'}
    data-estimate-pin-a={pinnedA} data-estimate-pin-b={pinnedB}>
    <div className="estimate-heading"><h3>収支スコア <small>0〜100</small></h3><span>1局の試算</span></div>
    {!result && current?.status !== 'running' && <p className="estimate-note">{[...labels.values()].join(' ／ ')}<br />収支スコア未試算</p>}
    {current?.status === 'running' && <div className="estimate-actions estimate-actions--running">
      <p className="estimate-note" role="status">試算中 {points.format(current.n ?? 0)}/{points.format(current.target ?? 0)}局</p>
      <button type="button" onClick={() => { stop(); setJob({ key, status: 'cancelled', result }); }}>試算を取り消す</button>
    </div>}
    {current?.status === 'cancelled' && <p className="estimate-note" role="status">試算を取り消しました。</p>}
    {current?.status === 'failed' && <p className="estimate-note" role="status">試算を開始できませんでした。</p>}
    {held && <p className="estimate-hold" role="status">
      推定保留。{held.reason === 'time' ? '時間内に' : ''}全候補に共通の仮想局を揃えられませんでした（{points.format(held.n)}/{points.format(held.target)}局）。
    </p>}
    {result && <div className="estimate-result">
      <p role="status">共通の仮想局 · {points.format(result.n)}局</p>
      {prominentPair && pairedList}
      <ul className="estimate-balances" aria-label="候補ごとの収支期待値">
        {result.candidates.map(candidate => <Balance key={candidate.id} candidate={candidate} label={labels.get(candidate.id)} allowTone={allowTone} />)}
      </ul>
    </div>}
    {current?.status !== 'running' && <div className="estimate-actions estimate-actions--budgets">
      {([['quick', '試算'], ['deep', '追加解析'], ['precise', '精密解析']] as const).map(([budget, label]) => {
        const count = `${points.format(BUDGET_SAMPLES[budget])}局`;
        return <button key={budget} type="button" aria-label={`${label}（${count}）`} onClick={() => start(budget)}>
          <span>{label}</span><b>{count}</b>
        </button>;
      })}
    </div>}
    {result && <div className="estimate-result">
      <p className="estimate-note">収支±0点を50とした換算です。和了率・終局勝率ではありません。各候補の推定幅は約95%です。</p>
      {!prominentPair && pairedList}
      <details className="coach-detail">
        <summary>モデル内での和了・放銃の件数</summary>
        <ul className="estimate-samples">
          {result.candidates.map(candidate => <li key={candidate.id}>
            <b>{labels.get(candidate.id)}</b>
            <small>和了 {candidate.won}件／局末までに放銃 {candidate.dealtIn}件／最初の一手で放銃 {candidate.immediate}件</small>
            <small>最初の一手でロンした相手：
              {position.players.filter(player => player.seat !== position.human).map(player =>
                `${['東', '南', '西', '北'][player.wind]}家${candidate.immediateSeats[player.seat]}件`).join('／')}
            </small>
          </li>)}
        </ul>
      </details>
      <p className="estimate-note">同じ仮想局を基準CPUで局末まで進めた試算です。区間は試行のばらつきで、モデル自体の誤差は含みません。未観測・ばらつきなしは、起きないと確定した意味ではありません。</p>
    </div>}
  </section>;
}

export function ReviewEstimates({ items }: { items: ReviewItem[] }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const current = items[index];
  const analysis = useMemo(() => {
    if (!open || !current) return null;
    try { return analyzeCoach(current.position); } catch { return null; }
  }, [open, current]);
  if (!items.length) return null;
  return <details className="estimate-review" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>この対局の一手を試算する</summary>
    {open && <>
      <label>確定前の局面
        <select value={index} onChange={event => setIndex(Number(event.target.value))}>
          {items.map(({ position, label }, index) =>
            <option key={position.decision?.id ?? index} value={index}>
              {`${['東', '南'][position.roundWind]}${position.round}局 · 残り${position.remaining}枚 · ${label}`}
            </option>)}
        </select>
      </label>
      {analysis && current
        ? <EstimatePanel position={current.position} analysis={analysis} selectedId={current.actionId} reviewing />
        : <p className="estimate-note">この局面は試算できません。</p>}
    </>}
  </details>;
}
