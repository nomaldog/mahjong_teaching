export type PointDirection = 'plus' | 'minus' | 'neutral';
export type PointStrength = 'none' | 'subtle' | 'medium' | 'strong';

export interface PointTone {
  direction: PointDirection;
  strength: PointStrength;
}

/** Use direction only when observed or supported by a nondegenerate interval. */
export function pointTone(points: number, interval?: { low: number; high: number }): PointTone {
  const neutral: PointTone = { direction: 'neutral', strength: 'none' };
  if (!Number.isFinite(points) || points === 0) return neutral;
  if (interval) {
    const { low, high } = interval;
    if (!Number.isFinite(low) || !Number.isFinite(high) || low >= high ||
      points < low || points > high || (low <= 0 && high >= 0)) return neutral;
  }
  const magnitude = Math.abs(points);
  return { direction: points > 0 ? 'plus' : 'minus',
    strength: magnitude >= 2000 ? 'strong' : magnitude >= 500 ? 'medium' : 'subtle' };
}
