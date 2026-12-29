import { describe, expect, it } from 'vitest';
import {
  clampPixelRatio,
  expandRegion,
  MAX_CANVAS_SIDE,
  MAX_PAGE_PIXELS,
  regionCovers,
  viewportScale,
  visibleRegion,
} from './page-scale';

describe('clampPixelRatio', () => {
  it('keeps the device ratio when the page fits the budget', () => {
    expect(clampPixelRatio(400, 800, 2)).toBe(2);
    expect(clampPixelRatio(100, 100, 0)).toBe(1);
  });

  it('holds the budget whatever the size, going below 1 for an enlarged page', () => {
    for (const [width, height, device] of [[2000, 2000, 3], [4000, 4000, 2], [1100, 11000, 1]]) {
      const ratio = clampPixelRatio(width, height, device);
      expect(width * height * ratio * ratio).toBeLessThanOrEqual(MAX_PAGE_PIXELS + 1);
    }
    expect(clampPixelRatio(4000, 4000, 2)).toBeLessThan(1);
  });

  it('never asks for a side longer than a browser will draw', () => {
    // A long till roll: few pixels in all, but too tall for one canvas.
    expect(clampPixelRatio(80, 40_000, 1) * 40_000).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
  });
});

describe('viewportScale', () => {
  it('enlarges a tall receipt at Fit width where Fit to screen shrinks it', () => {
    const receipt = { width: 227, height: 2270 };
    const box = { kind: 'fit', cssWidth: 1100 } as const;
    expect(viewportScale({ ...box, cssHeight: 800 }, receipt)).toBeCloseTo(800 / 2270);
    expect(viewportScale({ ...box, cssHeight: null }, receipt)).toBeCloseTo(1100 / 227);
  });
});

describe('regions', () => {
  const viewport = new DOMRect(0, 0, 600, 500);

  it('finds the part of a page on screen', () => {
    expect(visibleRegion(new DOMRect(-100, -200, 2000, 3000), viewport)).toEqual({
      x: 100,
      y: 200,
      width: 600,
      height: 500,
    });
    expect(visibleRegion(new DOMRect(0, 500, 600, 800), viewport)).toBeNull();
  });

  it('expands inside the page, and knows when a scroll has left it', () => {
    const drawn = expandRegion(
      { x: 100, y: 200, width: 600, height: 500 },
      { width: 650, height: 3000 },
    );
    expect(drawn).toEqual({ x: 0, y: 75, width: 650, height: 750 });
    expect(regionCovers(drawn, { x: 40, y: 300, width: 600, height: 500 })).toBe(true);
    expect(regionCovers(drawn, { x: 40, y: 400, width: 600, height: 500 })).toBe(false);
  });
});
