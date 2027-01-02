import { describe, it, expect } from 'vitest';
import {
  filterScheduledTransactions,
  derivePayeesFromScheduledTransactions,
  billsAccounts,
  billsFilterNames,
  billsFiltersFromSaved,
  savedFromBillsFilters,
  scheduledAccountIds,
  scheduledCategoryIds,
  withOfferedAccounts,
  withoutBillsFilter,
  EMPTY_BILLS_FILTERS,
  BillsFilterState,
} from '../bills-filters';
import { offerAccounts } from '@/lib/account-choice';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { Account } from '@/types/account';
import { Category } from '@/types/category';

// Minimal scheduled transaction for filtering tests. Only the fields the
// filter helpers read are meaningful; the rest are filled enough to satisfy
// consumers and cast to the full type (as the codebase does elsewhere).
function makeTransaction(
  overrides: Partial<ScheduledTransaction>,
): ScheduledTransaction {
  return {
    id: overrides.id ?? 'id',
    userId: 'user',
    name: 'Bill',
    accountId: 'acct-1',
    categoryId: null,
    payeeId: null,
    amount: -10,
    frequency: 'MONTHLY',
    startDate: '2026-01-01',
    nextDueDate: '2026-06-01',
    isActive: true,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    ...overrides,
  } as ScheduledTransaction;
}

const offered = (accounts: Account[]) =>
  offerAccounts(accounts, 'schedules', undefined, (name) => name.replace(/ - .*/, ''));

const filterSchedules = (
  transactions: ScheduledTransaction[],
  state: BillsFilterState,
  accounts: Account[] = [],
) => filterScheduledTransactions(transactions, state, offered(accounts));

const filters = (overrides: Partial<BillsFilterState>): BillsFilterState => ({
  ...EMPTY_BILLS_FILTERS,
  ...overrides,
});

describe('filterScheduledTransactions', () => {
  const netflix = makeTransaction({
    id: 'a',
    name: 'Netflix Subscription',
    accountId: 'acct-1',
    payeeId: 'payee-netflix',
    categoryId: 'cat-entertainment',
  });
  const rent = makeTransaction({
    id: 'b',
    name: 'Monthly Rent',
    accountId: 'acct-2',
    payeeId: 'payee-landlord',
    categoryId: 'cat-housing',
  });
  const salary = makeTransaction({
    id: 'c',
    name: 'Paycheck',
    accountId: 'acct-1',
    payeeId: null,
    categoryId: 'cat-income',
    amount: 2000,
  });
  const all = [netflix, rent, salary];

  it('returns everything when no filters are active', () => {
    expect(filterSchedules(all, EMPTY_BILLS_FILTERS)).toEqual(all);
  });

  it('filters by name (case-insensitive substring on the name field)', () => {
    const result = filterSchedules(all, filters({ search: 'net' }));
    expect(result).toEqual([netflix]);
  });

  it('trims whitespace-only name searches', () => {
    const result = filterSchedules(all, filters({ search: '   ' }));
    expect(result).toEqual(all);
  });

  it('filters by account', () => {
    const result = filterSchedules(
      all,
      filters({ accountIds: ['acct-2'] }),
    );
    expect(result).toEqual([rent]);
  });

  it('filters by payee and excludes transactions without a payee', () => {
    const result = filterSchedules(
      all,
      filters({ payeeIds: ['payee-netflix', 'payee-landlord'] }),
    );
    expect(result).toEqual([netflix, rent]);
  });

  it('filters by category', () => {
    const result = filterSchedules(
      all,
      filters({ categoryIds: ['cat-housing'] }),
    );
    expect(result).toEqual([rent]);
  });

  it('matches a category found in splits', () => {
    const split = makeTransaction({
      id: 'd',
      name: 'Combined',
      categoryId: null,
      splits: [
        {
          id: 's1',
          scheduledTransactionId: 'd',
          categoryId: 'cat-housing',
          category: null,
          transferAccountId: null,
          transferAccount: null,
          amount: -5,
          memo: null,
          createdAt: '2026-01-01',
        },
      ],
    });
    const result = filterSchedules(
      [...all, split],
      filters({ categoryIds: ['cat-housing'] }),
    );
    expect(result).toEqual([rent, split]);
  });

  it('combines multiple filters with AND semantics', () => {
    const result = filterSchedules(
      all,
      filters({ accountIds: ['acct-1'], search: 'pay' }),
    );
    expect(result).toEqual([salary]);
  });

  it('does not mutate the input array', () => {
    const input = [...all];
    filterSchedules(input, filters({ search: 'net' }));
    expect(input).toEqual(all);
  });
});

