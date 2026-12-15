import { describe, it, expect } from 'vitest';
import { kindRegisterHref, planAccountIdsInWindow, unmatchedTransfersHref } from './retirement-plan-register';

const WINDOW = { startDate: '2026-03-03', endDate: '2027-03-01' };
const plan = {
  accounts: [
    { id: 'p1', accountId: 'a-old', validFrom: null, validTo: '2026-03-02' },
    { id: 'p2', accountId: 'a-new', validFrom: '2026-03-03', validTo: null },
    { id: 'p3', accountId: 'a-new', validFrom: null, validTo: null },
    { id: 'p4', accountId: 'a-later', validFrom: '2027-03-02', validTo: null },
    { id: 'p5', accountId: 'a-edge', validFrom: null, validTo: '2026-03-03' },
  ],
};

function paramsOf(href: string | null) {
  expect(href).not.toBeNull();
  const [path, query] = (href as string).split('?');
  return { path, params: new URLSearchParams(query) };
}

describe('retirement plan register links', () => {
  it('keeps the accounts whose dates overlap the window, each once, ends inclusive', () => {
    expect(planAccountIdsInWindow(plan, WINDOW)).toEqual(['a-new', 'a-edge']);
  });

  it('leaves out brokerage accounts, and gives no link when only they are left', () => {
    // The register drops a brokerage from its selection, and an empty selection is every account.
    expect(planAccountIdsInWindow(plan, WINDOW, new Set(['a-edge']))).toEqual(['a-new']);
    const all = new Set(['a-new', 'a-edge']);
    const kind = { categoryId: 'cat-rrsp', payeeId: null, matchTransfersIn: false };
    expect(kindRegisterHref(plan, WINDOW, kind, all)).toBeNull();
    expect(unmatchedTransfersHref(plan, WINDOW, all)).toBeNull();
  });

  it('links a category kind with the accounts, the window and the category alone', () => {
    const { path, params } = paramsOf(
      kindRegisterHref(plan, WINDOW, { categoryId: 'cat-rrsp', payeeId: null, matchTransfersIn: false }),
    );
    expect(path).toBe('/transactions');
    expect(params.get('categoryId')).toBe('cat-rrsp');
    expect(params.has('categoryIds')).toBe(false);
    expect(params.has('payeeIds')).toBe(false);
    expect(params.get('accountIds')).toBe('a-new,a-edge');
    expect(params.get('startDate')).toBe('2026-03-03');
    expect(params.get('endDate')).toBe('2027-03-01');
    expect(params.get('accountStatus')).toBe('all');
  });

  it('links a payee kind and a category-and-payee kind', () => {
    const payeeOnly = paramsOf(kindRegisterHref(plan, WINDOW, { categoryId: null, payeeId: 'pay-1', matchTransfersIn: false }));
    expect(payeeOnly.params.get('payeeIds')).toBe('pay-1');
    expect(payeeOnly.params.has('categoryId')).toBe(false);
    const both = paramsOf(kindRegisterHref(plan, WINDOW, { categoryId: 'cat-1', payeeId: 'pay-1', matchTransfersIn: true }));
    expect(both.params.get('payeeIds')).toBe('pay-1');
    expect(both.params.get('categoryId')).toBe('cat-1');
  });

  it('uses the transfer pseudo-category for a transfers-in kind with neither, and for the not-counted link', () => {
    const kind = paramsOf(kindRegisterHref(plan, WINDOW, { categoryId: null, payeeId: null, matchTransfersIn: true }));
    expect(kind.params.get('categoryId')).toBe('transfer');
    expect(paramsOf(unmatchedTransfersHref(plan, WINDOW)).params.get('categoryId')).toBe('transfer');
  });

  it('leaves money going out of the plan off a transfers-in link, and only off that one', () => {
    const amountFrom = (kind: Parameters<typeof kindRegisterHref>[2]) =>
      paramsOf(kindRegisterHref(plan, WINDOW, kind)).params.get('amountFrom');
    expect(amountFrom({ categoryId: null, payeeId: null, matchTransfersIn: true })).toBe('0.000001');
    expect(amountFrom({ categoryId: 'cat-1', payeeId: null, matchTransfersIn: true })).toBe('0.000001');
    expect(paramsOf(unmatchedTransfersHref(plan, WINDOW)).params.get('amountFrom')).toBe('0.000001');
    // A category kind counts a negative row as a reversal, so its link keeps them.
    expect(amountFrom({ categoryId: 'cat-1', payeeId: null, matchTransfersIn: false })).toBeNull();
  });

  it('lists only transfers for a transfers-in kind with a payee', () => {
    const { params } = paramsOf(kindRegisterHref(plan, WINDOW, { categoryId: null, payeeId: 'pay-1', matchTransfersIn: true }));
    expect(params.get('categoryId')).toBe('transfer');
    expect(params.get('payeeIds')).toBe('pay-1');
  });

  it('gives no link when no account is in the window or the kind matches nothing', () => {
    const empty = { accounts: [] };
    expect(kindRegisterHref(empty, WINDOW, { categoryId: 'c', payeeId: null, matchTransfersIn: false })).toBeNull();
    expect(unmatchedTransfersHref(empty, WINDOW)).toBeNull();
    expect(kindRegisterHref(plan, WINDOW, { categoryId: null, payeeId: null, matchTransfersIn: false })).toBeNull();
  });
});
