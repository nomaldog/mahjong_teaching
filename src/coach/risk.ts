import type { PlayerView, Tile } from '../engine/types';
import type { CoachObservation, RiskEvidence } from './types';

const numberedSuits = ['m', 'p', 's'] as const;
type NumberedSuit = (typeof numberedSuits)[number];
const suits = [...numberedSuits, 'z'] as const;
const winds = ['東', '南', '西', '北'] as const;
const honors = [...winds, '白', '發', '中'] as const;
const digits = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
const suitNames: Record<NumberedSuit, string> = { m: '萬', p: '筒', s: '索' };

function isNumberedSuit(suit: string): suit is NumberedSuit {
  return suit === 'm' || suit === 'p' || suit === 's';
}

/** Aka fives and normal fives share the same four physical copies. */
export function normalizeTile(code: string): string {
  return code.length === 2 && isNumberedSuit(code[0]) && code[1] === '0' ? `${code[0]}5` : code;
}

function tileName(code: string): string {
  const rank = Number(code[1]);
  if (code[0] === 'z') return honors[rank - 1] ?? code;
  return isNumberedSuit(code[0]) && digits[rank - 1] ? `${digits[rank - 1]}${suitNames[code[0]]}` : code;
}

/** Count from the observer's hand, the public rivers/melds and currently revealed indicators. */
export function countVisible(view: CoachObservation): Record<string, number> {
  const counts = Object.fromEntries(suits.flatMap(suit =>
    Array.from({ length: suit === 'z' ? 7 : 9 }, (_, i) => [`${suit}${i + 1}`, 0]))) as Record<string, number>;
  const add = (code: string) => {
    const canonical = normalizeTile(code);
    if (Object.hasOwn(counts, canonical)) counts[canonical]++;
  };

  for (const tile of view.hand) add(tile.code);
  for (const tile of view.dora) add(tile.code);
  for (const player of view.players) {
    // An offered discard is already in the river. A tile offered during
    // chankan is already in the observed kan meld. Neither is extra.
    for (const tile of player.river) if (!tile.called) add(tile.code);
    for (const meld of player.melds) {
      const faceUp = meld.filter(tile => !tile.concealed);
      for (const tile of faceUp) add(tile.code);
      // Even the face-down slots of an ankan are known to have the same
      // kind as its visible faces. Never inspect the hidden slots' codes.
      const kanCode = faceUp[0] && normalizeTile(faceUp[0].code);
      if (meld.length === 4 && kanCode && faceUp.every(tile => normalizeTile(tile.code) === kanCode)) {
        for (let i = faceUp.length; i < meld.length; i++) add(kanCode);
      }
    }
  }
  return counts;
}

type RiverHit = { tile: Tile; position: number };

function riverHits(player: PlayerView, code: string): RiverHit[] {
  return player.river.flatMap((tile, index) =>
    normalizeTile(tile.code) === code ? [{ tile, position: index + 1 }] : []);
}

/** Each possible ryanmen completion pairs this discard with a tile three ranks away. */
function ryanmenRoutes(code: string): { alternate: string; required: string[] }[] {
  const suit = code[0];
  const rank = Number(code[1]);
  if (!isNumberedSuit(suit) || !Number.isInteger(rank) || rank < 1 || rank > 9) return [];
  return [-1, 1].flatMap(step => {
    const other = rank + step * 3;
    if (other < 1 || other > 9) return [];
    return [{ alternate: `${suit}${other}`, required: [`${suit}${rank + step}`, `${suit}${rank + step * 2}`] }];
  });
}

export function assessRisk(
  view: CoachObservation,
  code: string,
  visibility: Record<string, number>,
): RiskEvidence[] {
  const normalized = normalizeTile(code);
  const routes = ryanmenRoutes(normalized);
  return view.players.filter(player => player.seat !== view.human).map(player => {
    const { seat, wind, riichi } = player;
    const who = `${winds[wind]}家`;
    const hits = riverHits(player, normalized);
    if (hits.length) return {
      seat, wind, riichi, kind: 'genbutsu',
      text: `${who}の河の${hits.map(hit => `${hit.position}枚目`).join('・')}に${tileName(normalized)}がある現物です。${who}にはこの牌でロンされません。`,
      riverIds: hits.map(hit => hit.tile.id),
    };

    const riverIds = new Set<string>();
    const reasons: string[] = [];
    let hasSuji = false;
    for (const route of routes) {
      const pair = [normalized, route.alternate].sort().map(tileName).join('・');
      const suji = riverHits(player, route.alternate);
      if (suji.length) {
        hasSuji = true;
        for (const hit of suji) riverIds.add(hit.tile.id);
        reasons.push(`${who}の河の${suji[0].position}枚目に${tileName(route.alternate)}があるため、${pair}の両面待ちではロンできません`);
        continue;
      }
      const wall = route.required.filter(required => visibility[required] === 4);
      if (wall.length) {
        const shown = view.players.flatMap(other => other.river).filter(tile => !tile.called && wall.includes(normalizeTile(tile.code)));
        for (const tile of shown) riverIds.add(tile.id);
        reasons.push(`${wall.map(tileName).join('・')}が各4枚見えているため、${pair}の両面待ちは作れません`);
      }
    }
    if (!reasons.length) return {
      seat, wind, riichi, kind: 'unknown', riverIds: [],
      text: normalized[0] === 'z'
        ? `${who}の河に同じ牌がありません。字牌にはスジが使えず、ロンされるかは不明です。`
        : `${who}の河に同じ牌がなく、スジ・壁で除ける両面待ちも確認できません。ロンされるかは不明です。`,
    };

    const remaining = reasons.length < routes.length
      ? '別の両面や両面以外の待ちは否定できません。'
      : '両面以外の待ちは否定できません。';
    return {
      seat, wind, riichi, kind: hasSuji ? 'suji' : 'wall',
      text: `${reasons.join('。')}。${remaining}`,
      riverIds: [...riverIds],
    };
  });
}
