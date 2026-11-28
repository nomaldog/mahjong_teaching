import type { CSSProperties } from 'react';
import type { Tile } from '../engine/types';
import glyphs from './tile-glyphs.svg?url';
import './tile-art.css';

const NUMBER_KANJI = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_NAMES = ['東', '南', '西', '北', '白', '發', '中'];
const SUIT_NAMES: Record<string, string> = { m: '萬', p: '筒', s: '索' };

export function normalizeTileCode(code: string): { suit: string; rank: number; red: boolean } {
  const suit = code.charAt(0).toLowerCase();
  const rawRank = Number(code.charAt(1));
  return { suit, rank: rawRank === 0 ? 5 : rawRank, red: rawRank === 0 };
}

export function tileName(code: string): string {
  const { suit, rank, red } = normalizeTileCode(code);
  if (suit === 'z') return HONOR_NAMES[rank - 1] ?? code;
  const number = NUMBER_KANJI[rank - 1] ?? String(rank);
  return `${red ? '赤' : ''}${number}${SUIT_NAMES[suit] ?? ''}`;
}

interface TileFaceProps {
  tile?: Pick<Tile, 'code' | 'concealed' | 'sideways'>;
  code?: string;
  concealed?: boolean;
  sideways?: boolean;
  className?: string;
  label?: string;
  decorative?: boolean;
  style?: CSSProperties;
}

function glyphId(code: string) {
  return /^(?:[mps][0-9]|z[1-7])/i.exec(code)?.[0].toLowerCase() ?? 'z5';
}

export default function TileFace({ tile, code, concealed, sideways, className = '', label, decorative = false, style }: TileFaceProps) {
  const finalCode = tile?.code ?? code ?? 'z5';
  const isConcealed = concealed ?? tile?.concealed ?? false;
  const isSideways = sideways ?? tile?.sideways ?? false;
  const name = label ?? (isConcealed ? '伏せ牌' : tileName(finalCode));
  return (
    <span
      className={`mj-tile${isConcealed ? ' mj-tile--back' : ''}${isSideways ? ' mj-tile--sideways' : ''}${className ? ` ${className}` : ''}`}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      title={decorative ? undefined : name}
      style={style}
      data-code={finalCode}
    >
      {isConcealed ? (
        <svg viewBox="0 0 40 52" aria-hidden="true" focusable="false">
          <path d="M20 7 33 26 20 45 7 26Z" fill="none" stroke="#a1d9e2" strokeWidth="1.5" opacity=".32" />
          <path d="M20 16 27 26 20 36 13 26Z" fill="#b5ecf4" opacity=".24" />
        </svg>
      ) : (
        <svg viewBox="0 0 300 400" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <use href={`${glyphs}#${glyphId(finalCode)}`} width="300" height="400" />
        </svg>
      )}
    </span>
  );
}
