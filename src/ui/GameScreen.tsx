import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Action, ActionKind, Difficulty, Levels, MatchView, PlayerView, Seat, Tile } from '../engine/types';
import TileFace, { tileName } from './Tile';
import './game-screen.css';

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
}

const WINDS = ['東', '南', '西', '北'] as const;
const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  beginner: '初級',
  intermediate: '中級',
  advanced: '上級',
};
const RELATIVE_LABELS = ['あなた', '下家', '対面', '上家'] as const;

function formatScore(score: number): string {
  return new Intl.NumberFormat('ja-JP').format(score);
}

function relativeSeat(seat: Seat, human: Seat): 0 | 1 | 2 | 3 {
  return ((seat - human + 4) % 4) as 0 | 1 | 2 | 3;
}

function roundLabel(view: MatchView): string {
  return `${WINDS[view.roundWind]}${view.round}局`;
}

function Brand() {
  return (
    <span className="app-brand" aria-label="麻雀検討卓">
      <span className="app-brand__mark" aria-hidden="true">發</span>
      <span className="app-brand__text">麻雀検討卓</span>
    </span>
  );
}

interface HeaderProps {
  home?: boolean;
  onHome?: () => void;
  learningMode?: boolean;
  busy?: boolean;
}

function AppHeader({ home = false, onHome, learningMode, busy }: HeaderProps) {
  return (
    <header className="app-header">
      <div className="app-header__inner">
        {home ? <Brand /> : (
          <button type="button" className="app-header__brand-button" onClick={onHome} aria-label="開始画面へ戻る">
            <Brand />
          </button>
        )}
        <div className="app-header__context" aria-label="現在の表示">
          {!home && <span className={`mode-pill${learningMode ? ' mode-pill--learning' : ''}`}>{learningMode ? '学習操作' : '通常操作'}</span>}
          <span>{home ? '四人東風・ひとり練習' : '対局中'}</span>
        </div>
      </div>
    </header>
  );
}

interface LevelSelectorsProps {
  levels: Levels;
  onLevels: (levels: Levels) => void;
  compact?: boolean;
  disabled?: boolean;
}

