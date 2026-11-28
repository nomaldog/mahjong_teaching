import type { CoachAnalysis, CoachDiscard, CoachObservation } from './types';
import type { LiveCue, LiveRow, LiveTileBadge, LiveTileMetricsById } from './live-types';

const WINDS = ['東', '南', '西', '北'];
const speed = (a: CoachDiscard, b: CoachDiscard) =>
  a.shape.shanten - b.shape.shanten || b.shape.total - a.shape.total;

/** Assemble teaching cues without ever dispatching or changing the selected action. */
export function liveCue(observation: CoachObservation, analysis: CoachAnalysis, options: {
  selectedId?: string;
  previewId?: string;
  riichiMode?: boolean;
} = {}): LiveCue | null {
  const { previewId, selectedId, riichiMode } = options;
  const available = analysis.discards.filter(candidate =>
    candidate.action.kind === (riichiMode ? 'riichi' : 'discard'));
  // Rows summarize distinct choices, but the hand needs data for every physical
  // tile, including identical copies and a separate drawn copy of the same type.
  const tiles: LiveTileMetricsById = Object.fromEntries(available.flatMap(({ action, shape }) =>
    action.tileId ? [[action.tileId, { shanten: shape.shanten, total: shape.total }]] : []));
  const selectedCall = analysis.calls.find(candidate => candidate.action.id === selectedId);
  if (observation.decision?.offered || selectedCall) {
    const pass = analysis.calls.find(candidate => candidate.action.kind === 'pass');
    const calls = analysis.calls.filter(candidate => candidate.action.kind !== 'pass');
    const called = selectedCall?.action.kind !== 'pass' && selectedCall ? selectedCall
      : [...calls].sort((a, b) => (a.shape?.shanten ?? 99) - (b.shape?.shanten ?? 99) ||
        (b.shape?.total ?? 0) - (a.shape?.total ?? 0))[0];
    const rows: LiveRow[] = [];
    if (pass) rows.push({
      kind: 'pass', title: '見送り', label: '鳴かずに進む',
      shanten: pass.shape?.shanten ?? null, total: pass.shape?.total ?? null,
    });
    if (called) rows.push({
      kind: 'call', title: '鳴き', label: called.action.label, code: called.afterDiscard,
      shanten: called.shape?.shanten ?? null, total: called.shape?.total ?? null,
    });
    if (!rows.length) return null;
    const missingRon = observation.decision?.actions.some(action => action.kind === 'ron');
    const message = missingRon
      ? 'ロンできます。見送るとフリテンです。'
      : called?.action.kind === 'kan'
        ? '嶺上牌と新しいドラは未確定です。'
        : called
          ? called.yaku.length ? `${called.action.label}後の役候補：${called.yaku.slice(0, 2).join('・')}。`
            : `${called.action.label}後の役は未確定です。`
          : '見送りなら手牌はそのままです。';
    const waitChoice = [selectedCall, called, pass].find(candidate => candidate?.shape);
    return {
      context: 'call', message, rows, waits: waitChoice?.shape?.waits ?? [],
      waitSource: waitChoice?.shape ? {
        label: waitChoice.action.kind === 'pass' ? '見送り' : `${waitChoice.action.label}後`, shanten: waitChoice.shape.shanten,
      } : undefined,
      mark: null, badges: {}, tiles,
    };
  }

  if (!available.length) return null;
  const order = [...available].sort(speed);
  const attention = available.find(candidate => candidate.action.id === (previewId ?? selectedId));
  const focus = attention ?? order[0];
  const threats = focus.risks.filter(risk => risk.riichi);
  const present = (candidate: CoachDiscard) =>
    candidate.risks.filter(risk => risk.riichi && risk.kind === 'genbutsu');
  const safety = threats.length ? [...order].sort((a, b) => present(b).length - present(a).length || speed(a, b))
    .find(candidate => present(candidate).length > 0) : undefined;
  const faster = order[0];
  const rows: LiveRow[] = [];
  const row = (candidate: CoachDiscard, kind: LiveRow['kind'], title: string): LiveRow => ({
    kind, title, code: candidate.code, label: candidate.action.label,
    shanten: candidate.shape.shanten, total: candidate.shape.total,
  });
  rows.push(row(focus, 'focus', attention ? '注目中' : '手の速さ'));
  // 別の実物牌でも、同じ種類の打牌はリアルタイムの対案として重複させない。
  if (faster.code !== focus.code) rows.push(row(faster, 'efficiency', '速さの対案'));
  if (safety && safety.code !== focus.code && safety.code !== faster.code) {
    rows.push(row(safety, 'safety', '現物の対案'));
  }
  if (rows.length === 1) {
    const alternative = order.find(candidate => candidate.code !== focus.code);
    if (alternative) rows.push(row(alternative, 'alternative', riichiMode ? '立直の対案' : '別の打牌'));
  }
  const badges: Record<string, LiveTileBadge> = {};
  if (faster.action.tileId) badges[faster.action.tileId] = 'efficiency';
  if (safety?.action.tileId) {
    badges[safety.action.tileId] = badges[safety.action.tileId] ? 'combined' : 'safety';
  }

  const evidence = present(attention ? focus : safety ?? focus)[0];
  let message: string;
  if (riichiMode) {
    if (focus.comparison?.furiten) message = 'フリテンです。立直してもロンできません。';
    else if (focus.comparison && !focus.comparison.dama.some(wait => wait.points != null)) {
      message = 'ダマでロン不可。立直の供託は1,000点。';
    } else message = '立直で役と供託1,000点が加わります。';
  } else if (attention && evidence) {
    message = `${WINDS[evidence.wind]}家の現物。他家の安全は別です。`;
  } else if (attention && threats.length) {
    message = '立直者への安全は確認できません。';
  } else if (evidence) {
    message = `${WINDS[evidence.wind]}家の現物と手の速さを比べます。`;
  } else if (rows.length === 1) {
    message = 'この手番で切れる牌はこの種類だけです。';
  } else {
    message = focus.shape.shanten === 0 ? 'テンパイを保つ候補は待ちを比べます。'
      : '上限枚数は、次に手が進む牌の数です。';
  }
  return {
    context: riichiMode ? 'riichi' : 'discard', message, rows, waits: focus.shape.waits,
    waitSource: { label: focus.action.label, shanten: focus.shape.shanten },
    mark: evidence ? { seat: evidence.seat, riverIds: evidence.riverIds } : null, badges, tiles,
  };
}
