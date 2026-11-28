import { useEffect, useRef, useState } from 'react';
import { advanceAutomatic, visibleMove } from './automatic';
import { createRehearsalView } from './coach/rehearsal';
import { lastRehearsal, saveRehearsal } from './coach/rehearsal-log';
import { createMatch } from './engine/game';
import type { RecordedMatchEngine, RoundWallRecord } from './engine/game';
import type { Levels, MatchConfig, MatchEvent, MatchView, Seat } from './engine/types';
import { recordReview } from './estimate/position';
import type { ReviewItem } from './estimate/types';
import { actionKind, nextUndoIndex, remember, replayMatch } from './replay';
import { appendEvents, claimMatch, hasActiveMatch, openMatches, ownsMatch, readActiveMatch, SaveConflict, startMatch, truncateEvents } from './storage/matches';
import type { SavedEvent, SavedMatch } from './storage/matches';
import GameScreen from './ui/GameScreen';
import PracticeMatch from './PracticeMatch';

const INITIAL_LEVELS: Levels = ['beginner', 'beginner', 'beginner', 'beginner'];
const SAVE_ERROR = 'この対局を保存できません。このまま打てますが、変更は再読み込み後に引き継がれません。';
const CONFLICT = '別のタブで対局を開いたため、この卓の操作を停止しました。対局メニューで中断し、「続きから」を選ぶと再開できます。';
const CPU_PAUSE = 220;

interface Session {
  engine: RecordedMatchEngine;
  saved: SavedMatch | null;
  config: MatchConfig;
  initialWalls: RoundWallRecord[];
  events: SavedEvent[];
  wallCount: number;
  review: ReviewItem[];
  undoIndex: number | null;
}

function newConfig(levels: Levels): MatchConfig {
  const [seed, seat] = crypto.getRandomValues(new Uint32Array(2));
  return { seed, dealer: (seat % 4) as Seat, human: 0, levels: [...levels] };
}

function accepts(view: MatchView, event: MatchEvent): boolean {
  if (event.type === 'levels') return view.phase !== 'match-end';
  if (event.type === 'next') return view.phase === 'round-end';
  return view.phase === 'playing' && view.decision?.id === event.decisionId &&
    view.decision.actions.some(action => action.id === event.actionId);
}

