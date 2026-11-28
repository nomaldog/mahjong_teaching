import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { analyzeCoach, coachObservation } from '../coach/analyze';
import { doraForIndicator } from '../coach/decision-context';
import type { EfficiencyFeedback } from '../coach/efficiency-practice';
import { chooseExposure, exposureKey, loadExposure, storeExposure, type SeenAssistance } from '../coach/exposure';
import { reviewItemsForRound } from '../coach/lesson';
import { liveCue } from '../coach/live';
import type { RehearsalAttempt } from '../coach/rehearsal-log';
import type { LiveTileBadge, LiveTileMetricsById } from '../coach/live-types';
import { tenpaiDistance } from '../coach/shapes';
import type { CoachMark } from '../coach/types';
import type { Action, ActionKind, Assistance, Difficulty, Levels, MatchView, PlayerView, Seat, Tile } from '../engine/types';
import { estimatePosition } from '../estimate/position';
import type { ReviewItem } from '../estimate/types';
import CoachPanel from './CoachPanel';
import EfficiencyPracticeResult from './EfficiencyPracticeResult';
import EstimatePanel, { ReviewEstimates } from './EstimatePanel';
import BeginnerReview from './BeginnerReview';
import LiveCoach from './LiveCoach';
import { pointTone } from './point-tone';
import Settlement from './Settlement';
import TenpaiIndicator from './TenpaiIndicator';
import TileFace, { tileName } from './Tile';
import { tileReading } from './tile-reading';
import YakuGuide from './YakuGuide';
import './game-screen.css';
import './table.css';
import './table-landscape.css';
import './hand-advice.css';
import './efficiency-shell.css';

export interface GameScreenProps {
  view: MatchView | null;
  levels: Levels;
  hasResume: boolean;
  busy: boolean;
  notice: string | null;
  onStart: () => void;
  onResume: () => void;
  onAction: (decisionId: string, actionId: string, assistance?: Assistance) => void;
  canUndo: boolean;
  onUndo: () => void;
  onNext: () => void;
  onHome: () => void;
  onLevels: (levels: Levels) => void;
  onPause: (paused: boolean) => void;
  practice?: boolean;
  rehearsal?: boolean;
  reference?: ReviewItem;
  onPracticeExit?: () => void;
  onReviewRetry?: (item: ReviewItem) => void;
  focusReview?: boolean;
  findLastRehearsal?: (item: ReviewItem) => RehearsalAttempt | undefined;
  review?: ReviewItem[];
  assistanceScope?: string;
  efficiency?: {
    index: number; total: number; title: string; focus: string; feedback: EfficiencyFeedback | null; firstCorrect: number;
  };
}

const WINDS = ['東', '南', '西', '北'] as const;
const DIRECTIONS = ['self', 'right', 'across', 'left'] as const;
const NAMES = ['あなた', '下家', '対面', '上家'] as const;
const LEVELS: Record<Difficulty, string> = { beginner: '初級', intermediate: '中級', advanced: '上級' };
const ACTION_ORDER: ActionKind[] = ['ron', 'tsumo', 'riichi', 'chi', 'pon', 'kan', 'abort', 'pass'];
const points = new Intl.NumberFormat('ja-JP');
const relative = (seat: Seat, human: Seat) => ((seat - human + 4) % 4) as Seat;
const roundLabel = (view: MatchView) => `${WINDS[view.roundWind]}${view.round}局`;
const delta = (value: number) => `${value > 0 ? '+' : ''}${points.format(value)}`;
const READINGS_KEY = 'mahjong:tile-readings';
const HELP_TIMING_KEY = 'mahjong:help-timing';
const initialReadings = () => {
  try { return localStorage.getItem(READINGS_KEY) === 'on'; } catch { return false; }
};
type HelpTiming = 'live' | 'manual' | 'off';
function initialHelpTiming(): HelpTiming {
  try {
    const stored = localStorage.getItem(HELP_TIMING_KEY);
    if (stored === 'manual' || stored === 'off') return stored;
  } catch { /* Optional preference. */ }
  return 'live';
}

function HelpTimingSetting({ value, onChange }: { value: HelpTiming; onChange: (value: HelpTiming) => void }) {
  return <label className="coach-mode-setting">
    <span>卓上の助言</span>
    <select value={value} onChange={event => onChange(event.currentTarget.value as HelpTiming)}>
      <option value="live">リアルタイム</option>
      <option value="manual">必要なときに開く</option>
      <option value="off">対局中は表示しない</option>
    </select>
  </label>;
}
type PanelMode = 'question' | 'compare' | 'closed';

function Gear() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" focusable="false" aria-hidden="true">
    <path d="m10 3-.7 2.4a7.5 7.5 0 0 0-1.6.9L5.3 5.7 3.4 9l1.7 1.8a7.5 7.5 0 0 0 0 1.9l-1.7 1.8 1.9 3.3 2.4-.6a7.5 7.5 0 0 0 1.6.9L10 21h4l.7-2.9a7.5 7.5 0 0 0 1.6-.9l2.4.6 1.9-3.3-1.7-1.8a7.5 7.5 0 0 0 0-1.9L20.6 9l-1.9-3.3-2.4.6a7.5 7.5 0 0 0-1.6-.9L14 3z" />
    <circle cx="12" cy="12" r="3.15" />
  </svg>;
}

