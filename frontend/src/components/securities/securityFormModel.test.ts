import { describe, it, expect } from 'vitest';
import type { TermDeposit } from '@/types/investment';
import {
  buildSecuritySchema,
  isinPayload,
  termDepositFormValues,
  termDepositPayload,
} from './securityFormModel';

/** The real schema: `SecurityForm.test.tsx` mocks the resolver, so it never runs there. */
const isinIssues = (isin: string | undefined) =>
  buildSecuritySchema((key) => key)
    .safeParse({ symbol: 'AAPL', name: 'Apple Inc.', currencyCode: 'USD', isin })
    .error?.issues.map((issue) => [issue.path.join('.'), issue.message]) ?? [];

describe('buildSecuritySchema: isin', () => {
  it.each([[undefined], [''], ['  '], ['US0378331005'], ['us03 7833 1005']])('accepts %j', (isin) => {
    expect(isinIssues(isin)).toEqual([]);
  });

  it.each([['US0378331006'], ['037833100'], ['AAPL']])('refuses %j', (isin) => {
    expect(isinIssues(isin)).toEqual([['isin', 'validation.isinInvalid']]);
  });
});

describe('isinPayload', () => {
  it('names the ISIN only when it changed, and clears it with null', () => {
    expect(isinPayload('us0378331005', null)).toEqual({ isin: 'US0378331005' });
    expect(isinPayload('', 'US0378331005')).toEqual({ isin: null });
    expect(isinPayload('us0378331005', 'US0378331005')).toEqual({});
    expect(isinPayload('', undefined)).toEqual({});
  });
});

const TERMS: TermDeposit = {
  id: 'term-1',
  previousId: null,
  nextIds: [],
  contractNumber: 'EXAMPLE-001',
  annualRate: 0,
  issueDate: '2025-09-24',
  maturityDate: '2026-09-24',
  paymentFrequency: 'ANNUAL',
  paymentDay: 'ISSUE_DAY',
  compounding: null,
  dayCount: 'ACTUAL_360',
};

describe('termDepositPayload', () => {
  const blank = termDepositFormValues(null);
  const gic = (termDeposit = blank) => ({ securityType: 'GIC', termDeposit });

  it('sends nothing for a GIC with no terms, before or after', () => {
    expect(termDepositPayload(gic(), null)).toEqual({});
    expect(termDepositPayload(gic(), undefined)).toEqual({});
  });

  it('sends nothing for stored terms loaded and left alone, a rate of 0 included', () => {
    expect(termDepositFormValues(TERMS).annualRate).toBe(0);
    expect(termDepositPayload(gic(termDepositFormValues(TERMS)), TERMS)).toEqual({});
  });

  it('removes the terms when every one was emptied', () => {
    expect(termDepositPayload(gic(), TERMS)).toEqual({ termDeposit: null });
  });

  it.each([
    ['renews another term', { previousId: 'term-0' }],
    ['is renewed by another term', { nextIds: ['term-2'] }],
  ])('clears the terms one by one when the term %s, so the link stays', (_name, link) => {
    expect(termDepositPayload(gic(), { ...TERMS, ...link })).toEqual({
      termDeposit: {
        contractNumber: null,
        annualRate: null,
        issueDate: null,
        maturityDate: null,
        paymentFrequency: null,
        paymentDay: null,
        dayCount: null,
      },
    });
  });

  it('leaves a compounding stored beside a periodic payment alone', () => {
    const stored: TermDeposit = { ...TERMS, compounding: 'ANNUAL' };
    const values = { ...termDepositFormValues(stored), annualRate: 4 };
    expect(termDepositPayload(gic(values), stored)).toEqual({ termDeposit: { annualRate: 4 } });
  });

  it('never sends a payment day beside interest paid at maturity', () => {
    const values = { ...blank, paymentFrequency: 'AT_MATURITY', paymentDay: 'MONTH_END' } as const;
    expect(termDepositPayload(gic(values), null)).toEqual({
      termDeposit: { paymentFrequency: 'AT_MATURITY' },
    });
  });

  it('sends nothing for another type', () => {
    expect(
      termDepositPayload({ securityType: 'STOCK', termDeposit: termDepositFormValues(TERMS) }, TERMS),
    ).toEqual({});
  });
});

describe('buildSecuritySchema: GIC dates', () => {
  const issues = (securityType: string, issueDate: string, maturityDate: string) =>
    buildSecuritySchema((key) => key)
      .safeParse({
        symbol: 'GIC-A',
        name: 'Example',
        currencyCode: 'CAD',
        securityType,
        termDeposit: { issueDate, maturityDate },
      })
      .error?.issues.map((issue) => [issue.path.join('.'), issue.message]) ?? [];

  it('refuses a maturity on or before the issue date', () => {
    const refused = [['termDeposit.maturityDate', 'validation.maturityAfterIssue']];
    expect(issues('GIC', '2025-09-24', '2025-09-24')).toEqual(refused);
    expect(issues('GIC', '2025-09-24', '2024-09-24')).toEqual(refused);
  });

  it('accepts one date alone, and never judges the hidden dates of another type', () => {
    expect(issues('GIC', '', '2025-09-24')).toEqual([]);
    expect(issues('STOCK', '2025-09-24', '2024-09-24')).toEqual([]);
  });
});
