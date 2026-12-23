import { describe, it, expect } from 'vitest';
import { estimateTextWidth, fitSankeyLabel, fitSankeyNodeLabel, sankeyGutter, sankeyMinWidth, type TextMeasure } from './sankey-label';

/** Ten pixels a character, so widths are easy to reason about. */
const tenPx: TextMeasure = (text) => Array.from(text).length * 10;

describe('fitSankeyLabel', () => {
  it('leaves a label that fits whole', () => {
    expect(fitSankeyLabel('Rent', 40, 11, tenPx)).toBe('Rent');
  });

  it('cuts a long label to the widest prefix that fits with an ellipsis', () => {
    const fitted = fitSankeyLabel('Savings & investments', 80, 11, tenPx);
    expect(fitted).toBe('Savings…');
    expect(tenPx(fitted, 11)).toBeLessThanOrEqual(80);
  });

  it('never ends the prefix on a space before the ellipsis', () => {
    expect(fitSankeyLabel('Car payment', 50, 11, tenPx)).toBe('Car…');
  });

  it('draws nothing where not even the ellipsis fits', () => {
    expect(fitSankeyLabel('Groceries', 5, 11, tenPx)).toBe('');
  });

  it('keeps every fitted label within the width, whatever the width', () => {
    const label = 'Uncategorized expenses';
    for (let width = 10; width <= 300; width += 7) {
      expect(tenPx(fitSankeyLabel(label, width, 11, tenPx), 11)).toBeLessThanOrEqual(width);
    }
  });

  it('estimates without a canvas, erring wide', () => {
    expect(estimateTextWidth('abcd', 10)).toBeGreaterThan(4 * 10 * 0.55);
  });

  it('measures with the estimate where the DOM has no OffscreenCanvas', () => {
    // jsdom has none, so the default measure is the estimate.
    expect(fitSankeyLabel('Home maintenance and improvements', 88, 11)).toBe(
      fitSankeyLabel('Home maintenance and improvements', 88, 11, estimateTextWidth),
    );
  });
});

describe('fitSankeyNodeLabel', () => {
  it('leaves a name and amount that fit whole', () => {
    expect(fitSankeyNodeLabel('Rent', '$600', 100, 11, tenPx)).toEqual({ name: 'Rent', amount: '$600' });
  });

  it('cuts the name to make room and never the amount', () => {
    expect(fitSankeyNodeLabel('Groceries', '$600', 100, 11, tenPx)).toEqual({ name: 'Groc\u2026', amount: '$600' });
  });

  it('draws nothing where no part of the name fits beside the amount', () => {
    expect(fitSankeyNodeLabel('Groceries', '$1,234,567', 120, 11, tenPx)).toBeNull();
    expect(fitSankeyNodeLabel('Groceries', '$1,234,567', 50, 11, tenPx)).toBeNull();
  });
});

describe('sankeyGutter', () => {
  const labels = [
    { name: 'Rent', amount: '$600' },
    { name: 'Groceries', amount: '$1,200' },
  ];

  it('holds the widest label whole on a wide chart', () => {
    // 9 + 1 + 6 characters, and 6px either side.
    expect(sankeyGutter(labels, 1500, 11, false, tenPx)).toBe(172);
  });

  it('takes no more than its share of a narrow one', () => {
    expect(sankeyGutter(labels, 340, 11, false, tenPx)).toBe(95);
    expect(sankeyGutter(labels, 340, 11, true, tenPx)).toBe(68);
  });

  it('is what the labels need before the chart is measured', () => {
    expect(sankeyGutter(labels, 0, 11, false, tenPx)).toBe(172);
  });
});

describe('sankeyMinWidth', () => {
  it('asks for nothing without a middle column', () => {
    expect(sankeyMinWidth([], 11, tenPx)).toBe(0);
  });

  it('gives each middle label its amount and up to five font sizes of its name', () => {
    // 50 for the space and amount, 55 of the 90 the name needs; three steps of
    // that plus a bar and two gaps, a last bar, and a fifth of the width each side.
    expect(sankeyMinWidth([{ name: 'Groceries', amount: '$600' }], 11, tenPx)).toBe(
      Math.ceil((3 * (105 + 24) + 12) / 0.6),
    );
  });
});
