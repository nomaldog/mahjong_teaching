import type { CSSProperties } from 'react';
import type { Tile } from '../engine/types';

const NUMBER_KANJI = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_KANJI = ['東', '南', '西', '北', '白', '發', '中'];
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

const PIN_POSITIONS: Record<number, Array<[number, number, 'red' | 'blue' | 'green']>> = {
  1: [[20, 26, 'blue']],
  2: [[20, 14, 'blue'], [20, 38, 'red']],
  3: [[10, 12, 'blue'], [20, 26, 'red'], [30, 40, 'blue']],
  4: [[11, 14, 'blue'], [29, 14, 'green'], [11, 38, 'green'], [29, 38, 'blue']],
  5: [[10, 13, 'blue'], [30, 13, 'blue'], [20, 26, 'red'], [10, 39, 'blue'], [30, 39, 'blue']],
  6: [[10, 11, 'green'], [30, 11, 'green'], [10, 26, 'red'], [30, 26, 'red'], [10, 41, 'red'], [30, 41, 'red']],
  7: [[20, 9, 'red'], [10, 20, 'blue'], [30, 20, 'blue'], [10, 32, 'blue'], [30, 32, 'blue'], [10, 44, 'blue'], [30, 44, 'blue']],
  8: [[10, 8, 'blue'], [30, 8, 'blue'], [10, 20, 'blue'], [30, 20, 'blue'], [10, 32, 'blue'], [30, 32, 'blue'], [10, 44, 'blue'], [30, 44, 'blue']],
  9: [[10, 9, 'blue'], [20, 9, 'red'], [30, 9, 'blue'], [10, 26, 'blue'], [20, 26, 'red'], [30, 26, 'blue'], [10, 43, 'blue'], [20, 43, 'red'], [30, 43, 'blue']],
};

const SOU_POSITIONS: Record<number, Array<[number, number, number, 'green' | 'red']>> = {
  2: [[14, 26, -18, 'green'], [27, 26, 18, 'green']],
  3: [[20, 12, 0, 'red'], [12, 34, -12, 'green'], [28, 34, 12, 'green']],
  4: [[12, 14, -8, 'green'], [28, 14, 8, 'green'], [12, 38, 8, 'green'], [28, 38, -8, 'green']],
  5: [[12, 12, 0, 'green'], [28, 12, 0, 'green'], [20, 26, 0, 'red'], [12, 40, 0, 'green'], [28, 40, 0, 'green']],
  6: [[11, 11, 0, 'green'], [29, 11, 0, 'green'], [11, 26, 0, 'green'], [29, 26, 0, 'green'], [11, 41, 0, 'green'], [29, 41, 0, 'green']],
  7: [[20, 8, 0, 'red'], [11, 20, -5, 'green'], [29, 20, 5, 'green'], [11, 33, 5, 'green'], [29, 33, -5, 'green'], [11, 45, 0, 'green'], [29, 45, 0, 'green']],
  8: [[11, 9, -18, 'green'], [29, 9, 18, 'green'], [11, 22, 18, 'green'], [29, 22, -18, 'green'], [11, 35, -18, 'green'], [29, 35, 18, 'green'], [11, 47, 18, 'green'], [29, 47, -18, 'green']],
  9: [[11, 8, 0, 'green'], [20, 8, 0, 'red'], [29, 8, 0, 'green'], [11, 26, 0, 'green'], [20, 26, 0, 'red'], [29, 26, 0, 'green'], [11, 44, 0, 'green'], [20, 44, 0, 'red'], [29, 44, 0, 'green']],
};

function PinFace({ rank, red }: { rank: number; red: boolean }) {
  const dots = PIN_POSITIONS[rank] ?? PIN_POSITIONS[5];
  if (rank === 1) {
    return (
      <g>
        <circle cx="20" cy="26" r="15.2" fill={red ? '#b43b3b' : '#234b61'} />
        <circle cx="20" cy="26" r="12.3" fill="none" stroke="#f7e9c8" strokeWidth="1.2" />
        {Array.from({ length: 8 }, (_, index) => (
          <ellipse
            key={index}
            cx="20"
            cy="17"
            rx="1.8"
            ry="3.3"
            fill={index % 2 ? '#d14b43' : '#188063'}
            transform={`rotate(${index * 45} 20 26)`}
          />
        ))}
        <circle cx="20" cy="26" r="3.3" fill="#f7e9c8" />
        <circle cx="20" cy="26" r="1.6" fill="#bd3b3c" />
      </g>
    );
  }
  return (
    <g>
      {dots.map(([x, y, color], index) => {
        const fill = red && rank === 5 ? '#bd3b3c' : color === 'red' ? '#bd3b3c' : color === 'green' ? '#16815f' : '#234b61';
        return (
          <g key={`${x}-${y}-${index}`}>
            <circle cx={x} cy={y} r="5.15" fill={fill} />
            <circle cx={x} cy={y} r="3.45" fill="none" stroke="#fff1cf" strokeWidth="0.8" />
            <circle cx={x} cy={y} r="1.15" fill="#fff1cf" />
          </g>
        );
      })}
    </g>
  );
}

