import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeCoach } from '../coach/analyze';
import type { CoachAnalysis } from '../coach/types';
import type { EstimateMessage } from '../estimate/estimate.worker';
import { selectCandidates } from '../estimate/position';
import { ESTIMATE_VERSION, PRACTICAL_DIFFERENCE, WIDTH_LIMIT } from '../estimate/statistics';
import type { Budget, EstimatePosition, EstimateResult, PairedDifference, ReviewItem } from '../estimate/types';
import { tileName } from './Tile';
import './estimate-panel.css';

const cache = new Map<string, EstimateResult>();
const seeds = { quick: 0x7ac58d31, deep: 0xe42d150b };
const points = new Intl.NumberFormat('ja-JP');
const signed = (value: number) => {
  const rounded = Math.round(value / 100) * 100 || 0;
  return `${rounded > 0 ? '+' : ''}${points.format(rounded)}`;
};

type Job = { key: string; status: 'running' | 'cancelled' | 'failed' | 'done'; n?: number; target?: number; result?: EstimateResult };

function Difference({ pair, labels }: { pair: PairedDifference; labels: Map<string, string> }) {
  const { interval, mean } = pair;
  const large = interval.half > WIDTH_LIMIT;
  const direction = interval.low > PRACTICAL_DIFFERENCE ? 1 : interval.high < -PRACTICAL_DIFFERENCE ? -1 : 0;
  const outcomeTradeoff = direction !== 0 &&
    (direction * pair.winRateDelta < 0 || direction * pair.dealInRateDelta > 0);
  const halfScale = Math.max(500, Math.ceil(Math.max(Math.abs(interval.low), Math.abs(interval.high)) / 500) * 500);
  const percent = (value: number) => 50 + value / halfScale * 50;
  const title = `${labels.get(pair.a)} − ${labels.get(pair.b)}`;
  return <li className="estimate-pair">
    <span>{title}</span>
    {large ? <b>推定の幅が大きいため優劣保留</b> : <>
      <strong>{signed(mean)}点</strong>
      <div className="estimate-range" role="img"
        aria-label={`差が0点を基準とする約95％の区間。下限${signed(interval.low)}点、上限${signed(interval.high)}点`}>
        <span className="estimate-range-zero" aria-hidden="true" />
        <span className="estimate-range-band" aria-hidden="true"
          style={{ left: `${percent(interval.low)}%`, width: `${percent(interval.high) - percent(interval.low)}%` }} />
        <span className="estimate-range-mean" aria-hidden="true" style={{ left: `${percent(mean)}%` }} />
      </div>
      <small>約95%の区間 {signed(interval.low)} ～ {signed(interval.high)}点</small>
      <b>{direction === 0 ? '優劣保留' : outcomeTradeoff
        ? 'モデル内の和了・放銃と局収支にトレードオフがあります。推奨は保留。'
        : `比較した基準モデルでは${labels.get(direction === 1 ? pair.a : pair.b)}の局収支が高め`}</b>
    </>}
  </li>;
}

export default function EstimatePanel({ position, analysis, selectedId, reviewing = false }: {
  position: EstimatePosition;
  analysis: CoachAnalysis;
  selectedId?: string;
  reviewing?: boolean;
}) {
  const candidates = useMemo(() => selectCandidates(position, analysis, selectedId), [position, analysis, selectedId]);
  const key = useMemo(() => JSON.stringify([ESTIMATE_VERSION, position, candidates]), [position, candidates]);
  const labels = new Map(candidates.map(candidate => {
    const tile = position.hand.find(piece => piece.id === candidate.action.tileId);
    return [candidate.action.id, candidate.afterDiscard
      ? `${candidate.action.label}して${tileName(candidate.afterDiscard)}を切る`
      : `${candidate.action.label}${tile?.drawn ? '（ツモ切り）' : ''}`];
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

  useEffect(() => () => stop(), [key]);

  function start(budget: Budget) {
    stop();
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
      setJob({ key, status: 'running', n: 0, target: budget === 'quick' ? 128 : 1024 });
      task.onmessage = (event: MessageEvent<EstimateMessage>) => {
        if (requestId !== serial.current || worker.current !== task) return;
        if (event.data.type === 'progress') {
          setJob({ key, status: 'running', n: event.data.n, target: event.data.target });
        } else {
          const result = event.data.result;
          if (result.status === 'complete') {
            cache.set(cacheKey, result);
            if (cache.size > 16) cache.delete(cache.keys().next().value!);
          }
          stop();
          setJob({ key, status: 'done', result });
        }
      };
      task.onerror = () => {
        if (requestId === serial.current) { stop(); setJob({ key, status: 'failed' }); }
      };
      task.postMessage({ position, candidates, seed: seeds[budget], budget });
    } catch {
      stop();
      setJob({ key, status: 'failed' });
    }
  }

  if (candidates.length < 2) return null;
  const result = current?.result;
  return <section className="estimate-panel" aria-label="推定局収支">
    <div className="estimate-heading"><h3>推定局収支</h3><span>基準CPUで局末まで</span></div>
    <p className="estimate-note">候補を同じ仮想の牌山で比較します。勝率や実際の山の予測ではありません。</p>
    <div className="estimate-actions">
      {current?.status === 'running'
        ? <button type="button" onClick={() => { stop(); setJob({ key, status: 'cancelled' }); }}>試算を取り消す</button>
        : <>
          <button type="button" onClick={() => start('quick')}>期待値を試算（128世界）</button>
          {(reviewing || !!current) && <button type="button" onClick={() => start('deep')}>追加解析（1,024世界）</button>}
        </>}
    </div>
    {current?.status === 'running' && <p className="estimate-note" role="status">計算中 {current.n}/{current.target}世界。打牌はそのまま確定できます。</p>}
    {current?.status === 'cancelled' && <p className="estimate-note" role="status">試算を取り消しました。</p>}
    {current?.status === 'failed' && <p className="estimate-note" role="status">試算を開始できませんでした。打牌・比較は続けられます。</p>}
    {result?.status === 'held' && <p className="estimate-hold" role="status">
      推定保留。{result.reason === 'time' ? '時間内に' : ''}全候補に共通の合法な世界を揃えられませんでした（{result.n}/{result.target}）。
    </p>}
    {result?.status === 'complete' && <div className="estimate-result">
      <p role="status">比較した候補の中で · {points.format(result.n)}世界</p>
      <ul className="estimate-pairs">{result.differences.map(pair =>
        <Difference key={`${pair.a}:${pair.b}`} pair={pair} labels={labels} />)}</ul>
      <details className="coach-detail">
        <summary>各候補の局収支とモデル内の和了・放銃</summary>
        <ul className="estimate-samples">
          {result.candidates.map(candidate => <li key={candidate.id}>
            <b>{labels.get(candidate.id)}</b>
            <span>{candidate.interval.half > WIDTH_LIMIT ? '局収支は推定幅が大きいため非表示' : `局収支 ${signed(candidate.mean)}点`}</span>
            <small>和了 {candidate.won}件／局末までに放銃 {candidate.dealtIn}件／最初の一手で放銃 {candidate.immediate}件</small>
            <small>最初の一手でロンした相手：
              {position.players.filter(player => player.seat !== position.human).map(player =>
                `${['東', '南', '西', '北'][player.wind]}家${candidate.immediateSeats[player.seat]}件`).join('／')}
            </small>
          </li>)}
        </ul>
      </details>
      <p className="estimate-note">件数はモデル内の観測。確率としての校正は未確認です。区間は試行のばらつきで、モデルの仮定の誤差は含みません。</p>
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
