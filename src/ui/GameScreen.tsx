import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { analyzeCoach, coachObservation } from '../coach/analyze';
import { liveCue } from '../coach/live';
import type { LiveTileBadge } from '../coach/live-types';
import { tenpaiDistance } from '../coach/shapes';
import type { CoachMark } from '../coach/types';
import type { Action, ActionKind, Difficulty, Levels, MatchView, PlayerView, Seat, Tile } from '../engine/types';
import { estimatePosition } from '../estimate/position';
import type { ReviewItem } from '../estimate/types';
import CoachPanel from './CoachPanel';
import EstimatePanel, { ReviewEstimates } from './EstimatePanel';
import LiveCoach from './LiveCoach';
import TenpaiIndicator from './TenpaiIndicator';
import TileFace, { tileName } from './Tile';
import './game-screen.css';
import './table.css';
import './table-landscape.css';

export interface GameScreenProps {
  view: MatchView | null;
  levels: Levels;
  hasResume: boolean;
  busy: boolean;
  notice: string | null;
  onStart: () => void;
  onResume: () => void;
  onAction: (decisionId: string, actionId: string) => void;
  onNext: () => void;
  onHome: () => void;
  onLevels: (levels: Levels) => void;
  onPause: (paused: boolean) => void;
  practice?: boolean;
  review?: ReviewItem[];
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
type HelpTiming = 'live' | 'manual' | 'off';
type PanelMode = 'question' | 'compare' | 'closed';

function Gear() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" focusable="false" aria-hidden="true">
    <path d="m10 3-.7 2.4a7.5 7.5 0 0 0-1.6.9L5.3 5.7 3.4 9l1.7 1.8a7.5 7.5 0 0 0 0 1.9l-1.7 1.8 1.9 3.3 2.4-.6a7.5 7.5 0 0 0 1.6.9L10 21h4l.7-2.9a7.5 7.5 0 0 0 1.6-.9l2.4.6 1.9-3.3-1.7-1.8a7.5 7.5 0 0 0 0-1.9L20.6 9l-1.9-3.3-2.4.6a7.5 7.5 0 0 0-1.6-.9L14 3z" />
    <circle cx="12" cy="12" r="3.15" />
  </svg>;
}

function TableDialog({ kind, title, eyebrow, children, onDismiss, ready = true }: {
  kind: 'start' | 'menu' | 'result';
  title: string;
  eyebrow?: string;
  children: ReactNode;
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
  return <dialog ref={ref} className={`table-dialog table-dialog--${kind}`} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onDismiss?.(); }}>
    <div className="dialog-header">
      {eyebrow && <p>{eyebrow}</p>}
      <h1 id={heading}>{title}</h1>
      {onDismiss && <button className="dialog-close" type="button" aria-label="閉じる" onClick={onDismiss} data-dialog-focus>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
          focusable="false" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>}
    </div>
    {children}
  </dialog>;
}