function SouStick({ x, y, angle, color }: { x: number; y: number; angle: number; color: 'green' | 'red' }) {
  const fill = color === 'red' ? '#bd3b3c' : '#16815f';
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`}>
      <path d="M-2.1-7.2 Q0-8.8 2.1-7.2 L1.8 7 Q0 8.7-1.8 7Z" fill={fill} />
      <path d="M-3-6.5L3-6.5 M-3 0L3 0 M-3 6.5L3 6.5" fill="none" stroke={fill} strokeWidth="1.5" strokeLinecap="round" />
      <path d="M-.6-4.8L-.6-1.6 M-.6 1.7L-.6 4.8" fill="none" stroke="#f8edcf" strokeWidth="0.65" />
    </g>
  );
}

function SouFace({ rank, red }: { rank: number; red: boolean }) {
  if (rank === 1) {
    return (
      <g transform="translate(20 27)">
        <path d="M-13 9 C-10-1-3-8 5-10 C2-5 2-1 5 3 C9 8 8 13 4 17 C-2 15-8 13-13 9Z" fill="#178261" />
        <path d="M-2-9 C3-16 10-15 13-10 C9-10 5-7 3-3Z" fill="#bd3b3c" />
        <path d="M-1-1 C5-5 11-3 13 2 C8 1 4 3 1 7Z" fill="#23526b" />
        <circle cx="5.5" cy="-10" r="1.2" fill="#f6e8c9" />
        <path d="M-12 10 Q-2 9 7 16" fill="none" stroke="#185947" strokeWidth="1.3" />
      </g>
    );
  }
  const sticks = SOU_POSITIONS[rank] ?? SOU_POSITIONS[5];
  return <g>{sticks.map(([x, y, angle, color], index) => <SouStick key={`${x}-${y}-${index}`} x={x} y={y} angle={angle} color={red && rank === 5 ? 'red' : color} />)}</g>;
}

function TileGlyph({ code }: { code: string }) {
  const { suit, rank, red } = normalizeTileCode(code);
  if (suit === 'p') return <PinFace rank={rank} red={red} />;
  if (suit === 's') return <SouFace rank={rank} red={red} />;
  if (suit === 'm') {
    return (
      <g>
        <text x="20" y="24" textAnchor="middle" className="mj-glyph mj-glyph--number" fill={red ? '#bd3b3c' : '#202f37'}>{NUMBER_KANJI[rank - 1]}</text>
        <text x="20" y="47" textAnchor="middle" className="mj-glyph mj-glyph--man" fill="#bd3b3c">萬</text>
      </g>
    );
  }
  const honor = HONOR_KANJI[rank - 1] ?? '?';
  const fill = rank === 6 ? '#18815f' : rank === 7 ? '#bd3b3c' : '#202f37';
  if (rank === 5) {
    return <rect x="9" y="9" width="22" height="34" rx="1.5" fill="none" stroke="#2a6b78" strokeWidth="2.4" />;
  }
  return <text x="20" y="41" textAnchor="middle" className="mj-glyph mj-glyph--honor" fill={fill}>{honor}</text>;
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
          <defs>
            <pattern id="tileBackPattern" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="8" height="8" fill="#163e3a" />
              <path d="M0 0V8" stroke="#2f625b" strokeWidth="2" />
            </pattern>
          </defs>
          <rect x="2" y="2" width="36" height="48" rx="4" fill="url(#tileBackPattern)" />
          <rect x="4" y="4" width="32" height="44" rx="3" fill="none" stroke="#89a990" strokeWidth="1" opacity=".75" />
          <path d="M11 26h18M20 17v18" stroke="#b5c5a7" strokeWidth="1" opacity=".5" />
        </svg>
      ) : (
        <svg viewBox="0 0 40 52" aria-hidden="true" focusable="false">
          <TileGlyph code={finalCode} />
        </svg>
      )}
    </span>
  );
}
