import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import { blankWizardAnalysis } from './wizard-blank-analysis';

const category = (over: Partial<Category>): Category =>
  ({ parentId: null, categoryType: 'expense', ...over }) as Category;

const account = (over: Partial<Account>): Account =>
  ({ accountType: 'CHEQUING', accountSubType: null, isClosed: false, managedPurpose: null, ...over }) as Account;

describe('blankWizardAnalysis (issue #2911)', () => {
  const categories = [
    category({ id: 'fed', name: 'Federal', parentId: 'tax' }),
    category({ id: 'pay', name: 'Salary', categoryType: 'income' }),
    category({ id: 'tax', name: 'Taxes' }),
    category({ id: 'owing', name: 'Taxes Owing' }),
    category({ id: 'save', name: 'Savings Goal', categoryType: 'transfer' }),
  ];

  it('lists every category by its full path, each subcategory under its parent', () => {
    const result = blankWizardAnalysis(categories, [], '2026-03-01');
    expect(result.categories.map((c) => c.categoryName)).toEqual([
      'Salary',
      'Savings Goal',
      'Taxes',
      'Taxes: Federal',
      'Taxes Owing',
    ]);
  });

  it('carries each category type and suggests nothing', () => {
    const result = blankWizardAnalysis(categories, [], '2026-03-01');
    const byId = new Map(result.categories.map((c) => [c.categoryId, c]));
    expect(byId.get('pay')).toMatchObject({ isIncome: true, categoryType: 'income', suggested: 0 });
    expect(byId.get('save')).toMatchObject({ isIncome: false, categoryType: 'transfer' });
    expect(byId.get('fed')).toMatchObject({ isIncome: false, categoryType: 'expense' });
    expect(result.categories.every((c) => c.suggested === 0 && c.monthlyAmounts.length === 0)).toBe(true);
    expect(result.estimatedMonthlyIncome).toBe(0);
  });

  it('offers every open account a transfer line can name, both ways', () => {
    const accounts = [
      account({ id: 'b', name: 'TFSA', accountType: 'SAVINGS' }),
      account({ id: 'a', name: 'Chequing' }),
      account({ id: 'closed', name: 'Old', isClosed: true }),
      account({ id: 'brk', name: 'RRSP', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' }),
      account({ id: 'cash', name: 'RRSP - Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH' }),
      account({ id: 'shared', name: 'Settlement', managedPurpose: 'SHARED_SETTLEMENT' }),
    ];
    const result = blankWizardAnalysis([], accounts, '2026-03-01');
    expect(result.transfers.map((tr) => tr.accountId)).toEqual(['a', 'cash', 'b']);
    expect(result.incomeTransfers.map((tr) => tr.accountId)).toEqual(['a', 'cash', 'b']);
    expect(result.transfers[2]).toMatchObject({ accountName: 'TFSA', accountType: 'SAVINGS', suggested: 0 });
  });

  it('offers a liability only as a destination, never as a source of income', () => {
    const accounts = [
      account({ id: 'chq', name: 'Chequing' }),
      account({ id: 'card', name: 'Visa', accountType: 'CREDIT_CARD' }),
      account({ id: 'loan', name: 'Car Loan', accountType: 'LOAN' }),
      account({ id: 'mtg', name: 'Mortgage', accountType: 'MORTGAGE' }),
      account({ id: 'loc', name: 'HELOC', accountType: 'LINE_OF_CREDIT' }),
    ];
    const result = blankWizardAnalysis([], accounts, '2026-03-01');
    expect(result.transfers.map((tr) => tr.accountId)).toEqual(['loan', 'chq', 'loc', 'mtg', 'card']);
    expect(result.incomeTransfers.map((tr) => tr.accountId)).toEqual(['chq']);
  });

  it('records that no months were analyzed', () => {
    expect(blankWizardAnalysis([], [], '2026-03-01').analysisWindow).toEqual({
      startDate: '2026-03-01',
      endDate: '2026-03-01',
      months: 0,
    });
  });
});