describe('filterScheduledTransactions - the accounts that match', () => {
  const account = (id: string, fields: Partial<Account>) =>
    ({ id, name: id, accountType: 'CHEQUING', institutionId: null, isClosed: false, isTaxAdvantaged: false, ...fields }) as Account;
  const accounts = [
    account('td', { institutionId: 'td' }),
    account('visa', { institutionId: 'td', accountType: 'CREDIT_CARD' }),
    account('old', { accountType: 'CREDIT_CARD', isClosed: true }),
    account('tfsa', { isTaxAdvantaged: true }),
  ];
  const schedules = accounts.map(({ id }) => makeTransaction({ id: `on-${id}`, accountId: id }));
  const shown = (state: Partial<BillsFilterState>) =>
    filterSchedules(schedules, filters(state), accounts).map((t) => t.id);

  it('shows the schedules of every account that matches', () => {
    expect(shown({ institutionIds: ['td'] })).toEqual(['on-td', 'on-visa']);
    expect(shown({ accountTypes: ['CREDIT_CARD'] })).toEqual(['on-visa', 'on-old']);
    expect(shown({ accountTypes: ['CREDIT_CARD'], accountStatus: 'active' })).toEqual(['on-visa']);
    expect(shown({ taxAdvantaged: 'yes' })).toEqual(['on-tfsa']);
  });

  it('shows nothing, never everything, when no account matches', () => {
    expect(shown({ accountTypes: ['LOAN'] })).toEqual([]);
  });

  it('goes by the ticks once there are some', () => {
    expect(shown({ accountTypes: ['CREDIT_CARD'], accountIds: ['td'] })).toEqual(['on-td']);
  });

  it('is one filter, which taking it off clears whole and saving keeps whole', () => {
    const state = filters({
      accountStatus: 'closed',
      institutionIds: ['td'],
      accountTypes: ['CREDIT_CARD'],
      taxAdvantaged: 'no',
    });
    expect(billsFilterNames(state)).toEqual(['accounts']);
    expect({ ...state, ...withoutBillsFilter('accounts') }).toEqual(EMPTY_BILLS_FILTERS);
    expect(billsFiltersFromSaved(savedFromBillsFilters(state))).toEqual(state);
  });
});

describe('derivePayeesFromScheduledTransactions', () => {
  it('returns distinct payees sorted by name', () => {
    const transactions = [
      makeTransaction({ id: '1', payeeId: 'p-z', payeeName: 'Zebra Co' }),
      makeTransaction({ id: '2', payeeId: 'p-a', payee: { id: 'p-a', name: 'Acme' } as ScheduledTransaction['payee'] }),
      makeTransaction({ id: '3', payeeId: 'p-z', payeeName: 'Zebra Co' }),
      makeTransaction({ id: '4', payeeId: null }),
    ];
    const payees = derivePayeesFromScheduledTransactions(transactions);
    expect(payees.map((p) => p.name)).toEqual(['Acme', 'Zebra Co']);
    expect(payees.map((p) => p.id)).toEqual(['p-a', 'p-z']);
  });

  it('falls back to a placeholder when no name is available', () => {
    const payees = derivePayeesFromScheduledTransactions([
      makeTransaction({ id: '1', payeeId: 'p-x' }),
    ]);
    expect(payees).toEqual([{ id: 'p-x', name: 'Unknown payee' }]);
  });
});

describe('billsFilterNames', () => {
  it('names each filter once, in the order the panel lists them, and not the search', () => {
    expect(billsFilterNames(EMPTY_BILLS_FILTERS)).toEqual([]);
    const all = filters({
      type: 'bills',
      search: 'rent',
      payeeIds: ['p1'],
      accountIds: ['a1', 'a2'],
      categoryIds: ['c1'],
    });
    expect(billsFilterNames(all)).toEqual(['type', 'accounts', 'category', 'payee']);
  });

  it('takes one filter off and leaves the rest', () => {
    const both = filters({ type: 'deposits', payeeIds: ['p1'] });
    expect({ ...both, ...withoutBillsFilter('type') }).toEqual(filters({ payeeIds: ['p1'] }));
    expect({ ...both, ...withoutBillsFilter('payee') }).toEqual(filters({ type: 'deposits' }));
  });
});

