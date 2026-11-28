import type { CoachMark, EffectiveTile } from './types';

export type LiveTileBadge = 'efficiency' | 'safety' | 'combined';
export type LiveRowKind = 'focus' | 'efficiency' | 'safety' | 'alternative' | 'pass' | 'call';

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
  mark: CoachMark | null;
  badges: Record<string, LiveTileBadge>;
}
