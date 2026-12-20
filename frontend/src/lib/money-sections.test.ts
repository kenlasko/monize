import { describe, it, expect } from 'vitest';
import { NAV_LINKS } from '@/lib/nav-links';
import { moneyCanReconcile } from './money-sections';

describe('moneyCanReconcile', () => {
  it('offers Reconcile only to an owner who can reach Transactions', () => {
    expect(moneyCanReconcile(false, NAV_LINKS)).toBe(true);
    expect(moneyCanReconcile(true, NAV_LINKS)).toBe(false);
    const withoutTransactions = NAV_LINKS.filter((l) => l.href !== '/transactions');
    expect(moneyCanReconcile(false, withoutTransactions)).toBe(false);
  });
});