describe('saved bills filters', () => {
  it('reads back what it saved', () => {
    const state = filters({ type: 'bills', search: 'rent', payeeIds: ['p1'], categoryIds: ['transfer'] });
    expect(savedFromBillsFilters(state)).toEqual({
      type: 'bills',
      search: 'rent',
      payeeIds: ['p1'],
      categoryIds: ['transfer'],
    });
    expect(billsFiltersFromSaved(savedFromBillsFilters(state))).toEqual(state);
  });

  it('saves nothing for no filters, and reads a type it does not know as every type', () => {
    expect(savedFromBillsFilters(filters({ search: '  ' }))).toEqual({});
    expect(billsFiltersFromSaved({ type: 'loans' })).toEqual(EMPTY_BILLS_FILTERS);
  });
});

describe('filterScheduledTransactions - special categories', () => {
  it('matches uncategorized records (no category, not transfer or split)', () => {
    const uncat = makeTransaction({ id: 'u', categoryId: null });
    const withCat = makeTransaction({ id: 'c', categoryId: 'cat-1' });
    const transfer = makeTransaction({ id: 't', categoryId: null, isTransfer: true });
    const split = makeTransaction({ id: 's', categoryId: null, isSplit: true });
    const result = filterSchedules(
      [uncat, withCat, transfer, split],
      filters({ categoryIds: ['uncategorized'] }),
    );
    expect(result.map((t) => t.id)).toEqual(['u']);
  });

  it('matches transfer records', () => {
    const transfer = makeTransaction({ id: 't', isTransfer: true });
    const normal = makeTransaction({ id: 'n' });
    const result = filterSchedules(
      [transfer, normal],
      filters({ categoryIds: ['transfer'] }),
    );
    expect(result.map((t) => t.id)).toEqual(['t']);
  });

  it('matches a category type through the record or any split', () => {
    const salary = makeTransaction({
      id: 'inc',
      categoryId: 'cat-salary',
      category: { id: 'cat-salary', categoryType: 'income' as const } as any,
    });
    const rent = makeTransaction({
      id: 'exp',
      categoryId: 'cat-rent',
      category: { id: 'cat-rent', categoryType: 'expense' as const } as any,
    });
    const split = makeTransaction({
      id: 'split',
      categoryId: null,
      isSplit: true,
      splits: [{ categoryId: 'cat-bonus', category: { id: 'cat-bonus', categoryType: 'income' as const } }] as any,
    });
    const uncat = makeTransaction({ id: 'u', categoryId: null });
    const income = filterSchedules(
      [salary, rent, split, uncat],
      filters({ categoryIds: ['income'] }),
    );
    expect(income.map((t) => t.id).sort()).toEqual(['inc', 'split']);
    const expense = filterSchedules(
      [salary, rent, split, uncat],
      filters({ categoryIds: ['expense'] }),
    );
    expect(expense.map((t) => t.id)).toEqual(['exp']);
  });

  it('ORs special pseudo-categories with real category IDs', () => {
    const transfer = makeTransaction({ id: 't', isTransfer: true });
    const rent = makeTransaction({ id: 'r', categoryId: 'cat-housing' });
    const other = makeTransaction({ id: 'o', categoryId: 'cat-food' });
    const result = filterSchedules(
      [transfer, rent, other],
      filters({ categoryIds: ['transfer', 'cat-housing'] }),
    );
    expect(result.map((t) => t.id).sort()).toEqual(['r', 't']);
  });
});