function TableDialog({ kind, title, eyebrow, children, footer, onDismiss, ready = true }: {
  kind: 'start' | 'menu' | 'result' | 'guide';
  title: string;
  eyebrow?: string;
  children: ReactNode;
  footer?: ReactNode;
  onDismiss?: () => void;
  ready?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const initialFocus = useRef(false);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    const scroller = dialog.querySelector<HTMLElement>('.dialog-scroll') ?? dialog;
    scroller.scrollTop = 0;
    return () => {
      if (dialog.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
      initialFocus.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (!ready || initialFocus.current) return;
    const primary = ref.current?.querySelector<HTMLElement>('[data-dialog-focus]:not(:disabled)');
    if (primary) {
      primary.focus({ preventScroll: true });
      initialFocus.current = true;
    }
  }, [ready]);
  const content = <>
    <div className="dialog-header">
      {eyebrow && <p>{eyebrow}</p>}
      <h1 id={heading}>{title}</h1>
      {onDismiss && <button className="dialog-close" type="button" aria-label="閉じる" onClick={onDismiss} data-dialog-focus>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
          focusable="false" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>}
    </div>
    {children}
  </>;
  return <dialog ref={ref} className={`table-dialog table-dialog--${kind}${footer ? ' table-dialog--fixed-footer' : ''}`} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onDismiss?.(); }}>
    {footer ? <div className="dialog-scroll">{content}</div> : content}
    {footer && <footer className="dialog-fixed-footer">{footer}</footer>}
  </dialog>;
}

