import { describe, it, expect } from 'vitest';
import { backdropSegments } from './portfolio-backdrop-path';

describe('backdropSegments', () => {
  it('spans the whole width and scales the known values into the height', () => {
    const [segment, ...rest] = backdropSegments([100, 300, 200]);
    expect(rest).toEqual([]);
    // Lowest value on the floor, highest under the head room, x from 0 to 100.
    expect(segment.line).toBe('M0,100 L50,12 L100,56');
    expect(segment.area).toBe('M0,100 L50,12 L100,56 L100,100 L0,100 Z');
  });

  it('breaks the line at a point that could not be valued, never drawing it as a dip', () => {
    const segments = backdropSegments([100, 200, null, 300, 400]);
    expect(segments.map((s) => s.line)).toEqual([
      'M0,100 L25,70.67',
      'M75,41.33 L100,12',
    ]);
    expect(segments.every((s) => !s.line.includes('NaN'))).toBe(true);
  });

  it('leaves out a run of a single point, which has no line', () => {
    expect(backdropSegments([100, null, 200, 300]).map((s) => s.line)).toEqual([
      'M66.67,56 L100,12',
    ]);
  });

  it('draws a flat history at mid-height', () => {
    expect(backdropSegments([500, 500]).map((s) => s.line)).toEqual(['M0,56 L100,56']);
  });

  it('draws nothing from fewer than two known values', () => {
    expect(backdropSegments([])).toEqual([]);
    expect(backdropSegments([100])).toEqual([]);
    expect(backdropSegments([null, 100, null])).toEqual([]);
  });

  it('keeps a known zero as a value, not a gap', () => {
    expect(backdropSegments([0, 100]).map((s) => s.line)).toEqual(['M0,100 L100,12']);
  });
});
