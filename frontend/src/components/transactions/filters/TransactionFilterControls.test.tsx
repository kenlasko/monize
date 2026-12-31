import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutEffect } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { render } from '@/test/render';
import { useTransactionFilters, type TransactionFilters } from '@/hooks/useTransactionFilters';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import type { SavedFilter } from '@/lib/saved-filters';
import { useAccountFiltersStore } from '@/store/accountFiltersStore';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { ACCOUNT_STATUS_STORAGE_KEY } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import { TransactionFilterControls } from './TransactionFilterControls';
import {
  useAppliedTransactionFilters,
  useTransactionFilterText,
} from './useAppliedTransactionFilters';

let mockParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => mockParams,
  usePathname: () => '/transactions',
}));
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getCurrencies: vi.fn().mockResolvedValue([
      { code: 'CAD', isActive: true },
      { code: 'USD', isActive: true },
      { code: 'FRF', isActive: false },
    ]),
  },
}));

vi.mock('@/lib/transactions', () => ({
  transactionsApi: {
    getRegisterFilterOptions: vi.fn().mockResolvedValue({ originalCurrencyCodes: ['FRF', 'USD'] }),
  },
}));

const savedApi = vi.hoisted(() => ({ getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: savedApi,
}));

const account = (id: string, name: string, fields: Partial<Account> = {}) =>
  ({
    id,
    name,
    accountType: 'CHEQUING',
    accountSubType: null,
    isClosed: false,
    isTaxAdvantaged: false,
    isFavourite: false,
    institutionId: null,
    currencyCode: 'CAD',
    ...fields,
  }) as Account;

const ACCOUNTS = [
  account('everyday', 'Everyday', { institutionId: 'north' }),
  account('rainy', 'Rainy day', { accountType: 'SAVINGS', institutionId: 'north', isFavourite: true }),
  account('old', 'Old savings', { accountType: 'SAVINGS', institutionId: 'south', isClosed: true }),
];
/** An investment account starred in the accounts list, which stars its brokerage half. */
const STARRED_PAIR = [
  account('main', 'RRSP - Brokerage', {
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    linkedAccountId: 'cash',
    isFavourite: true,
  }),
  account('cash', 'RRSP - Cash', {
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_CASH',
    linkedAccountId: 'main',
  }),
];
const INSTITUTIONS = [
  { id: 'north', name: 'Northern Bank' },
  { id: 'south', name: 'Southern Bank' },
  { id: 'unused', name: 'Unused Bank' },
] as Institution[];
const CATEGORIES = [
  { id: 'food', name: 'Food', categoryType: 'expense', parentId: null },
  { id: 'costs', name: 'Closing costs', categoryType: 'expense', parentId: null },
] as never[];
const PAYEES = [
  { id: 'costco', name: 'Costco', isActive: true },
  { id: 'metro', name: 'Metro', isActive: true },
] as never[];
const TAGS = [
  { id: 'rome', name: 'Trip:Rome', icon: 'star', color: '#0d9488' },
  { id: 'plain', name: 'Plain', icon: null, color: null },
] as never[];

/** The hook's answer as of the last render. */
let filters: TransactionFilters;
const publish = (next: TransactionFilters) => {
  filters = next;
};
function Host({ calendarView = false, matching = 14 as number | null, accounts = ACCOUNTS }) {
  const answer = useTransactionFilters({
    accounts,
    categories: CATEGORIES,
    payees: PAYEES,
    tags: TAGS,
    institutions: INSTITUTIONS,
    weekStartsOn: 1,
  });
  useLayoutEffect(() => publish(answer));
  const describe = useTransactionFilterText({
    accounts,
    categories: CATEGORIES,
    payees: PAYEES,
    tags: TAGS,
    institutions: INSTITUTIONS,
  });
  const applied = useAppliedTransactionFilters({ filters: answer, describe, calendarView });
  return (
    <TransactionFilterControls
      filters={answer}
      applied={applied}
      describe={describe}
      accounts={accounts}
      institutions={INSTITUTIONS}
      searchInterpretation={undefined}
      calendarView={calendarView}
      matching={matching}
      onSwitchAccount={(id) => answer.patchFilters({ accountIds: [id] })}
    />
  );
}