function MatchSettings({ levels, busy, onLevels, inMatch }: {
  levels: Levels;
  busy: boolean;
  onLevels: (levels: Levels) => void;
  inMatch?: boolean;
}) {
  return <div className="dialog-settings">
    <fieldset className="dialog-levels">
      <legend>CPUの強さ {inMatch && <small>次局から反映</small>}</legend>
      <div>
        {([1, 2, 3] as const).map(seat => <label key={seat}>
          <span>{NAMES[seat]}</span>
          <select aria-label={`${NAMES[seat]}のCPUレベル`} value={levels[seat]} disabled={busy} onChange={event => {
            const next: Levels = [...levels];
            next[seat] = event.target.value as Difficulty;
            onLevels(next);
          }}>
            {Object.entries(LEVELS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>)}
      </div>
    </fieldset>
  </div>;
}

function ReadingSetting({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  return <label className="coach-mode-setting tile-reading-setting">
    <span>牌の読み方</span>
    <select value={value ? 'on' : 'off'} onChange={event => onChange(event.target.value === 'on')}>
      <option value="off">OFF</option><option value="on">ON（カタカナ）</option>
    </select>
  </label>;
}

function FaceDownHand({ player, position }: { player: PlayerView; position: Seat }) {
  return <div className={`opponent-hand opponent-hand--${DIRECTIONS[position]}`}
    aria-label={`${NAMES[position]}の伏せ牌 ${player.concealedCount}枚`}>
    {Array.from({ length: Math.max(0, Math.min(player.concealedCount, 14)) }, (_, index) =>
      <TileFace key={index} concealed decorative />)}
  </div>;
}

function EmptyTable() {
  return <div aria-hidden="true">
    {(['right', 'across', 'left'] as const).map(side => <div key={side} className={`opponent-hand opponent-hand--${side}`}>
      {Array.from({ length: 13 }, (_, index) => <TileFace key={index} concealed decorative />)}
    </div>)}
    <div className="human-hand idle-hand">
      {Array.from({ length: 13 }, (_, index) => <TileFace key={index} concealed decorative />)}
    </div>
  </div>;
}

function SeatScore({ player, position, active, coached }: {
  player: PlayerView;
  position: Seat;
  active: boolean;
  coached: boolean;
}) {
  const side = DIRECTIONS[position];
  return <div className={`table-seat table-seat--${side}${active ? ' is-active' : ''}${position === 0 ? ' is-human' : ''}${coached ? ' is-coached' : ''}`}
    aria-label={`${NAMES[position]} ${WINDS[player.wind]}家 ${points.format(player.score)}点${player.riichi ? ' 立直' : ''}`}>
    <span className="seat-wind">{WINDS[player.wind]}</span>
    <span className="seat-reading"><span className="seat-name">{NAMES[position]}</span><b>{points.format(player.score)}</b></span>
    {player.riichi && <span className="seat-riichi">立直</span>}
  </div>;
}

function SeatTiles({ player, position, offered, coached, showConcealed = true }: {
  player: PlayerView;
  position: Seat;
  offered?: Tile;
  coached: string[];
  showConcealed?: boolean;
}) {
  const side = DIRECTIONS[position];
  return <>
    {position !== 0 && showConcealed && <FaceDownHand player={player} position={position} />}
    <div className={`table-river table-river--${side}`} aria-label={`${NAMES[position]}の河`}
      data-testid={position === 0 ? 'human-river' : undefined}>
      {player.river.map(tile => <span key={tile.id} className={
        `river-tile${tile.riichi ? ' river-tile--declaration' : ''}${tile.id === offered?.id ? ' river-tile--offered' : ''}${tile.called ? ' river-tile--called' : ''}${coached.includes(tile.id) ? ' river-tile--coach' : ''}`
      }><TileFace tile={tile} /></span>)}
    </div>
    {player.melds.length !== 0 && <div className={`melds melds--${side}`} aria-label={`${NAMES[position]}の副露`}>
      {player.melds.map((meld, index) => <span className="meld" key={index}>
        {meld.map(tile => <TileFace key={tile.id} tile={tile} />)}
      </span>)}
    </div>}
  </>;
}

function DoraDisplay({ view, indicatorOnly = false }: { view: MatchView; indicatorOnly?: boolean }) {
  const counts = new Map<string, number>();
  for (const indicator of view.dora) {
    const target = doraForIndicator(indicator.code);
    if (!indicator.concealed && target) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  const actual = indicatorOnly ? '' : [...counts].map(([code, copies]) => `${tileName(code)}${copies > 1 ? `×${copies}` : ''}`).join('・');
  const doraText = actual && <><span>ドラ</span> <b>{actual}</b></>;
  return <div className={`table-dora${indicatorOnly ? ' table-dora--counted' : ''}`}>
    <span className="table-dora__caption"><span>表示牌</span>
      {actual && <small className="table-dora__derived table-dora__derived--landscape">{doraText}</small>}
    </span>
    <div className="dora-tiles" aria-label="ドラ表示牌">
      {Array.from({ length: 5 }, (_, index) => {
        const tile = view.dora[index];
        return tile ? <TileFace key={index} tile={tile} /> : <TileFace key={index} concealed decorative className="dora-slot--empty" />;
      })}
    </div>
    {actual && <small className="table-dora__derived table-dora__derived--portrait">{doraText}</small>}
    {!indicatorOnly && <div className="dora-counters">
      <span><i aria-hidden="true" /> <b>{view.honba}</b>本場</span>
      <span><i aria-hidden="true" /> 供託<b>{view.sticks}</b></span>
    </div>}
  </div>;
}

const badgeLabel: Record<LiveTileBadge, [string, string]> = {
  efficiency: ['速', '手の速さの候補'],
  safety: ['守', '立直者への現物の候補'],
  combined: ['両', '手の速さと現物の候補'],
};

function Hand({ tiles, actions, kind, disabled, onPick, onPreview, badges, metrics, showAdvice, readings, previewId, practiceResultOpen }: {
  tiles: Tile[];
  actions: Action[];
  kind: 'discard' | 'riichi';
  disabled: boolean;
  onPick: (action: Action) => void;
  onPreview: (id?: string) => void;
  badges?: Record<string, LiveTileBadge>;
  metrics?: LiveTileMetricsById;
  showAdvice: boolean;
  readings: boolean;
  previewId?: string;
  practiceResultOpen?: boolean;
}) {
  const hand = useRef<HTMLDivElement>(null);
  const hadPracticeResult = useRef(false);
  useLayoutEffect(() => {
    if (hadPracticeResult.current && practiceResultOpen === false) {
      // The previously focused discard may no longer exist after an answer.
      hand.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    }
    hadPracticeResult.current = practiceResultOpen === true;
  }, [practiceResultOpen]);
  const navigate = (event: KeyboardEvent<HTMLButtonElement>) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.repeat) {
      event.preventDefault();
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(hand.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    if (!buttons.length) return;
    const index = buttons.indexOf(event.currentTarget);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus({ preventScroll: true });
  };
  return <div ref={hand} className="human-hand" data-advice-layout={showAdvice ? '' : undefined} aria-label="自分の手牌">
    {tiles.map(tile => {
      const action = actions.find(candidate => candidate.kind === kind && candidate.tileId === tile.id);
      const badge = action ? badges?.[tile.id] : undefined;
      const stat = action ? metrics?.[tile.id] : undefined;
      const reading = readings ? tileReading(tile.code) : null;
      const previewed = !!action && action.id === previewId;
      const adviceName = stat ? `、打牌後${stat.shanten === 0 ? 'テンパイ' : `${stat.shanten}向聴`}、${stat.shanten === 0 ? '待ち' : '受け入れ'}最大${stat.total}枚` : '';
      return <button type="button" key={tile.id} data-tile-id={tile.id}
        data-coach-badge={badge}
        data-advice-focus={previewed ? '' : undefined}
        className={`hand-tile${tile.drawn ? ' is-drawn' : ''}${action ? ' is-legal' : ''}`}
        aria-label={`${tileName(tile.code)}${reading ? `、${reading}` : ''}${tile.drawn ? '、ツモ牌' : ''}${adviceName}${badge ? `、${badgeLabel[badge][1]}` : ''}`}
        disabled={disabled || !action} onKeyDown={navigate} onClick={() => action && onPick(action)}
        onPointerEnter={event => { if (event.pointerType === 'mouse') onPreview(action?.id); }}
        onPointerLeave={event => { if (event.pointerType === 'mouse') onPreview(); }}
        onFocus={event => { if (event.currentTarget.matches(':focus-visible')) onPreview(action?.id); }}
        onBlur={() => onPreview()}>
        <TileFace tile={tile} decorative />
        {reading && <span className="tile-reading" data-testid="tile-reading" aria-hidden="true">{reading}</span>}
        {metrics && <span className="tile-advice" data-testid="tile-advice" data-shanten={stat?.shanten}
          data-ukeire={stat?.total} data-advice-unavailable={stat ? undefined : ''} aria-hidden="true">
          <span><b>{stat?.shanten ?? '–'}</b><small>向</small></span>
          <span><b>{stat?.total ?? '–'}</b><small>枚</small></span>
        </span>}
        {badge && <span className="live-hand-tag" aria-hidden="true">{badgeLabel[badge][0]}</span>}
      </button>;
    })}
  </div>;
}

function ContextActions({ view, riichi, selected, busy, callHint, hintInLive, onArm, onChoose, onConfirm, onClear }: {
  view: MatchView;
  riichi: boolean;
  selected: Action | null;
  busy: boolean;
  callHint: ReactNode;
  hintInLive: boolean;
  onArm: () => void;
  onChoose: (action: Action) => void;
  onConfirm: (action: Action) => void;
  onClear: () => void;
}) {
  const decision = view.decision;
  if (!decision) return null;
  const pendingCall = selected && !selected.tileId ? selected : null;
  const hint = callHint != null &&
    <span className={`table-action-hint${hintInLive ? ' table-action-hint--in-live' : ''}`}>{callHint}</span>;
  const riichiAction = decision.actions.some(action => action.kind === 'riichi');
  const options = ACTION_ORDER.filter(kind => kind !== 'riichi')
    .flatMap(kind => decision.actions.filter(action => action.kind === kind));
  if (!options.length && !riichiAction && !selected) return null;
  if (pendingCall) return <div className="table-actions" aria-label="この手番の操作">
    {hint}
    <div className="table-action-buttons">
      <button type="button" className="action-chip action-chip--cancel" disabled={busy} onClick={onClear}>選び直す</button>
      <button type="button" className="action-chip action-chip--confirm" disabled={busy} onClick={() => onConfirm(pendingCall)}>
        {pendingCall.kind === 'pass' ? '和了を見送る' : `${pendingCall.label}を確定`}
      </button>
    </div>
  </div>;
  return <div className="table-actions" aria-label="この手番の操作">
    {hint}
    {riichi && !selected && <span className="table-action-hint">宣言牌を選ぶ</span>}
    <div className="table-action-buttons">
      {riichiAction && (riichi || !selected) && <button type="button" disabled={busy} onClick={onArm}
        className={`action-chip action-chip--${riichi ? 'cancel' : 'riichi'}`}>{riichi ? '立直をやめる' : '立直'}</button>}
      {selected && <button type="button" disabled={busy} onClick={() => onConfirm(selected)}
        className="action-chip action-chip--confirm">{selected.label}</button>}
      {!riichi && options.map(action => {
        const distinctMeld = action.tiles && options.some(other => other !== action && other.kind === action.kind);
        return <button type="button" key={action.id} className={`action-chip action-chip--${action.kind}`}
          disabled={busy} onClick={() => onChoose(action)}
          aria-label={distinctMeld ? `${action.label} ${action.tiles?.map(tileName).join(' ')}` : undefined}>
          <span>{action.label}</span>
          {distinctMeld && <span className="action-tiles" aria-hidden="true">
            {action.tiles?.map((code, index) => <TileFace key={index} code={code} decorative />)}
          </span>}
        </button>;
      })}
    </div>
  </div>;
}

function OwnResultScore({ view, animate }: { view: MatchView; animate: boolean }) {
  const self = view.players.find(player => player.seat === view.human);
  if (!self) return null;
  if (view.phase === 'match-end') {
    const final = view.final?.scores[view.human] ?? self.score;
    return <dl className="own-result-score own-result-score--final" aria-label="あなたの最終点">
      <div><dt>あなたの最終点</dt><dd>{points.format(final)}<small>点</small></dd></div>
    </dl>;
  }
  const change = view.result?.delta[view.human];
  if (change == null) return null;
  const tone = pointTone(change);
  const deposit = view.result?.settlement.riichiPaid[view.human] ?? 0;
  return <div className="own-result-summary">
    <dl className="own-result-score" aria-label="あなたの局収支" data-result-change={change}
      data-direction={tone.direction} data-strength={tone.strength} data-animate={animate ? '' : undefined}>
      <div className="own-result-score__net">
        <dt>あなたの増減</dt><dd>{change === 0 ? '±0' : delta(change)}<small>点</small></dd>
      </div>
      <div><dt>局前</dt><dd>{points.format(self.score - change)}<small>点</small></dd></div>
      <div><dt>局後</dt><dd><span className="own-result-score__arrow" aria-hidden="true">→</span>{points.format(self.score)}<small>点</small></dd></div>
    </dl>
    {deposit > 0 && <p>この局で払った立直の{points.format(deposit)}点を含む増減です</p>}
  </div>;
}

function ResultDialog({ view, busy, notice, onNext, onHome, review, canUndo, onUndo, onReviewRetry, focusReview, findLastRehearsal }: Pick<GameScreenProps,
  'busy' | 'notice' | 'onNext' | 'onHome' | 'review' | 'canUndo' | 'onUndo' | 'onReviewRetry' | 'focusReview' | 'findLastRehearsal'> & { view: MatchView }) {
  const ended = view.phase === 'match-end';
  const order = view.final?.order ?? [...view.players].sort((a, b) => b.score - a.score).map(player => player.seat);
  const scoreDelta = view.result?.delta;
  const selfRank = order.indexOf(view.human) + 1;
  const localReview = useMemo(() => !review || ended ? review : reviewItemsForRound(review, view), [review, ended, view]);
  const reviewAnchor = useRef<HTMLDivElement>(null);
  const showReview = () => {
    reviewAnchor.current?.focus({ preventScroll: true });
    reviewAnchor.current?.scrollIntoView({ block: 'start' });
  };
  useLayoutEffect(() => { if (focusReview) showReview(); }, [focusReview]);
  const footer = <>
    {canUndo && <button type="button" className="dialog-secondary" disabled={busy} onClick={onUndo}>待った</button>}
    {!!localReview?.length && <button type="button" className="dialog-secondary" onClick={showReview}>振り返り</button>}
    <button type="button" className="dialog-primary" onClick={ended ? onHome : onNext} disabled={busy} data-dialog-focus>
      {ended ? '対局選択へ' : '次局へ'}
    </button>
  </>;
  return <TableDialog kind="result" eyebrow={ended ? '四人東風 終局' : roundLabel(view)} ready={!busy}
    title={ended ? `${selfRank}位で終局` : view.result?.title ?? '局終了'} footer={footer}>
    {notice && <p className="dialog-status" role="status">{notice}</p>}
    <OwnResultScore view={view} animate={!focusReview} />
    {!ended && !view.result?.settlement && view.result?.details.length ? <p className="dialog-result-details">{view.result.details.join(' ・ ')}</p> : null}
    {(ended || !view.result?.settlement) && <ol className="dialog-score-list" aria-label={ended ? '最終順位' : '点棒の移動'}>
      {order.map((seat, index) => {
        const player = view.players.find(candidate => candidate.seat === seat);
        if (!player) return null;
        const change = scoreDelta?.[seat] ?? 0;
        return <li key={seat} className={`dialog-score-row${seat === view.human ? ' is-human' : ''}`}>
          <span>{index + 1}位</span><span>{WINDS[player.wind]}家 <b>{NAMES[relative(seat, view.human)]}</b></span>
          <strong>{points.format(view.final?.scores[seat] ?? player.score)}</strong>
          {!ended && <span className={change > 0 ? 'is-plus' : change < 0 ? 'is-minus' : undefined}>{delta(change)}</span>}
        </li>;
      })}
    </ol>}
    <Settlement view={view} />
    {!!localReview?.length && <div ref={reviewAnchor} className="dialog-review-anchor" tabIndex={-1} aria-label="振り返りと局の試算">
      <BeginnerReview items={localReview} onRetry={busy ? undefined : onReviewRetry} findLastRehearsal={findLastRehearsal} />
      <ReviewEstimates items={localReview} />
    </div>}
    {!ended && <button type="button" className="dialog-secondary dialog-suspend" onClick={onHome}>対局を中断</button>}
  </TableDialog>;
}

export default function GameScreen(props: GameScreenProps) {
  const { view, levels, hasResume, busy, notice, onStart, onResume, onAction, onNext, onHome, onLevels, onPause, canUndo, onUndo,
    practice, rehearsal, reference, onPracticeExit, onReviewRetry, focusReview, findLastRehearsal, review, assistanceScope, efficiency } = props;
  const [readings, setReadings] = useState(initialReadings);
  const [menu, setMenu] = useState(false);
  const [guide, setGuide] = useState(false);
  const [selection, setSelection] = useState<{ decision: string; action?: string; riichi: boolean } | null>(null);
  const [helpTiming, setHelpTiming] = useState<HelpTiming>(() => efficiency ? 'off' : rehearsal ? 'manual' : initialHelpTiming());
  const [preview, setPreview] = useState<{ decision: string; actionId: string } | null>(null);
  const [estimateFocus, setEstimateFocus] = useState<{ decision: string; actionId: string } | null>(null);
  const [coach, setCoach] = useState<{ decision: string; mode: PanelMode } | null>(null);
  const [marks, setMarks] = useState<{ decision: string; mark: CoachMark } | null>(null);
  const coachTrigger = useRef<HTMLButtonElement>(null);
  const exposures = useRef(new Map<string, SeenAssistance>());
  const playing = view?.phase === 'playing';
  const decision = playing ? view.decision : null;
  const actions = decision?.actions ?? [];
  const current = selection && selection.decision === decision?.id ? selection : null;
  const riichi = current?.riichi ?? false;
  const selected = actions.find(action => action.id === current?.action) ?? null;
  const canCoach = helpTiming !== 'off' && !!decision && actions.some(action =>
    ['discard', 'riichi', 'chi', 'pon', 'kan', 'pass'].includes(action.kind),
  );
  const mode = (decision && coach?.decision === decision.id ? coach.mode : null) ??
    'closed';
  const coachMode = canCoach && !menu && mode !== 'closed' ? mode : null;
  const comparison = coachMode === 'compare';
  const live = canCoach && !menu && helpTiming === 'live';
  const previewDiscardId = preview && preview.decision === decision?.id ? preview.actionId : undefined;
  const previewTileId = actions.find(action => action.id === previewDiscardId)?.tileId;
  const previewTile = previewTileId ? view?.hand.find(tile => tile.id === previewTileId) : undefined;
  const distance = useMemo(() => playing && view ? tenpaiDistance(view, previewDiscardId) : null,
    [playing, previewDiscardId, view]);
  const wantsAnalysis = comparison || live;
  const observation = useMemo(() => wantsAnalysis && view ? coachObservation(view) : null, [wantsAnalysis, view]);
  const numericPosition = useMemo(() => comparison && view ? estimatePosition(view) : null, [comparison, view]);
  const analysis = useMemo(() => {
    if (!observation) return null;
    try {
      return analyzeCoach(observation);
    } catch {
      // An optional explanation must never block a legal game action.
      return null;
    }
  }, [observation]);
  const cue = live && analysis && observation ? liveCue(observation, analysis, {
    selectedId: selected?.id,
    previewId: previewDiscardId,
    riichiMode: riichi,
  }) : null;
  const visibleAssistance: SeenAssistance | undefined = cue ? 'live' : coachMode ? 'hint' : undefined;
  const positionKey = useMemo(() => view ? exposureKey(view) : undefined, [view]);
  useLayoutEffect(() => {
    if (!view) exposures.current.clear();
    if (!positionKey || !visibleAssistance) return;
    // Closing advice or using undo cannot make an already displayed answer unseen.
    if (exposures.current.get(positionKey) !== 'live') exposures.current.set(positionKey, visibleAssistance);
    if (assistanceScope) storeExposure(assistanceScope, positionKey, visibleAssistance);
  }, [view, positionKey, visibleAssistance, assistanceScope]);
  const pendingCall = selected && !selected.tileId ? selected : null;
  const offered = decision?.offered;
  const callHint = pendingCall ? pendingCall.kind === 'pass' ? '和了を見送るとフリテンになります' : `${pendingCall.label}を選択中`
    : offered && view ? <>
      <TileFace tile={offered} decorative />
      {decision.from == null ? tileName(offered.code) : `${NAMES[relative(decision.from, view.human)]}の${tileName(offered.code)}`}
    </> : null;
  const hintInLive = !!callHint && cue?.context === 'call' && !coachMode;
  const coached = marks && marks.decision === decision?.id ? marks.mark : cue?.mark;

  const setPanel = (mode: PanelMode) => {
    if (decision) setCoach({ decision: decision.id, mode });
  };
  const closeCoach = () => {
    setPanel('closed');
    setEstimateFocus(null);
    coachTrigger.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!playing && menu) {
      setMenu(false);
      onPause(false);
    }
  }, [playing, menu, onPause]);

  const toggleMenu = (open: boolean) => {
    setMenu(open);
    setGuide(false);
    setPreview(null);
    onPause(open);
  };
  const suspend = () => {
    setSelection(null);
    setPreview(null);
    setCoach(null);
    setMarks(null);
    toggleMenu(false);
    onHome();
  };
  const changeReadings = (next: boolean) => {
    setReadings(next);
    try { localStorage.setItem(READINGS_KEY, next ? 'on' : 'off'); } catch { /* optional preference */ }
  };
  const changeHelpTiming = (next: HelpTiming) => {
    setHelpTiming(next);
    setCoach(null);
    setMarks(null);
    if (!practice) {
      try { localStorage.setItem(HELP_TIMING_KEY, next); } catch { /* Optional preference. */ }
    }
  };
  const undo = () => {
    if (!canUndo || busy) return;
    setSelection(null);
    setPreview(null);
    setCoach(null);
    setMarks(null);
    setEstimateFocus(null);
    onUndo();
  };
  const commit = (action: Action) => {
    if (!decision || busy) return;
    const seen = positionKey ? chooseExposure(exposures.current.get(positionKey),
      assistanceScope ? loadExposure(assistanceScope, positionKey) : undefined) : undefined;
    onAction(decision.id, action.id, seen ?? 'none');
    setSelection(null);
    setPreview(null);
    setCoach(null);
    setMarks(null);
    setEstimateFocus(null);
  };
  const chooseContext = (action: Action) => {
    if (!decision || busy) return;
    const canMissRon = action.kind === 'pass' && actions.some(candidate => candidate.kind === 'ron');
    if (!['chi', 'pon', 'kan'].includes(action.kind) && !canMissRon) {
      commit(action);
      return;
    }
    setSelection({ decision: decision.id, action: action.id, riichi: false });
    setMarks(null);
  };

  const turnText = !view ? '' : efficiency ? efficiency.title : practice ? decision ? rehearsal ? 'この一打を解き直す' : '練習・南家9巡目' : '練習終了' : !playing ? '局終了' :
    decision?.offered ? '鳴き・和了の選択' : decision ? 'あなたの手番' :
    view.player === view.human ? '対局進行中' : `${NAMES[relative(view.player, view.human)]}の手番`;
  return <main className="table-stage" aria-label="麻雀検討卓">
    <section className="mahjong-board" aria-label="麻雀卓" data-decision-id={decision?.id} data-idle={view ? undefined : ''}
      data-efficiency-drill={efficiency ? efficiency.index + 1 : undefined}
      data-readings={readings ? '' : undefined}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        if (coachMode) closeCoach();
        else {
          setSelection(null);
          setPreview(null);
          setMarks(null);
        }
      }}>
      <div className="felt-texture" aria-hidden="true" />
      <div className="table-centre">
        <strong className="table-round">{efficiency ? `牌効率 ${efficiency.index + 1}/${efficiency.total}` : view ? roundLabel(view) : '四人東風'}</strong>
        {view && <>
          {!efficiency && <div className="table-counters">
            <span className="table-honba"><strong>{view.honba}</strong> 本場</span>
            <span className="table-sticks">供託 <strong>{view.sticks}</strong></span>
            <span className="table-wall-count">残り <strong>{view.remaining}</strong></span>
          </div>}
          <span className={`table-turn${decision ? ' is-human' : ''}`} role="status" title={efficiency?.focus}>{turnText}</span>
        </>}
      </div>
      {!view && <EmptyTable />}
      {view && <>
        {(!efficiency || view.dora.length > 0) && <DoraDisplay view={view} indicatorOnly={!!efficiency} />}
        {playing && <button type="button" className="table-gear" aria-label="対局メニュー" title="対局メニュー" onClick={() => toggleMenu(true)}><Gear /></button>}
        {playing && !practice && canUndo && <button type="button" className="table-undo" disabled={busy}
          title="直前の打牌を取り消す" onClick={undo}>待った</button>}
        {!efficiency && <div className="table-scoreboard" role="group" aria-label="四家の点棒">
          {view.players.map(player => <SeatScore key={player.seat} player={player} position={relative(player.seat, view.human)}
            active={player.seat === view.player && !!playing} coached={coached?.seat === player.seat} />)}
        </div>}
        {view.players.map(player => <SeatTiles key={player.seat} player={player} position={relative(player.seat, view.human)}
          offered={decision?.offered} coached={coached?.riverIds ?? []} showConcealed={!efficiency} />)}
        <Hand tiles={view.hand} actions={pendingCall ? [] : actions} kind={riichi ? 'riichi' : 'discard'}
          disabled={!decision || busy || !!pendingCall} onPick={commit} badges={cue?.badges}
          metrics={cue && Object.keys(cue.tiles).length ? cue.tiles : undefined} showAdvice={helpTiming === 'live'} readings={readings}
          previewId={previewDiscardId} practiceResultOpen={efficiency ? !!efficiency.feedback : undefined}
          onPreview={id => { if (live) setPreview(decision && id ? { decision: decision.id, actionId: id } : null); }} />
        {distance && <TenpaiIndicator {...distance} previewName={previewTile && tileName(previewTile.code)} />}
        {playing && <ContextActions view={view} selected={selected} riichi={riichi} busy={busy}
          callHint={callHint} hintInLive={hintInLive}
          onArm={() => decision && setSelection({ decision: decision.id, riichi: !riichi })}
          onChoose={chooseContext} onConfirm={commit} onClear={() => setSelection(null)} />}
        {canCoach && <button type="button" className="coach-trigger" ref={coachTrigger}
          aria-expanded={!!coachMode} disabled={busy}
          onClick={() => coachMode ? closeCoach() : setPanel(selected || decision?.offered || live ? 'compare' : 'question')}>
          {decision?.offered || selected?.kind === 'kan' ? '鳴きを比較' : live ? '候補を比較' : '考えるヒント'}
        </button>}
        {!!cue && !coachMode && <LiveCoach cue={cue} callHint={hintInLive ? callHint : undefined} />}
        {coachMode && <CoachPanel key={decision?.id} view={view} analysis={analysis} selectedActionId={selected?.id ?? null}
          mode={coachMode} onExplain={() => setPanel('compare')} onClose={closeCoach}
          onCompare={actionId => { if (decision) setEstimateFocus({ decision: decision.id, actionId }); }}
          estimate={numericPosition && analysis && <EstimatePanel position={numericPosition}
            analysis={analysis} selectedId={estimateFocus && estimateFocus.decision === decision?.id ? estimateFocus.actionId : selected?.id} />}
          onRiver={mark => {
            if (decision) setMarks({ decision: decision.id, mark });
            closeCoach();
          }} />}
        {notice && playing && !menu && <p className="table-notice" role="status">{notice}</p>}
      </>}
    </section>
    {!view && <TableDialog key="start" kind="start" title="四人東風" eyebrow="麻雀検討卓" ready={!busy}>
      {notice && <p className="dialog-status" role="status">{notice}</p>}
      <div className="dialog-actions">
        {hasResume && <button type="button" className="dialog-primary" onClick={onResume} disabled={busy} data-dialog-focus>続きから</button>}
        <button type="button" className={hasResume ? 'dialog-secondary' : 'dialog-primary'}
          onClick={onStart} disabled={busy} data-dialog-focus={!hasResume ? '' : undefined}>四人東風を始める</button>
      </div>
      <button type="button" className="dialog-secondary efficiency-start" disabled={busy}
        onClick={() => { window.location.hash = 'efficiency'; }}>牌効率を練習</button>
      <details className="dialog-options">
        <summary>対局設定</summary>
        <MatchSettings levels={levels} busy={busy} onLevels={onLevels} />
        <ReadingSetting value={readings} onChange={changeReadings} />
        <HelpTimingSetting value={helpTiming} onChange={changeHelpTiming} />
      </details>
    </TableDialog>}
    {view && playing && menu && !guide && <TableDialog key="menu" kind="menu" title="対局メニュー" onDismiss={() => toggleMenu(false)}>
      {notice && <p className="dialog-status" role="status">{notice}</p>}
      {!practice && <MatchSettings levels={levels} busy={busy} onLevels={onLevels} inMatch />}
      <ReadingSetting value={readings} onChange={changeReadings} />
      {!efficiency && <HelpTimingSetting value={helpTiming} onChange={changeHelpTiming} />}
      {!efficiency && <div className="dialog-actions">
        <button type="button" className="dialog-primary" onClick={() => setGuide(true)}>役・役牌一覧</button>
        <button type="button" className="dialog-secondary" onClick={suspend}>{practice ? '練習をやり直す' : '対局を中断'}</button>
      </div>}
      {onPracticeExit ? <button type="button" className="dialog-secondary" onClick={onPracticeExit}>{efficiency ? '対局選択へ' : '元の振り返りに戻る'}</button> :
        practice && <a className="dialog-credit" href="#">対局へ戻る</a>}
      <a className="dialog-credit" href={`${import.meta.env.BASE_URL}third-party-notices.txt`} target="_blank" rel="noreferrer">素材・ライセンス</a>
    </TableDialog>}
    {view && playing && menu && guide && <TableDialog key="guide" kind="guide" title="役・役牌一覧"
      eyebrow="対局中に見られる早見表" onDismiss={() => setGuide(false)}><YakuGuide view={view} /></TableDialog>}
    {view && !playing && <ResultDialog key={view.phase} view={view} busy={busy} notice={notice} onNext={onNext}
      onHome={suspend} review={review} canUndo={canUndo} onUndo={undo} onReviewRetry={onReviewRetry}
      focusReview={focusReview} findLastRehearsal={findLastRehearsal} />}
    {efficiency?.feedback && <TableDialog kind="result" title={efficiency.title}
      eyebrow={`牌効率 ${efficiency.index + 1}/${efficiency.total}`} footer={<>
        <button type="button" className="dialog-secondary" onClick={onPracticeExit}>対局選択へ</button>
        <button type="button" className="dialog-secondary" onClick={onStart}>もう一度</button>
        <button type="button" className="dialog-primary" onClick={onNext} data-dialog-focus>
          {efficiency.index + 1 < efficiency.total ? '次の問題へ' : '最初から練習'}
        </button>
      </>}>
      <EfficiencyPracticeResult feedback={efficiency.feedback} />
      {efficiency.index + 1 === efficiency.total && <p className="efficiency-completion" data-testid="efficiency-completion">
        初回に効率のよい打牌を選べた問題 <b>{efficiency.firstCorrect}/{efficiency.total}</b>
      </p>}
    </TableDialog>}
    {practice && !efficiency && view && !decision && <TableDialog kind="result" title={rehearsal ? '解き直しの結果' : '練習結果'}
      eyebrow={rehearsal ? `${roundLabel(view)}・一打の練習` : '固定局面'}>
      {review && <><BeginnerReview items={review} reference={reference} /><ReviewEstimates items={review} /></>}
      <div className="dialog-actions">
        {!rehearsal && canUndo && <button type="button" className="dialog-primary" onClick={undo} data-dialog-focus>待った</button>}
        <button type="button" className="dialog-secondary" onClick={suspend}>{rehearsal ? 'もう一度解く' : '練習をやり直す'}</button>
        {onPracticeExit && <button type="button" className="dialog-primary" onClick={onPracticeExit} data-dialog-focus>元の振り返りに戻る</button>}
      </div>
      {!onPracticeExit && <a className="dialog-credit" href="#">対局へ戻る</a>}
    </TableDialog>}
  </main>;
}
