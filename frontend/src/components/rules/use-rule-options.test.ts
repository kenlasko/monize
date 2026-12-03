import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@/test/render';
import type { RuleLookups } from '@/hooks/useRuleLookups';
import { useRuleOptions } from './use-rule-options';

vi.mock('@/hooks/useInstitutionLogos', () => ({ useInstitutionLogos: () => new Map() }));
vi.mock('@/hooks/useMainAccountName', () => ({
  // Honours the option the way the real hook does: the stripped name, or the
  // name with its pair half kept.
  useAccountOptionLabel: (options: { distinguishInvestmentHalves?: boolean } = {}) =>
    (account: { name: string; accountSubType?: string | null }) => {
      const base = account.name.replace(/ - (Brokerage|Cash)$/, '');
      if (!options.distinguishInvestmentHalves) return base;
      if (account.accountSubType === 'INVESTMENT_BROKERAGE') return `${base} - Brokerage`;
      if (account.accountSubType === 'INVESTMENT_CASH') return `${base} - Cash`;
      return base;
    },
}));

const category = (id: string, name: string, categoryType: string) => ({
  id,
  name,
  parentId: null,
  categoryType,
});

describe('useRuleOptions: the category pickers by what holds the category (INV-CATEGORY-001)', () => {
  const lookups = {
    accounts: [],
    payees: [],
    tags: [],
    currencyCodes: [],
    categories: [
      category('cat-food', 'Groceries', 'expense'),
      category('cat-save', 'Savings moves', 'transfer'),
    ],
  } as unknown as RuleLookups;

  it("offers a split's category line Income and Expense only, and a conversion every type, Transfer first", () => {
    const { result } = renderHook(() => useRuleOptions(lookups));
    expect(result.current.lineCategories.map((o) => o.value)).toEqual(['cat-food']);
    expect(result.current.transferCategories.map((o) => o.value)).toEqual(['cat-save', 'cat-food']);
    // `set_category` may target a transfer, so its picker keeps every type.
    expect(result.current.categories.map((o) => o.value).sort()).toEqual(['cat-food', 'cat-save']);
  });
});

describe('useRuleOptions: the account pickers and an investment pair', () => {
  const account = (id: string, name: string, accountSubType: string | null) => ({
    id,
    name,
    accountSubType,
    accountType: 'INVESTMENT',
    isClosed: false,
    institutionId: null,
  });
  const lookups = {
    accounts: [
      account('brk', 'TFSA - Brokerage', 'INVESTMENT_BROKERAGE'),
      account('cash', 'TFSA - Cash', 'INVESTMENT_CASH'),
    ],
    payees: [],
    tags: [],
    currencyCodes: [],
    categories: [],
  } as unknown as RuleLookups;

  // The condition's picker offered "TFSA" twice, one row per half.
  it('names each half in the condition picker, and the cash half as the account in the transfer picker', () => {
    const { result } = renderHook(() => useRuleOptions(lookups));
    expect(result.current.accounts.map((o) => o.label).sort()).toEqual([
      'TFSA - Brokerage',
      'TFSA - Cash',
    ]);
    expect(result.current.transferAccounts.map((o) => [o.value, o.label])).toEqual([['cash', 'TFSA']]);
  });
});
