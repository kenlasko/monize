import { describe, expect, it } from 'vitest';
import { matchingLevel, stepZoom, wheelZoom } from './zoom';

const wheel = (deltaY: number, deltaMode = 0) => ({ deltaY, deltaMode });
const at = (scale: number) => ({ min: scale, max: scale });

describe('preview zoom', () => {
  it('steps to the next listed level, from a level or between two', () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.87, 1)).toBe(1);
    expect(stepZoom(0.87, -1)).toBe(0.75);
  });

  it('has nowhere to step past either end', () => {
    expect(stepZoom(4, 1)).toBeNull();
    expect(stepZoom(5.2, 1)).toBeNull();
    expect(stepZoom(5.2, -1)).toBe(4);
    expect(stepZoom(0.2, -1)).toBeNull();
    expect(stepZoom(0.2, 1)).toBe(0.5);
  });

  it('names a level only when the scale is at it', () => {
    expect(matchingLevel(1.499)).toBe(1.5);
    expect(matchingLevel(1.4)).toBeNull();
  });

  it('caps a mouse notch and follows a pinch', () => {
    expect(wheelZoom(1, wheel(-100), at(1))).toBeCloseTo(Math.exp(0.2));
    expect(wheelZoom(1, wheel(-3, 1), at(1))).toBeCloseTo(Math.exp(0.2));
    expect(wheelZoom(1, wheel(-2), at(1))).toBeCloseTo(1.01, 2);
  });

  it('stops at the ends, without jumping a fit that is already outside them', () => {
    expect(wheelZoom(3.9, wheel(-100), at(3.9))).toBe(4);
    expect(wheelZoom(0.51, wheel(100), at(0.51))).toBe(0.5);
    expect(wheelZoom(0.2, wheel(100), at(0.2))).toBe(0.2);
    expect(wheelZoom(0.2, wheel(-100), at(0.2))).toBeGreaterThan(0.2);
    expect(wheelZoom(5, wheel(-100), at(5))).toBe(5);
  });

  it('wheels back out to the small fit it started from', () => {
    const seen = at(0.2);
    const enlarged = wheelZoom(0.2, wheel(-100), seen);
    expect(wheelZoom(enlarged, wheel(100), seen)).toBeCloseTo(0.2);
    expect(wheelZoom(0.21, wheel(100), seen)).toBe(0.2);
  });
});