function LevelSelectors({ levels, onLevels, compact = false, disabled = false }: LevelSelectorsProps) {
  const update = (seat: 1 | 2 | 3, value: Difficulty) => {
    const next: Levels = [...levels];
    next[seat] = value;
    onLevels(next);
  };
  return (
    <div className={`level-selectors${compact ? ' level-selectors--compact' : ''}`}>
      {([1, 2, 3] as const).map((seat) => (
        <label className="level-control" key={seat}>
          <span><b>{RELATIVE_LABELS[seat]}</b><small> CPU</small></span>
          <select
            aria-label={`${RELATIVE_LABELS[seat]}のCPUレベル`}
            value={levels[seat]}
            onChange={(event) => update(seat, event.target.value as Difficulty)}
            disabled={disabled}
          >
            {(Object.keys(DIFFICULTY_LABELS) as Difficulty[]).map((level) => (
              <option value={level} key={level}>{DIFFICULTY_LABELS[level]}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

interface HomeScreenProps {
  levels: Levels;
  hasResume: boolean;
  busy: boolean;
  notice: string | null;
  learningMode: boolean;
  onLearningMode: (value: boolean) => void;
  onStart: () => void;
  onResume: () => void;
  onLevels: (levels: Levels) => void;
}

function HomeScreen(props: HomeScreenProps) {
  return (
    <div className="app-page app-page--home">
      <AppHeader home />
      <main className="home-main">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-hero__copy">
            <p className="eyebrow">考える時間に、制限はありません</p>
            <h1 id="home-title">一打ずつ考えて、<br />自分の麻雀にする。</h1>
            <p className="home-hero__lead">CPU三人との四人東風戦。選んだ牌をもう一度押して確定する学習操作で、焦らず実戦の流れを身につけます。</p>
            <div className="hero-tiles" aria-hidden="true">
              {['m2', 'm3', 'm4', 'p4', 'p5', 'p6', 's6', 's7', 's8', 'z6'].map((code, index) => (
                <TileFace code={code} decorative key={`${code}-${index}`} />
              ))}
            </div>
          </div>

          <section className="start-card" aria-labelledby="start-title">
            <div className="start-card__heading">
              <div>
                <p className="start-card__kicker">対局設定</p>
                <h2 id="start-title">四人東風</h2>
              </div>
              <span className="unlimited-badge">時間無制限</span>
            </div>

            {props.notice && <p className="notice-banner" role="status">{props.notice}</p>}

            <fieldset className="mode-picker">
              <legend>牌の決め方</legend>
              <button
                type="button"
                className={props.learningMode ? 'is-active' : ''}
                aria-pressed={props.learningMode}
                onClick={() => props.onLearningMode(true)}
                disabled={props.busy}
              >
                <span className="mode-picker__icon" aria-hidden="true">選</span>
                <span><b>学習操作</b><small>選んで、もう一度押して確定</small></span>
              </button>
              <button
                type="button"
                className={!props.learningMode ? 'is-active' : ''}
                aria-pressed={!props.learningMode}
                onClick={() => props.onLearningMode(false)}
                disabled={props.busy}
              >
                <span className="mode-picker__icon" aria-hidden="true">打</span>
                <span><b>通常操作</b><small>クリックですぐ打牌</small></span>
              </button>
            </fieldset>

            <div className="cpu-settings">
              <div className="setting-label"><span>対戦CPU</span><small>席ごとに選べます</small></div>
              <LevelSelectors levels={props.levels} onLevels={props.onLevels} disabled={props.busy} />
            </div>

            <div className="start-actions">
              <button type="button" className="primary-action" onClick={props.onStart} disabled={props.busy}>
                <span>{props.busy ? '準備しています…' : '四人東風を始める'}</span><span aria-hidden="true">→</span>
              </button>
              {props.hasResume && (
                <button type="button" className="resume-action" onClick={props.onResume} disabled={props.busy}>
                  <span className="resume-action__icon" aria-hidden="true">↻</span>
                  <span><b>続きから</b><small>保存した対局を再開</small></span>
                </button>
              )}
            </div>
          </section>
        </section>

        <section className="home-features" aria-label="学習の特徴">
          <article><span aria-hidden="true">01</span><div><h2>迷ってから決める</h2><p>学習操作なら一度目は仮選択。手牌と場を見直してから確定できます。</p></div></article>
          <article><span aria-hidden="true">02</span><div><h2>実戦の流れで覚える</h2><p>打牌、鳴き、立直、和了、流局まで、東風戦を通して練習します。</p></div></article>
          <article><span aria-hidden="true">03</span><div><h2>いつでも中断できる</h2><p>対局は端末に保存。ページを閉じても、直前の手番から戻れます。</p></div></article>
        </section>
      </main>
      <footer className="app-footer"><span>麻雀検討卓</span><span>ソロ四人麻雀・学習用</span></footer>
    </div>
  );
}

function River({ player, human, position }: { player: PlayerView; human: Seat; position: 0 | 1 | 2 | 3 }) {
  return (
    <div
      className={`table-river table-river--${['self', 'right', 'across', 'left'][position]}`}
      aria-label={`${RELATIVE_LABELS[position]}の河`}
      data-testid={player.seat === human ? 'human-river' : undefined}
    >
      {player.river.map((tile, index) => (
        <span className={`river-tile${tile.riichi || tile.sideways ? ' river-tile--declaration' : ''}`} key={tile.id || `${tile.code}-${index}`}>
          <TileFace tile={tile} />
        </span>
      ))}
    </div>
  );
}

function Melds({ player, position }: { player: PlayerView; position: 0 | 1 | 2 | 3 }) {
  if (!player.melds.length) return null;
  return (
    <div className={`melds melds--${['self', 'right', 'across', 'left'][position]}`} aria-label={`${RELATIVE_LABELS[position]}の副露`}>
      {player.melds.map((meld, meldIndex) => (
        <span className="meld" key={meldIndex}>
          {meld.map((tile, tileIndex) => <TileFace tile={tile} key={tile.id || `${tile.code}-${tileIndex}`} />)}
        </span>
      ))}
    </div>
  );
}

function OpponentHand({ player, position }: { player: PlayerView; position: 1 | 2 | 3 }) {
  const count = Math.max(0, Math.min(player.concealedCount, 14));
  return (
    <div className={`opponent-hand opponent-hand--${['self', 'right', 'across', 'left'][position]}`} aria-label={`${RELATIVE_LABELS[position]}の手牌 ${count}枚`}>
      {Array.from({ length: count }, (_, index) => <TileFace code="z5" concealed decorative key={index} />)}
    </div>
  );
}

function PlayerBadge({ player, human, active }: { player: PlayerView; human: Seat; active: boolean }) {
  const position = relativeSeat(player.seat, human);
  return (
    <div className={`player-badge player-badge--${['self', 'right', 'across', 'left'][position]}${active ? ' is-active' : ''}${player.seat === human ? ' is-human' : ''}`}>
      <span className={`wind-chip${player.wind === 0 ? ' wind-chip--dealer' : ''}`}>{WINDS[player.wind]}</span>
      <span className="player-badge__name">{RELATIVE_LABELS[position]}</span>
      <b>{formatScore(player.score)}</b>
      {player.riichi && <span className="riichi-badge">立直</span>}
    </div>
  );
}

interface HandProps {
  hand: Tile[];
  actions: Action[];
  activeKind: 'discard' | 'riichi';
  selectedActionId: string | null;
  learningMode: boolean;
  disabled: boolean;
  onTileAction: (action: Action) => void;
}

function HumanHand({ hand, actions, activeKind, selectedActionId, learningMode, disabled, onTileAction }: HandProps) {
  const handRef = useRef<HTMLDivElement>(null);
  const actionForTile = (tile: Tile) => actions.find((action) => action.kind === activeKind && action.tileId === tile.id);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault();
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(handRef.current?.querySelectorAll<HTMLButtonElement>('button[data-tile-id]:not(:disabled)') ?? []);
    if (!buttons.length) return;
    const current = buttons.indexOf(event.currentTarget);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
    event.preventDefault();
  };
  return (
    <div className="human-hand" aria-label="自分の手牌" ref={handRef}>
      {hand.map((tile, index) => {
        const action = actionForTile(tile);
        const selected = action?.id === selectedActionId;
        const isDrawn = tile.drawn === true;
        return (
          <button
            type="button"
            className={`hand-tile${selected ? ' is-selected' : ''}${isDrawn ? ' is-drawn' : ''}${action ? ' is-legal' : ''}`}
            key={tile.id}
            data-tile-id={tile.id}
            aria-label={`${tileName(tile.code)}${isDrawn ? '、ツモ牌' : ''}${selected ? '、仮選択中' : ''}`}
            aria-pressed={selected}
            disabled={disabled || !action}
            onClick={() => action && onTileAction(action)}
            onKeyDown={onKeyDown}
          >
            <TileFace tile={tile} decorative />
            {isDrawn && <span className="drawn-label">ツモ</span>}
            {selected && learningMode && <span className="selected-pin" aria-hidden="true">選択</span>}
          </button>
        );
      })}
    </div>
  );
}

const ACTION_ORDER: ActionKind[] = ['ron', 'tsumo', 'riichi', 'chi', 'pon', 'kan', 'abort', 'pass'];
const ACTION_LABEL: Record<ActionKind, string> = {
  discard: '打牌', riichi: '立直', chi: 'チー', pon: 'ポン', kan: 'カン', ron: 'ロン', tsumo: 'ツモ', pass: '見送る', abort: '九種九牌',
};

interface ActionPanelProps {
  view: MatchView;
  levels: Levels;
  learningMode: boolean;
  selectedAction: Action | null;
  activeKind: 'discard' | 'riichi';
  busy: boolean;
  onLearningMode: (value: boolean) => void;
  onLevels: (levels: Levels) => void;
  onArmRiichi: () => void;
  onCommit: (action: Action) => void;
  onDirectAction: (action: Action) => void;
}

function ActionPanel(props: ActionPanelProps) {
  const decision = props.view.decision;
  const isHumanTurn = decision?.seat === props.view.human;
  const actions = decision?.actions ?? [];
  const nonDiscardActions = actions.filter((action) => action.kind !== 'discard');
  const hasRiichi = nonDiscardActions.some((action) => action.kind === 'riichi');
  const offered = decision?.offered;
  const actionGroups = ACTION_ORDER.flatMap((kind) => {
    const matching = nonDiscardActions.filter((action) => action.kind === kind);
    if (!matching.length || kind === 'riichi') return [];
    return matching;
  });

  let instruction = 'CPUの打牌を待っています。';
  if (isHumanTurn) {
    if (props.activeKind === 'riichi') instruction = '立直する宣言牌を選んでください。';
    else if (offered) instruction = `${tileName(offered.code)}への応答を選んでください。`;
    else instruction = props.learningMode ? '切る牌を選び、もう一度押すか確認ボタンで確定します。' : '切る牌をクリックすると、そのまま打牌します。';
  }

  return (
    <aside className="action-panel" aria-labelledby="action-panel-title">
      <div className="action-panel__head">
        <div>
          <p className="panel-kicker">あなたの手番</p>
          <h2 id="action-panel-title">{isHumanTurn ? (offered ? '鳴き・和了の選択' : '一打を選ぶ') : '対局の進行'}</h2>
        </div>
        <span className="turn-status"><i aria-hidden="true" />{isHumanTurn ? '入力待ち' : '進行中'}</span>
      </div>

      <p className="action-instruction" aria-live="polite">{instruction}</p>

      {offered && (
        <div className="offered-tile">
          <TileFace tile={offered} />
          <div><small>{decision?.from != null ? `${RELATIVE_LABELS[relativeSeat(decision.from, props.view.human)]}から` : '直前の打牌'}</small><b>{tileName(offered.code)}</b></div>
        </div>
      )}

      {isHumanTurn && (hasRiichi || actionGroups.length > 0) && (
        <div className="action-choices" aria-label="選べる行動">
          {hasRiichi && (
            <button type="button" className={`action-chip action-chip--riichi${props.activeKind === 'riichi' ? ' is-active' : ''}`} onClick={props.onArmRiichi} disabled={props.busy}>
              <span aria-hidden="true">棒</span><b>立直</b><small>{props.activeKind === 'riichi' ? '宣言牌を選択中' : '宣言牌を選ぶ'}</small>
            </button>
          )}
          {actionGroups.map((action) => (
            <button
              type="button"
              className={`action-chip action-chip--${action.kind}`}
              onClick={() => props.onDirectAction(action)}
              disabled={props.busy}
              key={action.id}
            >
              <span aria-hidden="true">{action.kind === 'pass' ? '―' : ACTION_LABEL[action.kind].slice(0, 1)}</span>
              <b>{action.label || ACTION_LABEL[action.kind]}</b>
              <small>{action.kind === 'pass' ? '鳴かずに進む' : 'この行動を確定'}</small>
            </button>
          ))}
        </div>
      )}

      {isHumanTurn && props.selectedAction && props.learningMode && (
        <div className="selection-card">
          <div className="selection-card__tile"><TileFace code={props.selectedAction.tileId ? props.view.hand.find((tile) => tile.id === props.selectedAction?.tileId)?.code : undefined} /></div>
          <div><small>仮選択中</small><b>{props.selectedAction.label}</b><span>確定するまで局は進みません</span></div>
          <button type="button" className="confirm-action" onClick={() => props.onCommit(props.selectedAction!)} disabled={props.busy}>
            {props.selectedAction.label || 'この牌を切る'}
          </button>
        </div>
      )}

      {isHumanTurn && !props.selectedAction && !offered && (
        <div className="learning-tip">
          <span aria-hidden="true">?</span>
          <p><b>場を見てから選びましょう</b>ドラ、相手の河、残り枚数を確認できます。時間制限はありません。</p>
        </div>
      )}

      <div className="panel-spacer" />

      <section className="operation-settings" aria-labelledby="operation-title">
        <div className="operation-settings__title"><h3 id="operation-title">操作</h3><span>いつでも変更できます</span></div>
        <div className="segmented-control" role="group" aria-label="牌の決め方">
          <button type="button" aria-pressed={props.learningMode} className={props.learningMode ? 'is-active' : ''} onClick={() => props.onLearningMode(true)} disabled={props.busy}>学習</button>
          <button type="button" aria-pressed={!props.learningMode} className={!props.learningMode ? 'is-active' : ''} onClick={() => props.onLearningMode(false)} disabled={props.busy}>通常</button>
        </div>
      </section>

      <details className="cpu-details">
        <summary>CPUの強さ</summary>
        <p>変更は次局から反映されます。</p>
        <LevelSelectors levels={props.levels} onLevels={props.onLevels} compact disabled={props.busy} />
      </details>
    </aside>
  );
}

interface TableScreenProps extends Pick<GameScreenProps, 'levels' | 'busy' | 'notice' | 'onAction' | 'onLevels'> {
  view: MatchView;
  learningMode: boolean;
  onLearningMode: (value: boolean) => void;
  onHome: () => void;
}

function TableScreen(props: TableScreenProps) {
  const { view } = props;
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);
  const [activeKind, setActiveKind] = useState<'discard' | 'riichi'>('discard');
  const [mobilePane, setMobilePane] = useState<'table' | 'actions'>('table');
  const decisionId = view.decision?.id ?? null;
  const actions = view.decision?.actions ?? [];
  const selectedAction = actions.find((action) => action.id === selectedActionId) ?? null;
  const isHumanTurn = view.decision?.seat === view.human;
  const players = useMemo(() => [...view.players].sort((a, b) => relativeSeat(a.seat, view.human) - relativeSeat(b.seat, view.human)), [view.players, view.human]);

  useEffect(() => {
    setSelectedActionId(null);
    setActiveKind('discard');
    if (view.decision?.offered && view.decision.seat === view.human && window.matchMedia('(max-width: 850px)').matches) {
      setMobilePane('actions');
    }
  }, [decisionId]);

  const commit = (action: Action) => {
    if (!view.decision || props.busy) return;
    props.onAction(view.decision.id, action.id);
    setSelectedActionId(null);
  };

  const chooseTileAction = (action: Action) => {
    if (!props.learningMode) {
      commit(action);
      return;
    }
    if (selectedActionId === action.id) commit(action);
    else {
      setSelectedActionId(action.id);
    }
  };

  const directAction = (action: Action) => {
    if (action.tileId && ['riichi', 'discard'].includes(action.kind)) {
      setActiveKind(action.kind as 'discard' | 'riichi');
      setSelectedActionId(props.learningMode ? action.id : null);
      if (!props.learningMode) commit(action);
      return;
    }
    commit(action);
  };

  const armRiichi = () => {
    setActiveKind((current) => current === 'riichi' ? 'discard' : 'riichi');
    setSelectedActionId(null);
    setMobilePane('table');
  };

  return (
    <div className="app-page app-page--table">
      <AppHeader onHome={props.onHome} learningMode={props.learningMode} busy={props.busy} />
      <main className="table-main">
        <div className="table-heading">
          <div>
            <p className="eyebrow">四人東風</p>
            <h1>{roundLabel(view)} <span>{view.honba > 0 ? `${view.honba}本場` : '0本場'}</span></h1>
          </div>
          <div className="table-heading__facts">
            <span><small>残り</small><b>{view.remaining}</b><small>枚</small></span>
            <span><small>供託</small><b>{view.sticks}</b><small>本</small></span>
          </div>
        </div>

        {props.notice && <p className="notice-banner notice-banner--floating" role="status">{props.notice}</p>}

        <div className="mobile-pane-switch" aria-label="表示切り替え">
          <button type="button" className={mobilePane === 'table' ? 'is-active' : ''} aria-pressed={mobilePane === 'table'} onClick={() => setMobilePane('table')}>卓を見る</button>
          <button type="button" className={mobilePane === 'actions' ? 'is-active' : ''} aria-pressed={mobilePane === 'actions'} onClick={() => setMobilePane('actions')}>操作を選ぶ{selectedAction && <i aria-hidden="true" />}</button>
        </div>

        <div className="table-layout" data-mobile-pane={mobilePane}>
          <section className="board-shell" aria-label={`${roundLabel(view)}の麻雀卓`}>
            <div className="board-topline">
              <span><i className="live-dot" aria-hidden="true" />{isHumanTurn ? 'あなたの手番' : `${RELATIVE_LABELS[relativeSeat(view.player, view.human)]}の手番`}</span>
              <span>時間無制限</span>
            </div>
            <div className="mahjong-board" data-decision-id={view.decision?.id}>
              <div className="felt-texture" aria-hidden="true" />

              <div className="dora-display">
                <span>ドラ表示</span>
                <div>{view.dora.map((tile, index) => <TileFace tile={tile} key={tile.id || index} />)}</div>
              </div>

              {players.map((player) => {
                const position = relativeSeat(player.seat, view.human);
                return <PlayerBadge player={player} human={view.human} active={player.seat === view.player} key={`badge-${player.seat}`} />;
              })}

              {players.map((player) => {
                const position = relativeSeat(player.seat, view.human);
                return <River player={player} human={view.human} position={position} key={`river-${player.seat}`} />;
              })}

              {players.map((player) => {
                const position = relativeSeat(player.seat, view.human);
                return <Melds player={player} position={position} key={`meld-${player.seat}`} />;
              })}

              {players.filter((player) => player.seat !== view.human).map((player) => {
                const position = relativeSeat(player.seat, view.human) as 1 | 2 | 3;
                return <OpponentHand player={player} position={position} key={`hand-${player.seat}`} />;
              })}

              <div className="table-hub" aria-label={`${roundLabel(view)}、残り${view.remaining}枚`}>
                <div className="table-hub__round"><b>{WINDS[view.roundWind]}</b><span>{view.round}局</span></div>
                <div className="table-hub__meta"><span><i className="counter-stick" aria-hidden="true" />{view.honba}</span><span><i className="riichi-stick" aria-hidden="true" />{view.sticks}</span></div>
              </div>

              <HumanHand
                hand={view.hand}
                actions={actions}
                activeKind={activeKind}
                selectedActionId={selectedActionId}
                learningMode={props.learningMode}
                disabled={!isHumanTurn || props.busy}
                onTileAction={chooseTileAction}
              />

              {props.busy && !props.notice && <div className="board-busy" role="status"><span className="spinner" aria-hidden="true" />局を進めています</div>}
            </div>
            <div className="board-status" aria-live="polite">
              <span>{selectedAction ? `${selectedAction.label}を仮選択中` : isHumanTurn ? '手牌を選べます' : 'CPUが考えています'}</span>
              <span className="board-links">
                <a href={`${import.meta.env.BASE_URL}third-party-notices.txt`} target="_blank" rel="noreferrer">素材・ライセンス</a>
                <button type="button" onClick={props.onHome}>開始画面へ</button>
              </span>
            </div>
          </section>

          <ActionPanel
            view={view}
            levels={props.levels}
            learningMode={props.learningMode}
            selectedAction={selectedAction}
            activeKind={activeKind}
            busy={props.busy}
            onLearningMode={props.onLearningMode}
            onLevels={props.onLevels}
            onArmRiichi={armRiichi}
            onCommit={commit}
            onDirectAction={directAction}
          />
        </div>
      </main>
    </div>
  );
}

interface ResultShellProps {
  view: MatchView;
  busy: boolean;
  notice: string | null;
  onHome: () => void;
  children: ReactNode;
}

function ResultShell({ view, busy, notice, onHome, children }: ResultShellProps) {
  return (
    <div className="app-page app-page--result">
      <AppHeader onHome={onHome} busy={busy} />
      <main className="result-main">
        <div className="result-heading"><p className="eyebrow">{roundLabel(view)}</p><h1>対局の結果</h1></div>
        {notice && <p className="notice-banner" role="status">{notice}</p>}
        {children}
      </main>
    </div>
  );
}

function RoundResultScreen({ view, busy, notice, onNext, onHome }: { view: MatchView; busy: boolean; notice: string | null; onNext: () => void; onHome: () => void }) {
  const result = view.result;
  const sorted = [...view.players].sort((a, b) => b.score - a.score);
  return (
    <ResultShell view={view} busy={busy} notice={notice} onHome={onHome}>
      <section className="round-result-card" aria-labelledby="round-result-title">
        <div className="round-result-card__hero">
          <span className="result-seal" aria-hidden="true">局</span>
          <div><p>局終了</p><h2 id="round-result-title">{result?.title ?? '点棒を精算しました'}</h2></div>
        </div>
        {result?.details?.length ? <ul className="result-details">{result.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul> : null}
        <div className="score-movements" aria-label="点棒の移動">
          {sorted.map((player, rank) => {
            const delta = result?.delta[player.seat] ?? 0;
            const position = relativeSeat(player.seat, view.human);
            return (
              <div className={player.seat === view.human ? 'is-human' : ''} key={player.seat}>
                <span className="placement">{rank + 1}</span>
                <span className={`wind-chip${player.wind === 0 ? ' wind-chip--dealer' : ''}`}>{WINDS[player.wind]}</span>
                <span className="score-name">{RELATIVE_LABELS[position]}</span>
                <b>{formatScore(player.score)}<small>点</small></b>
                <strong className={delta > 0 ? 'is-plus' : delta < 0 ? 'is-minus' : ''}>{delta > 0 ? '+' : ''}{formatScore(delta)}</strong>
              </div>
            );
          })}
        </div>
        <div className="result-actions">
          <button type="button" className="secondary-action" onClick={onHome}>いったん中断</button>
          <button type="button" className="primary-action" onClick={onNext} disabled={busy}><span>{busy ? '準備しています…' : '次局へ'}</span><span aria-hidden="true">→</span></button>
        </div>
      </section>
      {!notice && <p className="save-note"><span aria-hidden="true">✓</span>ここまでの対局は、この端末に保存されています。</p>}
    </ResultShell>
  );
}

function MatchResultScreen({ view, busy, notice, onHome }: { view: MatchView; busy: boolean; notice: string | null; onHome: () => void }) {
  const final = view.final;
  const order = final?.order ?? ([...view.players].sort((a, b) => b.score - a.score).map((player) => player.seat) as Seat[]);
  const scores = final?.scores ?? ([...view.players].sort((a, b) => a.seat - b.seat).map((player) => player.score) as [number, number, number, number]);
  const humanRank = order.indexOf(view.human) + 1;
  return (
    <ResultShell view={view} busy={busy} notice={notice} onHome={onHome}>
      <section className="match-result-card" aria-labelledby="match-result-title">
        <div className="final-hero">
          <p>四人東風・終局</p>
          <div className="final-rank"><span>最終順位</span><b>{humanRank || '―'}</b><strong>位</strong></div>
          <h2 id="match-result-title">最後までおつかれさまでした</h2>
        </div>
        <ol className="final-ranking" aria-label="最終順位">
          {order.map((seat, index) => {
            const player = view.players.find((candidate) => candidate.seat === seat);
            if (!player) return null;
            return (
              <li className={seat === view.human ? 'is-human' : ''} key={seat}>
                <span className="final-ranking__place">{index + 1}<small>位</small></span>
                <span className={`wind-chip${player.wind === 0 ? ' wind-chip--dealer' : ''}`}>{WINDS[player.wind]}</span>
                <span className="final-ranking__name">{RELATIVE_LABELS[relativeSeat(seat, view.human)]}{seat === view.human && <small>あなた</small>}</span>
                <b>{formatScore(scores[seat])}<small>点</small></b>
              </li>
            );
          })}
        </ol>
        <div className="match-result-actions">
          <p>もう一度打つときは、CPUの強さを選び直せます。</p>
          <button type="button" className="primary-action" onClick={onHome}><span>開始画面へ</span><span aria-hidden="true">→</span></button>
        </div>
      </section>
    </ResultShell>
  );
}

export default function GameScreen(props: GameScreenProps) {
  const [showHome, setShowHome] = useState(props.view == null);
  const [learningMode, setLearningMode] = useState(true);

  useEffect(() => {
    if (props.view) setShowHome(false);
  }, [props.view]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [showHome, props.view?.phase]);

  const returnHome = () => {
    props.onHome();
    setShowHome(true);
  };

  const start = () => {
    setShowHome(false);
    props.onStart();
  };

  const resume = () => {
    setShowHome(false);
    props.onResume();
  };

  if (showHome || !props.view) {
    return (
      <HomeScreen
        levels={props.levels}
        hasResume={props.hasResume}
        busy={props.busy}
        notice={props.notice}
        learningMode={learningMode}
        onLearningMode={setLearningMode}
        onStart={start}
        onResume={resume}
        onLevels={props.onLevels}
      />
    );
  }

  if (props.view.phase === 'round-end') {
    return <RoundResultScreen view={props.view} busy={props.busy} notice={props.notice} onNext={props.onNext} onHome={returnHome} />;
  }
  if (props.view.phase === 'match-end') {
    return <MatchResultScreen view={props.view} busy={props.busy} notice={props.notice} onHome={returnHome} />;
  }
  return (
    <TableScreen
      view={props.view}
      levels={props.levels}
      busy={props.busy}
      notice={props.notice}
      learningMode={learningMode}
      onLearningMode={setLearningMode}
      onAction={props.onAction}
      onLevels={props.onLevels}
      onHome={returnHome}
    />
  );
}
