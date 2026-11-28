import type { RonOption } from './types';
import type { CoachDiscard, CoachObservation } from './types';
import { countVisible, normalizeTile } from './risk';

export interface ScorePath {
  title: string;
  detail: string;
  targetCode?: string;
  points?: number;
}

const HONORS = ['東', '南', '西', '北', '白', '發', '中'] as const;
const DIGITS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
const SUITS: Record<string, string> = { m: '萬', p: '筒', s: '索' };

function tileName(code: string): string {
  const rank = Number(code[1]);
  if (code[0] === 'z') return HONORS[rank - 1] ?? code;
  if (code[1] === '0' && SUITS[code[0]]) return `赤五${SUITS[code[0]]}`;
  return SUITS[code[0]] && DIGITS[rank - 1] ? `${DIGITS[rank - 1]}${SUITS[code[0]]}` : code;
}

function pointText(points: number): string {
  return String(points).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function legalByCode(options: RonOption[] | undefined, live: Set<string>): Map<string, RonOption> {
  const result = new Map<string, RonOption>();
  for (const option of options ?? []) {
    if (typeof option.points !== 'number' || option.points <= 0 || !live.has(normalizeTile(option.code))) continue;
    const current = result.get(option.code);
    if (!current || (current.points ?? 0) < option.points) result.set(option.code, option);
  }
  return result;
}

interface PointPath {
  code: string;
  count: number;
  points: number;
  damaPoints: number;
  kind: 'dama' | 'riichi';
}

function tenpaiPath(view: CoachObservation, candidate: CoachDiscard): ScorePath | null {
  if (candidate.shape.shanten !== 0 || candidate.furiten || candidate.comparison?.furiten) return null;
  const remaining = new Map(candidate.shape.waits
    .filter(wait => wait.remaining > 0)
    .map(wait => [normalizeTile(wait.code), wait.remaining]));
  const live = new Set(remaining.keys());
  if (!live.size) return null;

  const comparison = candidate.comparison;
  const ownRiichi = Boolean(view.players.find(player => player.seat === view.human)?.riichi);
  const dama = legalByCode(comparison?.dama ?? (!ownRiichi ? candidate.ron : undefined), live);
  const riichi = legalByCode(comparison?.riichi ?? (ownRiichi ? candidate.ron : undefined), live);
  const exactCodes = new Set([...dama.keys(), ...riichi.keys()]);
  const paths: PointPath[] = [];
  for (const code of exactCodes) {
    const damaOption = dama.get(code);
    const riichiOption = riichi.get(code);
    const damaPoints = damaOption?.points ?? 0;
    const riichiPoints = riichiOption?.points ?? 0;
    const count = remaining.get(normalizeTile(code));
    if (!count) continue;
    if (riichiPoints > damaPoints) {
      paths.push({ code, count, points: riichiPoints, damaPoints, kind: 'riichi' });
      continue;
    }
    if (damaPoints > 0) paths.push({ code, count, points: damaPoints, damaPoints, kind: 'dama' });
    else if (riichiPoints > 0) paths.push({ code, count, points: riichiPoints, damaPoints, kind: 'riichi' });
  }
  paths.sort((a, b) => b.points - a.points || b.count - a.count || a.code.localeCompare(b.code));
  const path = paths[0];
  if (!path) return null;

  const family = normalizeTile(path.code);
  const wait = path.code === family
    ? `${tileName(path.code)}は残り${path.count}枚です。`
    : `${tileName(family)}の有効牌は合計残り${path.count}枚で、そのうち${tileName(path.code)}なら`;
  if (path.kind === 'riichi' && ownRiichi) return {
    title: '立直中にロンできる待ち',
    detail: `${wait}${path.code === family ? '' : '、'}立直中の現在見えている条件で${pointText(path.points)}点です。一発・裏ドラは含みません。`,
    targetCode: path.code,
    points: path.points,
  };
  if (path.kind === 'riichi' && path.damaPoints === 0) return {
    title: '立直ならロンできる待ち',
    detail: `${wait}${path.code === family ? '' : '、'}ダマでは役がありませんが、立直なら${pointText(path.points)}点です。一発・裏ドラは含みません。`,
    targetCode: path.code,
    points: path.points,
  };
  if (path.kind === 'riichi') return {
    title: '立直で点数が上がる待ち',
    detail: `${wait}${path.code === family ? '' : '、'}現在見えている条件ではダマ${pointText(path.damaPoints)}点、立直${pointText(path.points)}点です。一発・裏ドラは含みません。`,
    targetCode: path.code,
    points: path.points,
  };
  return {
    title: 'ダマテンでロンできる待ち',
    detail: `${wait}${path.code === family ? '' : '、'}現在見えている条件で${pointText(path.points)}点です。`,
    targetCode: path.code,
    points: path.points,
  };
}

interface YakuhaiPair {
  code: string;
  count: number;
  remaining: number;
  roles: string[];
}

function yakuhaiRoles(view: CoachObservation, code: string): string[] {
  if (/^z[5-7]$/.test(code)) return [`三元牌の${tileName(code)}`];
  const rank = Number(code[1]) - 1;
  if (code[0] !== 'z' || rank < 0 || rank > 3) return [];
  const roles: string[] = [];
  if (rank === view.roundWind) roles.push(`場風の${tileName(code)}`);
  const ownWind = view.players.find(player => player.seat === view.human)?.wind;
  if (rank === ownWind) roles.push(`自風の${tileName(code)}`);
  return roles;
}

function yakuhaiPath(view: CoachObservation, candidate: CoachDiscard): ScorePath | null {
  if (candidate.shape.shanten <= 0 || candidate.shape.shanten > 2) return null;
  const tileId = candidate.action.tileId;
  if (!tileId || !view.hand.some(tile => tile.id === tileId)) return null;
  const counts = new Map<string, number>();
  for (const tile of view.hand) {
    if (tile.id === tileId) continue;
    const code = normalizeTile(tile.code);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const visible = countVisible(view);
  const pairs: YakuhaiPair[] = [...counts].flatMap(([code, count]) => {
    const roles = yakuhaiRoles(view, code);
    const remaining = Math.max(0, 4 - (visible[code] ?? 0));
    return count === 2 && roles.length && remaining > 0 ? [{ code, count, remaining, roles }] : [];
  }).sort((a, b) => b.roles.length - a.roles.length || b.remaining - a.remaining || a.code.localeCompare(b.code));
  const pair = pairs[0];
  if (!pair) return null;
  const role = pair.roles.join('・');
  const value = pair.roles.length === 2 ? '2翻' : '1翻';
  return {
    title: '役牌を刻子にする道',
    detail: `${role}を2枚残しています。見えていない残り${pair.remaining}枚からもう1枚を引けば、${value}の役牌刻子になります。まだ和了ではなく、ドラの加点は別に数えます。`,
    targetCode: pair.code,
  };
}

/** A narrow, evidence-backed scoring path for a single analyzed discard. */
export function scorePath(view: CoachObservation, candidate: CoachDiscard): ScorePath | null {
  return tenpaiPath(view, candidate) ?? yakuhaiPath(view, candidate);
}
