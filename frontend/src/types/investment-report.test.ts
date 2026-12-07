import { describe, it, expect } from 'vitest';
import enReports from '@/i18n/messages/en/reports.json';
import {
  INVESTMENT_REPORT_COLUMNS,
  investmentColumnDescription,
  investmentColumnLabel,
} from './investment-report';

/** A resolver over the English catalog that throws on a missing key. */
const t = (key: string): string => {
  const raw = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], enReports);
  if (typeof raw !== 'string') throw new Error(`missing reports key: ${key}`);
  return raw;
};

describe('investment report column labels', () => {
  it('has a translated label and description for every column', () => {
    for (const { key } of INVESTMENT_REPORT_COLUMNS) {
      expect(investmentColumnLabel(t, key)).not.toBe('');
      expect(investmentColumnDescription(t, key)).not.toBe('');
    }
  });

  it('resolves a column through the catalog', () => {
    expect(investmentColumnLabel(t, 'marketValue')).toBe('Market Value');
  });

  it('shows an unknown column key as-is, with no description', () => {
    expect(investmentColumnLabel(t, 'notAColumn')).toBe('notAColumn');
    expect(investmentColumnDescription(t, 'notAColumn')).toBe('');
  });
});