async function open(query = '', props = {}) {
  mockParams = new URLSearchParams(query);
  await act(async () => {
    render(<Host {...props} />);
  });
}
const openSection = (name: string) =>
  act(async () => {
    useFilterPanelStore.getState().openPanel(name);
  });
const panel = () => within(screen.getByRole('region', { name: 'Filters' }));
const chips = () => {
  const list = screen.queryByRole('list', { name: /filters? applied/ });
  return list ? Array.from(list.children, (chip) => chip.textContent) : [];
};

describe('TransactionFilterControls', () => {
  beforeEach(() => {
    localStorage.clear();
    useFilterPanelStore.setState({ open: false, sections: [] });
    // Read once a filter is on; a test that needs the answer gives one.
    savedApi.getAll.mockReturnValue(new Promise(() => {}));
    useAccountFiltersStore.getState().clear();
  });

  it('says every filter in words, one chip each', async () => {
    await open(
      'accountIds=everyday,rainy&categoryIds=food&payeeIds=costco&excludePayeeIds=costco&startDate=2026-01-01&endDate=2026-01-31' +
        '&amountFrom=20&amountTo=30&amountDirection=out&tagKey=Trip&tagKeyOp=contains&tagKeyValue=ro' +
        '&statuses=CLEARED,VOID&hasAttachments=no&originalCurrencyCodes=USD',
    );
    expect(chips()).toEqual([
      'Accounts: Everyday +1',
      expect.stringMatching(/^Date: .*2026.* to .*2026/),
      'Amount: Money out, 20.00 to 30.00',
      'Category: Food',
      'Payee: All except Costco',
      'Tag key: Trip: Value contains "ro"',
      'Status: Cleared +1',
      'Attachments: No attachments',
      'Foreign currency: USD',
    ]);
  });

  it('switches between the favourite accounts and leaves the other filters alone', async () => {
    await open('accountIds=everyday&payeeIds=costco');
    const favourites = within(screen.getByRole('group', { name: 'Favourites' }));
    expect(favourites.getAllByRole('button').map((b) => b.textContent)).toEqual(['Rainy day']);
    fireEvent.click(favourites.getByRole('button', { name: 'Rainy day' }));
    expect(filters.filterAccountIds).toEqual(['rainy']);
    expect(chips()).toEqual(['Accounts: Rainy day', 'Payee: Costco']);
    fireEvent.click(favourites.getByRole('button', { name: 'Rainy day' }));
    expect(filters.filterAccountIds).toEqual([]);
    expect(chips()).toEqual(['Payee: Costco']);
  });

  it('lets the search box give way to buttons with long words', async () => {
    await open();
    // jsdom has no layout. In Russian the buttons ran 24px past an Investments
    // register beside the docked panel while the box kept its full width.
    const box = screen.getByRole('combobox', { name: 'Search' }).parentElement!.parentElement!;
    expect(box).toHaveClass('min-w-0', 'sm:flex-initial');
    expect(box.parentElement).toHaveClass('min-w-0');
  });

  it('offers a starred investment account as the cash half the register shows', async () => {
    await open('', { accounts: [...ACCOUNTS, ...STARRED_PAIR] });
    const favourites = within(screen.getByRole('group', { name: 'Favourites' }));
    fireEvent.click(favourites.getByRole('button', { name: 'RRSP - Cash' }));
    expect(filters.filterAccountIds).toEqual(['cash']);
    expect(favourites.queryByRole('button', { name: 'RRSP - Brokerage' })).not.toBeInTheDocument();
  });

  it('keeps a favourite the account filters leave out, and says it is outside them', async () => {
    await open('institutionIds=south');
    const favourites = within(screen.getByRole('group', { name: 'Favourites' }));
    expect(favourites.getByRole('button', { name: 'Rainy day' })).toHaveClass('border-dashed');
  });

  it('filters by what is typed, and drops the text', async () => {
    await open();
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'cost' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Rows containing "cost"',
      expect.stringMatching(/CostcoPayee$/),
      'Closing costsCategory',
    ]);
    fireEvent.click(screen.getByRole('option', { name: /Costco/ }));
    expect(filters.filterPayeeIds).toEqual(['costco']);
    expect(filters.filterSearch).toBe('');
    expect(box).toHaveValue('');
    expect(chips()).toEqual(['Payee: Costco']);
  });

  it('adds a typed value to the filter already set, and does not offer it twice', async () => {
    await open('payeeIds=costco');
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'metro' } });
    fireEvent.click(screen.getByRole('option', { name: /Metro/ }));
    expect(filters.filterPayeeIds).toEqual(['costco', 'metro']);
    fireEvent.change(box, { target: { value: 'metro' } });
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it.each([
    ['money out', 'Money out', 'Amount: Money out'],
    // The register's word for it.
    ['pending', 'Unreconciled', 'Status: Unreconciled'],
    ['month to', 'Month to date', 'Date: Month to date'],
    ['uncleared', undefined, undefined],
    ['northern', 'Northern Bank', 'Accounts: Northern Bank'],
    ['savings', 'Savings', 'Accounts: Savings'],
    ['closed', 'Closed', 'Accounts: Closed'],
    ['2026', '2026', expect.stringMatching(/^Date: .*2026/)],
    ['100', '100', 'Amount: 100.00'],
    ['usd', 'USD', 'Foreign currency: USD'],
    ['transfers', 'Transfers', 'Category: Transfers'],
  ])('reads "%s" as a filter', async (text, option, chip) => {
    await open();
    fireEvent.change(screen.getByRole('combobox', { name: 'Search' }), { target: { value: text } });
    if (option === undefined) {
      expect(screen.queryByRole('option')).not.toBeInTheDocument();
      return;
    }
    fireEvent.click(screen.getByRole('option', { name: new RegExp(`^${option}`) }));
    expect(chips()).toEqual([chip]);
  });

  it('asks for an amount as a size, with the direction beside it', async () => {
    await open('payeeIds=costco');
    await openSection('amount');
    fireEvent.click(panel().getByRole('button', { name: 'Money out' }));
    const least = panel().getByLabelText('At least');
    fireEvent.change(least, { target: { value: '-20' } });
    fireEvent.blur(least);
    expect(filters.filterState).toMatchObject({ amountDirection: 'out', payeeIds: ['costco'] });
    expect(Number(filters.filterAmountFrom)).toBeGreaterThanOrEqual(0);
  });

  it('leaves an old signed link as it is until the reader picks a direction', async () => {
    await open('amountFrom=-50&amountTo=50');
    expect(chips()).toEqual(['Amount: -50.00 to 50.00']);
    await openSection('amount');
    expect(panel().getByText(/came from a link/)).toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: 'Any' }));
    expect(filters.filterState).toMatchObject({ amountFrom: '', amountTo: '50', amountDirection: 'any' });
  });

  it('turns a signed range into the sizes of the direction picked', async () => {
    await open('amountFrom=-100&amountTo=0');
    await openSection('amount');
    fireEvent.click(panel().getByRole('button', { name: 'Money out' }));
    expect(filters.filterState).toMatchObject({ amountFrom: '', amountTo: '100', amountDirection: 'out' });
  });

  it('ends a signed range once both of its ends are cleared', async () => {
    await open('amountFrom=-100&amountTo=50');
    await openSection('amount');
    for (const label of ['At least', 'At most']) {
      fireEvent.change(panel().getByLabelText(label), { target: { value: '' } });
      fireEvent.blur(panel().getByLabelText(label));
    }
    expect(filters.filterState).toMatchObject({ amountFrom: '', amountTo: '', amountDirection: 'any' });
  });

  it('takes the places of a coin, and shows a round amount at two', async () => {
    await open();
    await openSection('amount');
    const least = panel().getByLabelText('At least');
    const most = panel().getByLabelText('At most');
    // With a filter on, the panel asks whether these filters are saved already.
    await act(async () => {
      fireEvent.change(least, { target: { value: '0.0005' } });
      fireEvent.blur(least);
      fireEvent.change(most, { target: { value: '500' } });
      fireEvent.blur(most);
    });
    expect(filters.filterState).toMatchObject({ amountFrom: '0.0005', amountTo: '500' });
    expect(least).toHaveValue('0.0005');
    expect(most).toHaveValue('500.00');
  });

  it('reads a minus typed before an amount as money out', async () => {
    await open();
    await openSection('amount');
    await act(async () => {
      fireEvent.keyDown(panel().getByLabelText('At least'), { key: '-' });
    });
    expect(filters.filterState.amountDirection).toBe('out');
  });

  it('says when a range ends before it starts, and swaps its ends', async () => {
    await open('amountFrom=500&amountTo=20&startDate=2026-05-01&endDate=2026-01-01');
    await openSection('amount');
    expect(panel().getByText(/so nothing matches/)).toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: 'Swap' }));
    expect(filters.filterState).toMatchObject({ amountFrom: '20', amountTo: '500' });
    expect(panel().queryByText(/so nothing matches/)).not.toBeInTheDocument();

    await openSection('date');
    fireEvent.click(panel().getByRole('button', { name: 'Swap' }));
    expect(filters.filterState).toMatchObject({ startDate: '2026-01-01', endDate: '2026-05-01' });
  });

  it('ticks what is under a category named by typing, as the panel does', async () => {
    CATEGORIES.push({ id: 'groceries', name: 'Groceries', categoryType: 'expense', parentId: 'food' } as never);
    try {
      await open();
      fireEvent.change(screen.getByRole('combobox', { name: 'Search' }), { target: { value: 'food' } });
      fireEvent.click(screen.getByRole('option', { name: /^Food\s*Category/ }));
      expect(filters.filterCategoryIds).toEqual(['food', 'groceries']);
    } finally {
      CATEGORIES.pop();
    }
  });

  it('shows every box ticked for Select All, which is no filter until one comes off', async () => {
    await open();
    await openSection('payee');
    fireEvent.click(panel().getByRole('button', { name: 'Select all' }));
    expect(chips()).toEqual([]);
  });

  it('narrows the accounts by rules, as a list that keeps itself up to date or as ticks', async () => {
    await open();
    await openSection('accounts');
    // Favourites come first in the list itself.
    expect(panel().getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)[0]).toContain('Rainy day');

    // The way to save the filters appears with the first one, and reads the saved ones.
    await act(async () => {
      fireEvent.click(panel().getByRole('button', { name: 'Active (2)' }));
    });
    expect(panel().getByText('2 accounts included')).toBeInTheDocument();
    expect(filters.filterAccountIds).toEqual([]);
    expect(chips()).toEqual(['Accounts: Active']);

    fireEvent.click(panel().getByRole('button', { name: 'Ones I tick' }));
    expect([...filters.filterAccountIds].sort()).toEqual(['everyday', 'rainy']);
    fireEvent.click(panel().getByRole('button', { name: 'Closed (1)' }));
    expect(panel().getByText('2 ticked accounts are not in this list.')).toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: 'Untick' }));
    // None of the ticks is in this list, and none left is no choice of accounts.
    expect(filters.filterAccountIds).toEqual([]);
    expect(panel().getByText('1 account included')).toBeInTheDocument();
  });

  it('says "No accounts" for the accounts of a report that match nothing', async () => {
    await open(`accountIds=${NO_ACCOUNT_ID}`);
    expect(chips()).toEqual(['Accounts: No accounts']);
  });

  it('shows the tick of an account unticked before and chosen again elsewhere', async () => {
    await open('institutionIds=north&accountIds=everyday');
    await openSection('accounts');
    const box = () => panel().getByRole('checkbox', { name: /Everyday/ });
    await act(async () => {
      fireEvent.click(box());
    });
    expect(box()).not.toBeChecked();
    await act(async () => {
      fireEvent.click(panel().getByRole('button', { name: 'Every match' }));
    });
    expect(filters.filterState.accountIds).toEqual([]);
    await act(async () => filters.patchFilters({ accountIds: ['everyday'] }));
    expect(box()).toBeChecked();
  });

  it('offers only institutions some account is with, and names them on the chip', async () => {
    await open('institutionIds=north,south&accountTypes=SAVINGS');
    expect(chips()).toEqual(['Accounts: Northern Bank or Southern Bank, Savings']);
    await openSection('accounts');
    fireEvent.click(panel().getByRole('button', { name: /^Institution/ }));
    const pills = within(panel().getByRole('group', { name: 'Institution' }));
    expect(pills.getAllByRole('button').map((pill) => pill.textContent)).toEqual([
      expect.stringContaining('Northern Bank'),
      expect.stringContaining('Southern Bank'),
    ]);
    fireEvent.click(pills.getByRole('button', { name: 'Northern Bank' }));
    expect(filters.filterState.institutionIds).toEqual(['south']);
    expect(pills.getByRole('button', { name: 'Northern Bank' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('folds the criteria until they are asked for, each saying what it is set to', async () => {
    await open('institutionIds=north,south&accountTypes=SAVINGS');
    await openSection('accounts');
    const institution = panel().getByRole('button', { name: 'Institution Northern Bank +1' });
    expect(institution).toHaveAttribute('aria-expanded', 'false');
    expect(panel().getByRole('button', { name: 'Account type Savings' })).toHaveAttribute('aria-expanded', 'false');
    expect(panel().queryByRole('button', { name: 'Northern Bank' })).not.toBeInTheDocument();

    fireEvent.click(institution);
    fireEvent.click(panel().getByRole('button', { name: 'Account type Savings' }));
    // Opening one leaves the other open.
    expect(panel().getByRole('button', { name: 'Northern Bank' })).toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: 'Savings' }));
    expect(panel().getByRole('button', { name: 'Account type Any' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(institution);
    expect(panel().queryByRole('button', { name: 'Northern Bank' })).not.toBeInTheDocument();
    expect(filters.filterState.institutionIds).toEqual(['north', 'south']);
  });

  it('chooses the tax treatment in one press, each with how many accounts it leaves', async () => {
    const accounts = ACCOUNTS.map((a) => (a.id === 'rainy' ? { ...a, isTaxAdvantaged: true } : a));
    await open('accountTypes=SAVINGS', { accounts });
    await openSection('accounts');
    fireEvent.click(panel().getByRole('button', { name: 'Tax treatment Any' }));
    const tax = within(panel().getByRole('group', { name: 'Tax treatment' }));
    expect(tax.getAllByRole('button').map((choice) => choice.textContent)).toEqual([
      'Any (2)',
      'Tax-advantaged (1)',
      'Taxable (1)',
    ]);
    expect(tax.getByRole('button', { name: 'Any (2)' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(tax.getByRole('button', { name: 'Tax-advantaged (1)' }));
    expect(filters.filterState.taxAdvantaged).toBe('yes');
    // The others still say what choosing them would leave.
    expect(tax.getByRole('button', { name: 'Taxable (1)' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(tax.getByRole('button', { name: 'Any (2)' }));
    expect(filters.filterState.taxAdvantaged).toBe('');
  });

  it('sets a named period, and a range of the reader\'s own ends it', async () => {
    await open();
    await openSection('date');
    fireEvent.click(panel().getByRole('button', { name: 'Last month' }));
    expect(filters.filterTimePeriod).toBe('last_month');
    expect(filters.filterStartDate).toMatch(/^\d{4}-\d{2}-01$/);
    expect(chips()).toEqual(['Date: Last month']);
    fireEvent.click(panel().getByRole('button', { name: 'Any' }));
    expect(chips()).toEqual([]);
  });

  it('takes a period off when it is pressed again, back to All Dates', async () => {
    await open('payeeIds=costco');
    await openSection('date');
    const lastMonth = panel().getByRole('button', { name: 'Last month' });
    fireEvent.click(lastMonth);
    expect(lastMonth).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(lastMonth);
    expect(lastMonth).toHaveAttribute('aria-pressed', 'false');
    expect(panel().getByRole('button', { name: 'Any' })).toHaveAttribute('aria-pressed', 'true');
    // Grey: the accent means a filter is on.
    expect(panel().getByRole('button', { name: 'Any' })).not.toHaveClass('border-blue-600');
    expect(filters.filterState).toMatchObject({ timePeriod: '', startDate: '', endDate: '' });
    expect(chips()).toEqual(['Payee: Costco']);
    // Another period replaces the one that is on; only the same one goes.
    fireEvent.click(lastMonth);
    fireEvent.click(panel().getByRole('button', { name: 'Year to date' }));
    expect(chips()).toEqual(['Date: Year to date', 'Payee: Costco']);
  });

  it('says the calendar does not use the date filter instead of offering it', async () => {
    await open('startDate=2026-01-01&endDate=2026-01-31', { calendarView: true });
    expect(chips()).toEqual([]);
    await openSection('date');
    expect(panel().getByText(/calendar shows one month at a time/)).toBeInTheDocument();
    expect(panel().queryByRole('button', { name: 'Last month' })).not.toBeInTheDocument();
  });

  it('draws tags, statuses and currencies as pills, with the icon or symbol of each', async () => {
    registerCurrencyDecimals([{ code: 'XCH', decimalPlaces: 8 }] as never);
    try {
      await open('tagIds=rome&originalCurrencyCodes=XCH');
      await openSection('tags');
      const rome = panel().getByRole('button', { name: 'Trip:Rome' });
      expect(rome).toHaveAttribute('aria-pressed', 'true');
      expect(rome.querySelector('[style*="color"]')).toBeInTheDocument();
      const plain = panel().getByRole('button', { name: 'Plain' });
      expect(plain).toHaveAttribute('aria-pressed', 'false');
      expect(plain).toHaveTextContent(/^Plain$/);
      // jsdom has no layout or colours. A contrast theme drew on and off alike,
      // and a phone cut a long name to one line it could not show in full.
      expect(rome).toHaveClass('forced-colors:bg-[Highlight]!');
      expect(plain).not.toHaveClass('forced-colors:bg-[Highlight]!');
      expect(within(plain).getByText('Plain')).toHaveClass('break-words', 'sm:truncate');
      expect(within(plain).getByText('Plain')).not.toHaveClass('truncate');
      expect(plain.querySelector('[aria-hidden]')).not.toBeInTheDocument();
      fireEvent.click(plain);
      expect(filters.filterState.tagIds).toEqual(['rome', 'plain']);
      fireEvent.click(rome);
      expect(filters.filterState.tagIds).toEqual(['plain']);
      fireEvent.change(panel().getByRole('textbox', { name: 'Find a tag' }), { target: { value: 'rom' } });
      expect(panel().queryByRole('button', { name: 'Plain' })).not.toBeInTheDocument();

      await openSection('status');
      // Every pill on is the same list as none on: there is nothing to select all for.
      expect(panel().queryByRole('button', { name: 'Select all' })).not.toBeInTheDocument();

      await openSection('currency');
      expect(panel().getByRole('button', { name: 'USD' })).toHaveTextContent('$USD');
      // Its symbol is its code, which is not said twice.
      expect(panel().getByRole('button', { name: 'XCH' })).toHaveTextContent(/^XCH$/);
      expect(panel().queryByRole('checkbox')).not.toBeInTheDocument();
    } finally {
      act(() => clearCurrencyDecimals());
    }
  });

  it('offers the currencies transactions were paid in, one the reader has since switched off included', async () => {
    await open();
    await openSection('currency');
    const pills = within(panel().getByRole('group', { name: 'Foreign currency' }));
    // CAD is a currency of the accounts here, and no row was paid in it.
    expect(pills.getAllByRole('button').map((pill) => pill.textContent)).toEqual([
      expect.stringContaining('FRF'),
      expect.stringContaining('USD'),
    ]);
  });

  it('sets tags, status, attachments, tag key and currency from their sections', async () => {
    await open();
    await openSection('status');
    fireEvent.click(panel().getByRole('button', { name: 'Reconciled' }));
    await openSection('attachments');
    fireEvent.click(panel().getByRole('button', { name: 'Yes' }));
    await openSection('tagKey');
    fireEvent.change(panel().getByLabelText('Tag key'), { target: { value: 'trip' } });
    await openSection('currency');
    fireEvent.click(panel().getByRole('button', { name: 'USD' }));
    expect(filters.filterState).toMatchObject({
      statuses: ['RECONCILED'],
      hasAttachments: 'yes',
      tagKey: 'trip',
      originalCurrencyCodes: ['USD'],
    });
  });

  describe('the saved account filters of the account pickers', () => {
    const savings = {
      id: 'f1',
      name: 'All savings',
      surface: 'accounts',
      filters: { accountTypes: ['SAVINGS'] },
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    } satisfies SavedFilter;
    const offer = (rows: SavedFilter[]) =>
      savedApi.getAll.mockImplementation(async (surface: string) => (surface === 'accounts' ? rows : []));
    const press = (name: string | RegExp) =>
      act(async () => {
        fireEvent.click(panel().getByRole('button', { name }));
      });

    /** The one save button of the panel, answered with the accounts alone. */
    const saveAccounts = async () => {
      await press('Save these filters');
      await press('Accounts only');
    };

    it('puts one on in place of the account filters, keeps the others, and takes it off', async () => {
      offer([savings]);
      await open('payeeId=metro&accountId=everyday');
      await openSection('accounts');
      await press(/All savings/);
      expect(filters.filterState).toMatchObject({
        accountIds: [],
        accountTypes: ['SAVINGS'],
        payeeIds: ['metro'],
      });
      expect(filters.filterAccountStatus).toBe('');
      expect(panel().getByText('Saved as All savings')).toBeInTheDocument();

      await press(/All savings/);
      expect(filters.filterState).toMatchObject({ accountTypes: [], payeeIds: ['metro'] });
    });

    it('shows a list as on though one of its accounts is deleted, and the one pressed of two alike', async () => {
      offer([
        { ...savings, filters: { accountIds: ['everyday', 'old', 'gone'] } },
        { ...savings, id: 'f2', name: 'The same two', filters: { accountIds: ['old', 'everyday'] } },
      ]);
      await open();
      await openSection('accounts');
      await press(/The same two/);
      expect(panel().getByText('Saved as The same two')).toBeInTheDocument();
      await press(/The same two/);
      await press(/All savings/);
      expect(panel().getByText('Saved as All savings')).toBeInTheDocument();
    });

    it('takes one off though none of its accounts is left', async () => {
      offer([{ ...savings, name: 'Old loans', filters: { accountTypes: ['LOAN'] } }]);
      await open('accountTypes=LOAN&fromSaved=accounts');
      await openSection('accounts');
      const row = panel().getByRole('button', { name: /Old loans/ });
      expect(row).toHaveAttribute('aria-pressed', 'true');
      await press(/Old loans/);
      expect(filters.filterState).toMatchObject({ accountTypes: [], fromSaved: false });
      expect(row).toBeDisabled();
    });

    it('offers to replace the one that was on, until the account filters are cleared', async () => {
      offer([savings]);
      await open();
      await openSection('accounts');
      await press(/All savings/);
      act(() => filters.patchFilters({ institutionIds: ['north'] }));
      await saveAccounts();
      expect(panel().getByRole('button', { name: 'Update "All savings"' })).toBeInTheDocument();

      act(() => filters.removeFilter('accounts'));
      act(() => filters.patchFilters({ institutionIds: ['north'] }));
      await saveAccounts();
      expect(panel().queryByRole('button', { name: /^Update/ })).not.toBeInTheDocument();
    });

    it('forgets the one taken off though the reader\'s own Show Accounts stays on', async () => {
      localStorage.setItem(ACCOUNT_STATUS_STORAGE_KEY, JSON.stringify('active'));
      offer([savings]);
      await open();
      await openSection('accounts');
      await press(/All savings/);
      await press(/All savings/);
      expect(filters.filterAccountStatus).toBe('active');
      act(() => filters.patchFilters({ institutionIds: ['north'] }));
      await saveAccounts();
      expect(panel().queryByRole('button', { name: /^Update/ })).not.toBeInTheDocument();
    });

    it('does not take the reader\'s own Show Accounts for a saved filter that says the same', async () => {
      localStorage.setItem(ACCOUNT_STATUS_STORAGE_KEY, JSON.stringify('active'));
      offer([{ ...savings, name: 'Open ones', filters: { accountStatus: 'active' } }]);
      await open();
      await openSection('accounts');
      const row = () => panel().getByRole('button', { name: /Open ones/ });
      expect(row()).toHaveAttribute('aria-pressed', 'false');
      await press(/Open ones/);
      expect(row()).toHaveAttribute('aria-pressed', 'true');
      await press(/Open ones/);
      expect(row()).toHaveAttribute('aria-pressed', 'false');
      expect(filters.filterAccountStatus).toBe('active');
    });

    it('does not touch the reader\'s own Show Accounts', async () => {
      offer([{ ...savings, filters: { accountTypes: ['SAVINGS'], accountStatus: 'closed' } }]);
      await open();
      await openSection('accounts');
      await press(/All savings/);
      expect(filters.filterAccountStatus).toBe('closed');
      expect(filters.filteredAccounts.map((a) => a.id)).toEqual(['old']);
      expect(localStorage.getItem(ACCOUNT_STATUS_STORAGE_KEY)).toBeNull();
    });

    it('saves the account section as one, apart from the page\'s own saved filters', async () => {
      offer([]);
      savedApi.create.mockImplementation(async (row: Omit<SavedFilter, 'id'>) => ({ id: 'new', ...row }));
      await open('payeeId=metro');
      await openSection('accounts');
      // No accounts chosen: there is nothing to ask.
      await press('Save these filters');
      expect(panel().queryByRole('button', { name: 'Accounts only' })).not.toBeInTheDocument();
      await press('Cancel');
      act(() => filters.patchFilters({ accountTypes: ['SAVINGS'] }));
      await saveAccounts();
      fireEvent.change(panel().getByRole('textbox', { name: 'Name' }), { target: { value: 'All savings' } });
      offer([{ ...savings, id: 'new' }]);
      await press('Save');
      expect(savedApi.create).toHaveBeenCalledWith({
        surface: 'accounts',
        name: 'All savings',
        filters: { accountTypes: ['SAVINGS'] },
      });
      expect(panel().getByText('Saved as All savings')).toBeInTheDocument();
    });
  });
});
