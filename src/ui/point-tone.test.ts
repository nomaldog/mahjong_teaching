import { describe, expect, it } from 'vitest';
import { pointTone } from './point-tone';

describe('point impact signal', () => {
  it('uses the magnitude independently of sign', () => {
    expect(pointTone(400)).toEqual({ direction: 'plus', strength: 'subtle' });
    expect(pointTone(-500)).toEqual({ direction: 'minus', strength: 'medium' });
    expect(pointTone(2000)).toEqual({ direction: 'plus', strength: 'strong' });
    expect(pointTone(-8000)).toEqual({ direction: 'minus', strength: 'strong' });
    expect(pointTone(0)).toEqual({ direction: 'neutral', strength: 'none' });
  });

  it('does not signal a positive or negative estimate while zero is plausible', () => {
    expect(pointTone(1600, { low: -100, high: 2200 }).direction).toBe('neutral');
    expect(pointTone(-1000, { low: -1700, high: 0 }).direction).toBe('neutral');
    expect(pointTone(1000, { low: 1000, high: 1000 }).direction).toBe('neutral');
    expect(pointTone(900, { low: 400, high: 1400 })).toEqual({ direction: 'plus', strength: 'medium' });
    expect(pointTone(-2000, { low: -3900, high: -800 })).toEqual({ direction: 'minus', strength: 'strong' });
  });
});