function MatchSettings({ levels, busy, learning, onMode, onLevels, inMatch, showLevels = true }: {
  levels: Levels;
  busy: boolean;
  learning: boolean;
  onMode: (learning: boolean) => void;
  onLevels: (levels: Levels) => void;
  inMatch?: boolean;
  showLevels?: boolean;
}) {
  return <div className="dialog-settings">
    <fieldset className="dialog-modes">
      <legend>打牌操作</legend>
      <div>
        <button type="button" aria-pressed={learning} disabled={busy} onClick={() => onMode(true)}>
          <b>学習操作</b><small>選んでから確定</small>
        </button>
        <button type="button" aria-pressed={!learning} disabled={busy} onClick={() => onMode(false)}>
          <b>通常操作</b><small>一度押して確定</small>
        </button>
      </div>
    </fieldset>
    {showLevels && <fieldset className="dialog-levels">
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
    </fieldset>}
  </div>;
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

function SeatTiles({ player, position, offered, coached }: {
  player: PlayerView;
  position: Seat;
  offered?: Tile;
  coached: string[];
}) {
  const side = DIRECTIONS[position];
  return <>
    {position !== 0 && <FaceDownHand player={player} position={position} />}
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

function DoraDisplay({ view }: { view: MatchView }) {
  return <div className="table-dora">
    <span>ドラ表示</span>
    <div className="dora-tiles" aria-label="ドラ表示牌">
      {Array.from({ length: 5 }, (_, index) => {
        const tile = view.dora[index];
        return tile ? <TileFace key={index} tile={tile} /> : <TileFace key={index} concealed decorative className="dora-slot--empty" />;
      })}
    </div>
    <div className="dora-counters">
      <span><i aria-hidden="true" /> <b>{view.honba}</b>本場</span>
      <span><i aria-hidden="true" /> 供託<b>{view.sticks}</b></span>
    </div>
  </div>;
}

const badgeLabel: Record<LiveTileBadge, [string, string]> = {
  efficiency: ['速', '手の速さの候補'],
  safety: ['守', '立直者への現物の候補'],
  combined: ['両', '手の速さと現物の候補'],
};

function Hand({ tiles, actions, selected, kind, disabled, onPick, onPreview, badges }: {
  tiles: Tile[];
  actions: Action[];
  selected: Action | null;
  kind: 'discard' | 'riichi';
  disabled: boolean;
  onPick: (action: Action) => void;
  onPreview: (id?: string) => void;
  badges?: Record<string, LiveTileBadge>;
}) {
  const hand = useRef<HTMLDivElement>(null);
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
  return <div ref={hand} className="human-hand" aria-label="自分の手牌">
    {tiles.map(tile => {
      const action = actions.find(candidate => candidate.kind === kind && candidate.tileId === tile.id);
      const picked = !!action && selected?.id === action.id;
      const badge = action ? badges?.[tile.id] : undefined;
      return <button type="button" key={tile.id} data-tile-id={tile.id}
        data-coach-badge={badge}
        className={`hand-tile${tile.drawn ? ' is-drawn' : ''}${picked ? ' is-selected' : ''}${action ? ' is-legal' : ''}`}
        aria-label={`${tileName(tile.code)}${tile.drawn ? '、ツモ牌' : ''}${picked ? '、仮選択中' : ''}${badge ? `、${badgeLabel[badge][1]}` : ''}`}
        aria-pressed={picked} disabled={disabled || !action} onKeyDown={navigate} onClick={() => action && onPick(action)}
        onPointerEnter={event => { if (event.pointerType === 'mouse') onPreview(action?.id); }}
        onPointerLeave={event => { if (event.pointerType === 'mouse') onPreview(); }}
        onFocus={event => { if (event.currentTarget.matches(':focus-visible')) onPreview(action?.id); }}
        onBlur={() => onPreview()}>
        <TileFace tile={tile} decorative />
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

function ResultDialog({ view, busy, notice, onNext, onHome, review }: Pick<GameScreenProps, 'busy' | 'notice' | 'onNext' | 'onHome' | 'review'> & { view: MatchView }) {
  const ended = view.phase === 'match-end';
  const order = view.final?.order ?? [...view.players].sort((a, b) => b.score - a.score).map(player => player.seat);
  const scoreDelta = view.result?.delta;
  const selfRank = order.indexOf(view.human) + 1;
  return <TableDialog kind="result" eyebrow={ended ? '四人東風 終局' : roundLabel(view)} ready={!busy}
    title={ended ? `${selfRank}位で終局` : view.result?.title ?? '局終了'}>
    {notice && <p className="dialog-status" role="status">{notice}</p>}
    {!ended && view.result?.details.length ? <p className="dialog-result-details">{view.result.details.join(' ・ ')}</p> : null}
    <ol className="dialog-score-list" aria-label={ended ? '最終順位' : '点棒の移動'}>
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
    </ol>
    <div className="dialog-actions">
      <button type="button" className={ended ? 'dialog-primary' : 'dialog-secondary'} onClick={onHome}
        data-dialog-focus={ended ? '' : undefined}>{ended ? '対局選択へ' : '対局を中断'}</button>
      {!ended && <button type="button" className="dialog-primary" onClick={onNext} disabled={busy} data-dialog-focus>次局へ</button>}
    </div>
    {review && <ReviewEstimates items={review} />}
  </TableDialog>;
}

export default function GameScreen(props: GameScreenProps) {
  const { view, levels, hasResume, busy, notice, onStart, onResume, onAction, onNext, onHome, onLevels, onPause, practice, review } = props;
  const [learning, setLearning] = useState(true);
  const [menu, setMenu] = useState(false);
  const [selection, setSelection] = useState<{ decision: string; action?: string; riichi: boolean } | null>(null);
  const [helpTiming, setHelpTiming] = useState<HelpTiming>('live');
  const [preview, setPreview] = useState<{ decision: string; actionId: string } | null>(null);
  const [coach, setCoach] = useState<{ decision: string; mode: PanelMode } | null>(null);
  const [marks, setMarks] = useState<{ decision: string; mark: CoachMark } | null>(null);
  const coachTrigger = useRef<HTMLButtonElement>(null);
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
  const previewDiscardId = selected?.tileId ? selected.id : undefined;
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
    previewId: preview && preview.decision === decision?.id ? preview.actionId : undefined,
    riichiMode: riichi,
  }) : null;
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
  const setMode = (next: boolean) => {
    setLearning(next);
    setSelection(null);
    setPreview(null);
  };
  const commit = (action: Action) => {
    if (!decision || busy) return;
    onAction(decision.id, action.id);
    setSelection(null);
    setCoach(null);
    setMarks(null);
  };
  const pick = (action: Action) => {
    if (!decision || busy) return;
    if (!learning || selected?.id === action.id) commit(action);
    else {
      setSelection({ decision: decision.id, action: action.id, riichi });
      setPreview(null);
      setMarks(null);
    }
  };
  const chooseContext = (action: Action) => {
    if (!decision || busy) return;
    const canMissRon = action.kind === 'pass' && actions.some(candidate => candidate.kind === 'ron');
    if (!learning || (!['chi', 'pon', 'kan'].includes(action.kind) && !canMissRon)) {
      commit(action);
      return;
    }
    setSelection({ decision: decision.id, action: action.id, riichi: false });
    setMarks(null);
  };

  const turnText = !view ? '' : practice ? decision ? '練習・南家9巡目' : '練習終了' : !playing ? '局終了' :
    decision?.offered ? '鳴き・和了の選択' : decision ? 'あなたの手番' :
    view.player === view.human ? '対局進行中' : `${NAMES[relative(view.player, view.human)]}の手番`;
  return <main className="table-stage" aria-label="麻雀検討卓">
    <section className="mahjong-board" aria-label="麻雀卓" data-decision-id={decision?.id} data-idle={view ? undefined : ''}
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
        <strong className="table-round">{view ? roundLabel(view) : '四人東風'}</strong>
        {view && <>
          <div className="table-counters">
            <span className="table-honba"><strong>{view.honba}</strong> 本場</span>
            <span className="table-sticks">供託 <strong>{view.sticks}</strong></span>
            <span className="table-wall-count">残り <strong>{view.remaining}</strong></span>
          </div>
          <span className={`table-turn${decision ? ' is-human' : ''}`} role="status">{turnText}</span>
        </>}
      </div>
      {!view && <EmptyTable />}
      {view && <>
        <DoraDisplay view={view} />
        {playing && <button type="button" className="table-gear" aria-label="対局メニュー" title="対局メニュー" onClick={() => toggleMenu(true)}><Gear /></button>}
        <div className="table-scoreboard" role="group" aria-label="四家の点棒">
          {view.players.map(player => <SeatScore key={player.seat} player={player} position={relative(player.seat, view.human)}
            active={player.seat === view.player && !!playing} coached={coached?.seat === player.seat} />)}
        </div>
        {view.players.map(player => <SeatTiles key={player.seat} player={player} position={relative(player.seat, view.human)}
          offered={decision?.offered} coached={coached?.riverIds ?? []} />)}
        <Hand tiles={view.hand} actions={actions} selected={selected} kind={riichi ? 'riichi' : 'discard'}
          disabled={!decision || busy} onPick={pick} badges={cue?.badges}
          onPreview={id => { if (live) setPreview(decision && id ? { decision: decision.id, actionId: id } : null); }} />
        {distance && <TenpaiIndicator {...distance} />}
        {playing && <ContextActions view={view} selected={selected} riichi={riichi} busy={busy}
          callHint={callHint} hintInLive={hintInLive}
          onArm={() => decision && setSelection({ decision: decision.id, riichi: !riichi })}
          onChoose={chooseContext} onConfirm={commit} onClear={() => setSelection(null)} />}
        {canCoach && <button type="button" className="coach-trigger" ref={coachTrigger}
          aria-expanded={!!coachMode} disabled={busy}
          onClick={() => coachMode ? closeCoach() : setPanel(selected || decision?.offered || live ? 'compare' : 'question')}>
          {decision?.offered || selected?.kind === 'kan' ? '鳴きを比較' : selected ? '打牌を比較' : live ? '候補を比較' : '考えるヒント'}
        </button>}
        {!!cue && !coachMode && <LiveCoach cue={cue} callHint={hintInLive ? callHint : undefined} />}
        {coachMode && <CoachPanel key={decision?.id} view={view} analysis={analysis} selectedActionId={selected?.id ?? null}
          mode={coachMode} onExplain={() => setPanel('compare')} onClose={closeCoach}
          estimate={numericPosition && analysis && <EstimatePanel position={numericPosition}
            analysis={analysis} selectedId={selected?.id} />}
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
      <details className="dialog-options">
        <summary>対局設定</summary>
        <MatchSettings levels={levels} busy={busy} learning={learning} onMode={setMode} onLevels={onLevels} />
      </details>
    </TableDialog>}
    {view && playing && menu && <TableDialog key="menu" kind="menu" title="対局メニュー" onDismiss={() => toggleMenu(false)}>
      {notice && <p className="dialog-status" role="status">{notice}</p>}
      <MatchSettings levels={levels} busy={busy} learning={learning} onMode={setMode} onLevels={onLevels} inMatch showLevels={!practice} />
      <label className="coach-mode-setting">
        <span>卓上の助言</span>
        <select value={helpTiming} onChange={event => {
          setHelpTiming(event.target.value as HelpTiming);
          setCoach(null);
          setMarks(null);
        }}>
          <option value="live">リアルタイム</option>
          <option value="manual">必要なときに開く</option>
          <option value="off">対局中は表示しない</option>
        </select>
      </label>
      <div className="dialog-actions"><button type="button" className="dialog-secondary" onClick={suspend}>
        {practice ? '練習をやり直す' : '対局を中断'}
      </button></div>
      {practice && <a className="dialog-credit" href="#">対局へ戻る</a>}
      <a className="dialog-credit" href={`${import.meta.env.BASE_URL}third-party-notices.txt`} target="_blank" rel="noreferrer">素材・ライセンス</a>
    </TableDialog>}
    {view && !playing && <ResultDialog key={view.phase} view={view} busy={busy} notice={notice} onNext={onNext}
      onHome={suspend} review={review} />}
    {practice && view && !decision && !!review?.length && <TableDialog kind="result" title="練習結果" eyebrow="固定局面">
      <p className="dialog-status">打牌を確定しました。確定前の同じ局面から試算できます。</p>
      <ReviewEstimates items={review} />
      <div className="dialog-actions"><button type="button" className="dialog-primary" onClick={suspend} data-dialog-focus>練習をやり直す</button></div>
      <a className="dialog-credit" href="#">対局へ戻る</a>
    </TableDialog>}
  </main>;
}
