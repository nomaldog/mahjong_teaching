import type { CoachAnalysis, CoachDiscard, CoachObservation } from './types';
import type { LiveCue, LiveRow, LiveTileBadge } from './live-types';

const WINDS = ['東', '南', '西', '北'];
const speed = (a: CoachDiscard, b: CoachDiscard) =>
  a.shape.shanten - b.shape.shanten || b.shape.total - a.shape.total;
const sameDiscard = (a: CoachDiscard, b: CoachDiscard) => a.code === b.code && a.drawn === b.drawn;

function shapeText(shanten: number) {
  return shanten === 0 ? 'テンパイ' : shanten < 0 ? '和了形' : `${shanten}向聴`;
}

/** Assemble teaching cues without ever dispatching or changing the selected action. */
export function liveCue(observation: CoachObservation, analysis: CoachAnalysis, options: {
  selectedId?: string;
  previewId?: string;
  riichiMode?: boolean;
} = {}): LiveCue | null {
  const { previewId, selectedId, riichiMode } = options;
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
      ? 'ロンできます。見送る場合はフリテンになります。'
      : called?.action.kind === 'kan'
        ? 'カンのあとの嶺上牌と新しいドラは未確定です。'
        : called
          ? called.yaku.length ? `${called.action.label}後の役候補：${called.yaku.slice(0, 2).join('・')}。`
            : `${called.action.label}後の役は未確定。手の速さと和了に必要な役を分けて考えます。`
          : '見送ると手牌を変えずに進みます。';
    return {
      context: 'call', message, rows, waits: (selectedCall?.shape ?? called?.shape ?? pass?.shape)?.waits ?? [],
      mark: null, badges: {},
    };
  }

  const available = analysis.discards.filter(candidate =>
    candidate.action.kind === (riichiMode ? 'riichi' : 'discard'));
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
  if (!sameDiscard(faster, focus)) rows.push(row(faster, 'efficiency', '速さの対案'));
  if (safety && !sameDiscard(safety, focus) && !sameDiscard(safety, faster)) {
    rows.push(row(safety, 'safety', '現物の対案'));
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
      message = 'この待ちではダマでロンできません。立直は供託1,000点です。';
    } else message = '同じ待ちでも、立直すると役と供託1,000点が加わります。';
  } else if (attention && evidence) {
    message = `${WINDS[evidence.wind]}家への現物で${shapeText(focus.shape.shanten)}。他家の安全は別です。`;
  } else if (attention && threats.length) {
    message = `${shapeText(focus.shape.shanten)}。立直者への安全は確認できません。`;
  } else if (evidence) {
    message = `${WINDS[evidence.wind]}家の現物と、待ち・受け入れの広さを比べます。`;
  } else {
    message = focus.shape.shanten === 0 ? 'テンパイを保つ候補。待ちの種類と上限を見比べます。'
      : '先に向聴数、同じなら次に手が進む牌の枚数を比べます。';
  }
  return {
    context: riichiMode ? 'riichi' : 'discard', message, rows, waits: focus.shape.waits,
    mark: evidence ? { seat: evidence.seat, riverIds: evidence.riverIds } : null, badges,
  };
}
