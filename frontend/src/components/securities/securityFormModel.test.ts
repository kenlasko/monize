import { describe, it, expect } from 'vitest';
import { buildSecuritySchema, isinPayload } from './securityFormModel';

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