describe('the accounts the filters work over', () => {
  const PAIR = [
    { id: 'b', name: 'TFSA - Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: 'c', isClosed: false },
    { id: 'c', name: 'TFSA - Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', linkedAccountId: 'b', isClosed: false },
  ] as Account[];
  const ORPHAN = { id: 'o', name: 'Old broker', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: null, isClosed: true } as Account;
  const CHEQUING = { id: 'q', name: 'Everyday', accountType: 'CHEQUING', isClosed: false } as Account;
  const ALL = [...PAIR, ORPHAN, CHEQUING];
  // A scheduled investment is on the brokerage half, a transfer in on the cash half.
  const schedules = [
    makeTransaction({ id: 'buy', accountId: 'b' }),
    makeTransaction({ id: 'fee', accountId: 'c' }),
    makeTransaction({ id: 'old', accountId: 'o' }),
    makeTransaction({ id: 'rent', accountId: 'q' }),
  ];
  const shown = (state: Partial<BillsFilterState>) =>
    filterSchedules(schedules, filters(state), ALL).map((t) => t.id);

  it('offers an investment pair once, under its own name, and an orphan brokerage', () => {
    expect(billsAccounts(offered(ALL)).map((a) => [a.id, a.name]).sort()).toEqual([
      ['c', 'TFSA'],
      ['o', 'Old broker'],
      ['q', 'Everyday'],
    ]);
  });

  it('finds the schedules on either half of the pair, ticked or matched', () => {
    expect(shown({ accountIds: ['c'] })).toEqual(['buy', 'fee']);
    expect(shown({ accountIds: ['b'] })).toEqual(['buy', 'fee']);
    expect(shown({ accountTypes: ['INVESTMENT'] })).toEqual(['buy', 'fee', 'old']);
  });

  it('finds a scheduled investment under the account that pays for it too', () => {
    const buy = makeTransaction({ id: 'buy', accountId: 'b', isInvestment: true, investmentFundingAccountId: 'q' });
    const found = (state: Partial<BillsFilterState>) => filterSchedules([buy], filters(state), ALL).length;
    expect([found({ accountIds: ['q'] }), found({ accountIds: ['c'] }), found({ accountIds: ['o'] })]).toEqual([1, 1, 0]);
    expect(scheduledAccountIds([buy], offered(ALL))).toEqual(new Set(['c', 'q']));
  });

  it('finds the schedules on a closed account', () => {
    expect(shown({ accountStatus: 'closed' })).toEqual(['old']);
  });

  it('matches exactly the accounts it says are included', () => {
    const rule = filters({ accountTypes: ['INVESTMENT'], accountStatus: 'active' });
    expect(shown(rule)).toEqual(['buy', 'fee']);
    expect(scheduledAccountIds(schedules, offered(ALL))).toEqual(new Set(['c', 'o', 'q']));
  });

  it('reads a remembered brokerage half as the account on offer, once', () => {
    expect(withOfferedAccounts(filters({ accountIds: ['b', 'c', 'gone'] }), offered(ALL)).accountIds).toEqual(['c', 'gone']);
    const same = filters({ accountIds: ['c', 'q'] });
    expect(withOfferedAccounts(same, offered(ALL))).toBe(same);
  });
});

describe('scheduledCategoryIds', () => {
  const categories = [
    { id: 'home', name: 'Home', parentId: null },
    { id: 'power', name: 'Power', parentId: 'home' },
    { id: 'hobby', name: 'Hobby', parentId: null },
  ] as Category[];

  it('names what schedules use, split lines included, and what is above it', () => {
    const used = scheduledCategoryIds(
      [
        makeTransaction({ id: 'plain', categoryId: 'power' }),
        makeTransaction({ id: 'split', isSplit: true, splits: [{ categoryId: 'hobby' }] as never }),
      ],
      categories,
    );
    expect(['home', 'power', 'hobby'].every((id) => used.has(id))).toBe(true);
    expect(used.has('uncategorized')).toBe(false);
  });

  it('names a kind of category only where a schedule is of it', () => {
    const used = scheduledCategoryIds([makeTransaction({ id: 'none' })], categories);
    expect([...used]).toEqual(['uncategorized']);
  });
});

describe('a scheduled transfer', () => {
  const transfer = makeTransaction({
    id: 't',
    accountId: 'chequing',
    isTransfer: true,
    transferAccountId: 'savings',
  });
  const accounts = ['chequing', 'savings', 'card'].map(
    (id) => ({ id, name: id, accountType: 'CHEQUING', isClosed: false }) as Account,
  );

  it('is found under the account it goes into, as well as the one it comes from', () => {
    for (const id of ['chequing', 'savings']) {
      expect(filterSchedules([transfer], filters({ accountIds: [id] }), accounts)).toHaveLength(1);
    }
    expect(filterSchedules([transfer], filters({ accountIds: ['card'] }), accounts)).toEqual([]);
  });

  it('is a type of its own in a saved filter', () => {
    expect(billsFiltersFromSaved({ type: 'transfers' }).type).toBe('transfers');
  });
});
