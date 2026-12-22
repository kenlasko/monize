import { describe, expect, it } from 'vitest';
import { breakdownPdfSubtitle } from './category-breakdown-pdf';

describe('breakdownPdfSubtitle', () => {
  it('names the accounts that fit and counts a long selection', () => {
    const names = Array.from({ length: 12 }, (_, i) => `Household account ${i + 1}`);
    const subtitle = breakdownPdfSubtitle(
      '2024 - 2025',
      { names, count: 12, countLabel: '12 accounts' },
      null,
    );
    expect(subtitle).toMatch(/^2024 - 2025 \| Household account 1, .*… \(12 accounts\)$/);
    expect(subtitle.length).toBeLessThan(100);
  });

  it('shortens a long tag, so the subtitle keeps to one line', () => {
    const subtitle = breakdownPdfSubtitle(
      '2025',
      { names: [], count: 0, countLabel: '0 accounts' },
      { tagKey: 'project', tagValue: 'x'.repeat(90) },
    );
    expect(subtitle).toMatch(/^2025 \| project:x+…$/);
    expect(subtitle.length).toBeLessThan(50);
  });
});