export default function App() {
  const database = useRef<IDBDatabase | null>(null);
  const session = useRef<Session | null>(null);
  const locked = useRef(false);
  const leaving = useRef(false);
  const blocked = useRef(false);
  const pause = useRef(0);
  const returnToReview = useRef<MatchView | null>(null);
  const [view, setView] = useState<MatchView | null>(null);
  const [levels, setLevels] = useState<Levels>(INITIAL_LEVELS);
  const [hasResume, setHasResume] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [visible, setVisible] = useState(!document.hidden);
  const [paused, setPaused] = useState(false);
  const [rehearsal, setRehearsal] = useState<{ initial: MatchView; reference: ReviewItem } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let handle: IDBDatabase | null = null;
    const visibility = () => setVisible(!document.hidden);
    const activity = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mahjong-teaching-match-owner') : null;
    if (activity) activity.onmessage = ({ data }) => {
      const active = session.current;
      const saved = active?.saved;
      const db = database.current;
      if (!db || typeof data?.owner !== 'string') return;
      if (saved && data.owner !== saved.owner) void ownsMatch(db, saved).then(owns => {
        if (!cancelled && session.current === active && !owns) {
          blocked.current = true;
          setNotice(CONFLICT);
          setBusy(true);
        }
      }, () => {});
      void hasActiveMatch(db).then(exists => { if (!cancelled) setHasResume(exists); }, () => {});
    };
    document.addEventListener('visibilitychange', visibility);
    void (async () => {
      try {
        handle = await openMatches();
        if (cancelled) return handle.close();
        database.current = handle;
        const exists = await hasActiveMatch(handle);
        if (!cancelled) setHasResume(exists);
      } catch {
        if (!cancelled) setNotice(SAVE_ERROR);
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      database.current = null;
      handle?.close();
      activity?.close();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  function announce(saved: SavedMatch) {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('mahjong-teaching-match-owner');
    channel.postMessage({ id: saved.id, owner: saved.owner });
    channel.close();
  }

  function refresh(previous?: MatchView, known?: MatchView) {
    const engine = session.current?.engine;
    if (!engine) return;
    const next = known ?? engine.view();
    // Allow visible CPU moves to be followed without pacing invisible book-keeping steps.
    const changed = previous && visibleMove(previous, next);
    pause.current = changed ? CPU_PAUSE : 0;
    setView(next);
  }

  useEffect(() => {
    if (!view || view.phase !== 'playing' || view.decision || busy || !visible || paused) return;
    const scheduled = session.current;
    if (!scheduled) return;
    const timer = setTimeout(() => {
      if (session.current !== scheduled || blocked.current || locked.current || document.hidden) return;
      run(async () => {
        const advanced = advanceAutomatic(scheduled.engine, view, scheduled.wallCount);
        scheduled.wallCount = advanced.wallCount;
        if (await saveEvents(scheduled, advanced.events)) refresh(view, advanced.view);
      });
    }, pause.current);
    return () => clearTimeout(timer);
  }, [view, busy, visible, paused]);

  function run(operation: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    void operation().catch(() => {
      setNotice(session.current
        ? '対局を進められませんでした。対局メニューで中断し、「続きから」を選んでください。'
        : '対局を開始できませんでした。保存した対局があれば「続きから」を選べます。');
      blocked.current = true;
    }).finally(() => {
      locked.current = false;
      if (leaving.current) home();
      else setBusy(blocked.current);
    });
  }

  function start() {
    run(async () => {
      const config = newConfig(levels);
      const engine = createMatch(config);
      const initialWalls = engine.wallsSince(0);
      let saved: SavedMatch | null = null;
      blocked.current = false;
      try {
        if (database.current) saved = await startMatch(database.current, config, initialWalls);
      } catch {
        // Storage failure must not end the session.
      }
      session.current = { engine, saved, config, initialWalls, events: [], wallCount: initialWalls.length, review: [], undoIndex: null };
      if (saved) {
        setHasResume(true);
        announce(saved);
      }
      setNotice(saved ? null : SAVE_ERROR);
      refresh();
    });
  }

  function resume() {
    run(async () => {
      if (!database.current) return;
      blocked.current = false;
      try {
        const record = await readActiveMatch(database.current);
        if (!record) {
          setHasResume(false);
          return;
        }
        const restored = await replayMatch(record.match.config, record.match.initialWalls, record.events, record.match.undoFloor);
        const saved = await claimMatch(database.current, record.match);
        session.current = { ...restored, saved, config: saved.config, initialWalls: saved.initialWalls, events: record.events };
        setLevels(restored.levels);
        setNotice(null);
        announce(saved);
        refresh();
      } catch (error) {
        setNotice(error instanceof SaveConflict ?
          '別のタブで対局が進みました。もう一度「続きから」を選んでください。' :
          'この対局を復元できませんでした。保存データは残したまま、新しい対局を始められます。');
      }
    });
  }

  async function saveEvents(current: Session, events: SavedEvent[]) {
    if (!events.length) return !blocked.current;
    if (current.saved && database.current) {
      try {
        current.saved = await appendEvents(database.current, current.saved, events);
      } catch (error) {
        if (error instanceof SaveConflict) {
          blocked.current = true;
          setNotice(CONFLICT);
          return false;
        }
        current.saved = null;
        setNotice(SAVE_ERROR);
      }
    }
    if (!blocked.current) current.events.push(...events);
    return !blocked.current;
  }

  function save(current: Session, operation: SavedEvent['operation']) {
    const walls = current.engine.wallsSince(current.wallCount);
    current.wallCount += walls.length;
    return saveEvents(current, [{ operation, walls }]);
  }

  function dispatch(event: MatchEvent) {
    if (blocked.current || !session.current || !accepts(session.current.engine.view(), event)) return;
    run(async () => {
      const current = session.current;
      if (!current) return;
      const before = current.engine.view();
      const review = event.type === 'action' ? recordReview(before, event.actionId, event.assistance) : null;
      const undo = nextUndoIndex(current.undoIndex, current.events.length, event, actionKind(before, event));
      if (!current.engine.apply(event)) throw new Error('Rejected validated action');
      if (await save(current, event)) {
        current.undoIndex = undo;
        remember(current.review, review);
        if (event.type === 'levels') setLevels(event.levels);
        refresh(view ?? undefined);
      }
    });
  }

  function undo() {
    const current = session.current;
    if (!current || current.undoIndex === null || blocked.current) return;
    const checkpoint = current.undoIndex;
    run(async () => {
      const events = current.events.slice(0, checkpoint);
      const restored = await replayMatch(current.config, current.initialWalls, events, checkpoint);
      const discarded = current.events[checkpoint]?.operation;
      if (!discarded || actionKind(restored.engine.view(), discarded) !== 'discard') throw new Error('Invalid undo checkpoint');
      let saved = current.saved;
      if (saved && database.current) {
        try {
          saved = await truncateEvents(database.current, saved, checkpoint);
        } catch (error) {
          if (error instanceof SaveConflict) {
            blocked.current = true;
            setNotice(CONFLICT);
          } else setNotice('待ったを保存できませんでした。対局は取り消す前の状態のままです。');
          return;
        }
      }
      session.current = { ...current, ...restored, saved, events };
      setNotice(saved ? null : SAVE_ERROR);
      refresh();
    });
  }

  function home() {
    if (locked.current) {
      leaving.current = true;
      return;
    }
    leaving.current = false;
    session.current = null;
    blocked.current = false;
    setBusy(false);
    setNotice(null);
    setView(null);
    setPaused(false);
  }

  function retry(item: ReviewItem) {
    if (!view || view.phase === 'playing' || locked.current) return;
    const initial = createRehearsalView(item);
    if (initial) setRehearsal({ initial, reference: item });
  }

  const matchId = session.current?.saved?.id;
  if (rehearsal) return <PracticeMatch rehearsal={{ ...rehearsal, onExit: () => {
    returnToReview.current = view;
    setRehearsal(null);
  },
    onAttempt: matchId ? attempt => saveRehearsal(matchId, rehearsal.reference, attempt) : undefined }} />;

  return <GameScreen
    view={view}
    levels={levels}
    hasResume={hasResume}
    busy={busy}
    notice={notice}
    review={session.current?.review}
    assistanceScope={matchId}
    canUndo={session.current?.undoIndex != null && !blocked.current}
    onUndo={undo}
    onStart={start}
    onResume={resume}
    onAction={(decisionId, actionId, assistance) => dispatch({ type: 'action', decisionId, actionId, assistance })}
    onNext={() => dispatch({ type: 'next' })}
    onHome={home}
    onPause={setPaused}
    onReviewRetry={retry}
    focusReview={!!view && returnToReview.current === view}
    findLastRehearsal={matchId ? item => lastRehearsal(matchId, item) : undefined}
    onLevels={next => session.current ? dispatch({ type: 'levels', levels: next }) : setLevels(next)}
  />;
}
