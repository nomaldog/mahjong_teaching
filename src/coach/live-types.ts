import type { CoachMark, EffectiveTile } from './types';

export type LiveTileBadge = 'efficiency' | 'safety' | 'combined';
export type LiveRowKind = 'focus' | 'efficiency' | 'safety' | 'alternative' | 'pass' | 'call';

/** Shape immediately after cutting this specific physical tile. */
export interface LiveTileMetrics {
  shanten: number;
  /** Unseen-copy upper bound for improving tiles, or waits when shanten is zero. */
  total: number;
}

export type LiveTileMetricsById = Readonly<Partial<Record<string, LiveTileMetrics>>>;

export interface LiveRow {
  kind: LiveRowKind;
  title: string;
  label: string;
  code?: string;
  shanten: number | null;
  total: number | null;
}

export interface LiveCue {
  context: 'discard' | 'call' | 'riichi';
  message: string;
  rows: LiveRow[];
  waits: EffectiveTile[];
  /** Labels the same action and shape that supply `waits`. */
  waitSource?: { label: string; shanten: number };
  mark: CoachMark | null;
  badges: Record<string, LiveTileBadge>;
  tiles: LiveTileMetricsById;
}
