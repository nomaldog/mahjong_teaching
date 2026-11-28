const NUMBERS = ['イー', 'リャン', 'サン', 'スー', 'ウー', 'ロー', 'チー', 'パー', 'キュー'];
const HONORS = ['トン', 'ナン', 'シャー', 'ペー', 'ハク', 'ハツ', 'チュン'];
const SUFFIX: Record<string, string> = { m: 'マン', p: 'ピン', s: 'ソー' };

export function tileReading(code: string): string | null {
  const suit = code[0];
  const raw = Number(code[1]);
  const rank = raw === 0 ? 5 : raw;
  if (suit === 'z') return HONORS[rank - 1] ?? null;
  const number = NUMBERS[rank - 1];
  return number && SUFFIX[suit] ? `${number}${SUFFIX[suit]}` : null;
}
