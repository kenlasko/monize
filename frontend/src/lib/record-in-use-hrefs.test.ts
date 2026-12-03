import { describe, it, expect } from 'vitest';
import { accountInUseHref, categoryInUseHref, securityInUseHref, tagInUseHref } from './record-in-use-hrefs';

describe('accountInUseHref', () => {
  it('links Monte Carlo scenarios to the simulation report', () => {
    expect(accountInUseHref('a1', { kind: 'monteCarloScenarios', count: 1 })).toBe(
      '/reports/monte-carlo-simulation',
    );
  });

  it('links investment reports to the saved reports list', () => {
    expect(accountInUseHref('a1', { kind: 'investmentReports', count: 2 })).toBe('/reports');
  });

  it('leaves an unknown kind unlinked', () => {
    expect(accountInUseHref('a1', { kind: 'nothing', count: 1 })).toBeUndefined();
  });

  it('links receipt profiles to the email receipt settings', () => {
    expect(accountInUseHref('a1', { kind: 'emailReceiptParsers', count: 1 })).toBe(
      '/settings/email-receipts',
    );
    expect(categoryInUseHref('c1', { kind: 'emailReceiptParsers', count: 1 })).toBe(
      '/settings/email-receipts',
    );
  });
});

describe('pending AI review proposals', () => {
  it('links to the AI reviews page for a category and an account', () => {
    expect(categoryInUseHref('c1', { kind: 'aiReviewProposals', count: 1 })).toBe('/ai-reviews');
    expect(accountInUseHref('a1', { kind: 'aiReviewProposals', count: 1 })).toBe('/ai-reviews');
  });

  it('links to the AI reviews page for a security', () => {
    expect(securityInUseHref('s1', { kind: 'aiReviewProposals', count: 1 })).toBe('/ai-reviews');
  });
});

describe('tagInUseHref', () => {
  it.each([
    [{ kind: 'rules', count: 1 }, '/rules'],
    [{ kind: 'customReports', count: 1 }, '/reports'],
    [{ kind: 'nothing', count: 1 }, undefined],
  ])('links %o to %s', (entry, href) => {
    expect(tagInUseHref('t1', entry)).toBe(href);
  });
});
