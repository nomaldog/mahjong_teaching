import { useEffect, useRef, useState } from 'react';
import { createMatch } from './engine/game';
import type { RecordedMatchEngine, RoundWallRecord } from './engine/game';
import type { Levels, MatchConfig, MatchEvent, MatchView, Seat } from './engine/types';
import { recordReview } from './estimate/position';
import type { ReviewItem } from './estimate/types';
import { appendEvent, claimMatch, hasActiveMatch, openMatches, ownsMatch, readActiveMatch, SaveConflict, startMatch, UnreadableMatch } from './storage/matches';
import type { SavedEvent, SavedMatch } from './storage/matches';
import GameScreen from './ui/GameScreen';

const INITIAL_LEVELS: Levels = ['beginner', 'beginner', 'beginner', 'beginner'];
const SAVE_ERROR = 'この対局を保存できません。このまま打てますが、変更は再読み込み後に引き継がれません。';
const CONFLICT = '別のタブで対局を開いたため、この卓の操作を停止しました。対局メニューで中断し、「続きから」を選ぶと再開できます。';
const CPU_PAUSE = 220;

interface Session {
  engine: RecordedMatchEngine;
  saved: SavedMatch | null;
  wallCount: number;
  review: ReviewItem[];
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

function verifyWalls(actual: RoundWallRecord[], expected: RoundWallRecord[]) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new UnreadableMatch('Wall replay mismatch');
}

function remember(items: ReviewItem[], item: ReviewItem | null) {
  if (item) {
    items.unshift(item);
    if (items.length > 32) items.pop();
  }
}

async function restore(saved: SavedMatch, events: SavedEvent[]): Promise<{
  engine: RecordedMatchEngine; levels: Levels; wallCount: number; review: ReviewItem[];
}> {
  const engine = createMatch(saved.config);
  const review: ReviewItem[] = [];
  let levels = saved.config.levels;
  verifyWalls(engine.wallsSince(0), saved.initialWalls);
  let wallCount = saved.initialWalls.length;
  for (let i = 0; i < events.length; i++) {
    const { operation, walls } = events[i];
    if (operation.type === 'action') remember(review, recordReview(engine.view(), operation.actionId));
    const ok = operation.type === 'engine-step' ? engine.step(operation.step) : engine.apply(operation);
    if (!ok) throw new UnreadableMatch('Invalid replay action');
    if (operation.type === 'levels') levels = operation.levels;
    verifyWalls(engine.wallsSince(wallCount), walls);
    wallCount += walls.length;
    if (i % 64 === 63) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return { engine, levels, wallCount, review };
}

export default function App() {
  const database = useRef<IDBDatabase | null>(null);
  const session = useRef<Session | null>(null);
  const locked = useRef(false);
  const leaving = useRef(false);
  const blocked = useRef(false);
  const pause = useRef(0);
  const [view, setView] = useState<MatchView | null>(null);
  const [levels, setLevels] = useState<Levels>(INITIAL_LEVELS);
  const [hasResume, setHasResume] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [visible, setVisible] = useState(!document.hidden);
  const [paused, setPaused] = useState(false);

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

  function refresh(previous?: MatchView) {
    const engine = session.current?.engine;
    if (!engine) return;
    const next = engine.view();
    // Allow visible CPU moves to be followed without pacing invisible book-keeping steps.
    const changed = previous && (
      previous.players.some((player, index) => player.river.length !== next.players[index]?.river.length ||
        player.melds.length !== next.players[index]?.melds.length) ||
      previous.dora.length !== next.dora.length
    );
    pause.current = changed ? CPU_PAUSE : 0;
    setView(next);
  }

  useEffect(() => {
    if (!view || view.phase !== 'playing' || view.decision || busy || !visible || paused) return;
    const timer = setTimeout(() => {
      if (blocked.current || locked.current || document.hidden) return;
      run(async () => {
        const current = session.current;
        if (!current) return;
        if (!current.engine.step()) throw new Error('No CPU action or transition');
        const step = current.engine.lastStep();
        if (!step) throw new Error('Unrecorded CPU action or transition');
        if (await save(current, { type: 'engine-step', step })) refresh(view);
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
      session.current = { engine, saved, wallCount: initialWalls.length, review: [] };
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
        const restored = await restore(record.match, record.events);
        const saved = await claimMatch(database.current, record.match);
        session.current = { engine: restored.engine, saved, wallCount: restored.wallCount, review: restored.review };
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

  async function save(current: Session, operation: SavedEvent['operation']) {
    const walls = current.engine.wallsSince(current.wallCount);
    current.wallCount += walls.length;
    if (current.saved && database.current) {
      try {
        current.saved = await appendEvent(database.current, current.saved, { operation, walls });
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
    return !blocked.current;
  }

  function dispatch(event: MatchEvent) {
    if (blocked.current || !session.current || !accepts(session.current.engine.view(), event)) return;
    run(async () => {
      const current = session.current;
      if (!current) return;
      const review = event.type === 'action' ? recordReview(current.engine.view(), event.actionId) : null;
      if (!current.engine.apply(event)) throw new Error('Rejected validated action');
      if (await save(current, event)) {
        remember(current.review, review);
        if (event.type === 'levels') setLevels(event.levels);
        refresh(view ?? undefined);
      }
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

  return <GameScreen
    view={view}
    levels={levels}
    hasResume={hasResume}
    busy={busy}
    notice={notice}
    review={session.current?.review}
    onStart={start}
    onResume={resume}
    onAction={(decisionId, actionId) => dispatch({ type: 'action', decisionId, actionId })}
    onNext={() => dispatch({ type: 'next' })}
    onHome={home}
    onPause={setPaused}
    onLevels={next => session.current ? dispatch({ type: 'levels', levels: next }) : setLevels(next)}
  />;
}
