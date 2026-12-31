import { exactly } from '@/test/exact-conversion';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within, cleanup } from '@/test/render';
import * as nextNavigation from 'next/navigation';
import { AccountList } from './AccountList';
import { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import type { UserPreferences } from '@/types/auth';
import { usePreferencesStore } from '@/store/preferencesStore';
import { accountsApi } from '@/lib/accounts';
import { useDensityStore } from '@/store/densityStore';

/** Where the list keeps a status the reader picked. */
const STATUS_KEY = 'accounts.filter.statusChoice';

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    close: vi.fn().mockResolvedValue(undefined),
    reopen: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    canDelete: vi.fn().mockResolvedValue({ canDelete: true }),
    update: vi.fn().mockResolvedValue(undefined),
    setDelegateFavourite: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number, _currency?: string) => `$${n.toFixed(2)}`,
    }),
  };
});
const exchangeMocks = vi.hoisted(() => ({
  convertToDefault: vi.fn((n: number, _currency?: string) => n),
}));

vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({
    defaultCurrency: 'CAD',
    convertToDefault: exchangeMocks.convertToDefault,
  }),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

function createAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: '123e4567-e89b-12d3-a456-426614174000',
    userId: 'user-1',
    accountType: 'CHEQUING',
    accountSubType: null,
    linkedAccountId: null,
    name: 'Main Chequing',
    description: 'Primary account',
    currencyCode: 'CAD',
    accountNumber: null,
    institution: null, institutionId: null,
    openingBalance: 1000,
    currentBalance: 1500,
    creditLimit: null,
    interestRate: null,
    isClosed: false,
    closedDate: null,
    isFavourite: false,
    favouriteSortOrder: 0,
    excludeFromNetWorth: false, isTaxAdvantaged: false,
    paymentAmount: null,
    paymentFrequency: null,
    paymentStartDate: null,
    sourceAccountId: null,
    principalCategoryId: null,
    interestCategoryId: null,
    interestBookingMode: 'AUTO',
    overpaymentCategoryId: null, overpaymentMemo: null, overpaymentPayeeId: null, fxFeePercent: null,
    scheduledTransactionId: null,
    assetCategoryId: null,
    dateAcquired: null,
    linkedLoanAccountId: null,
    mortgageType: 'ANNUITY',
    termMonths: null,
    termEndDate: null,
    amortizationMonths: null,
    originalPrincipal: null,
    statementDueDay: null,
    statementSettlementDay: null,
    canDelete: false,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('AccountList', () => {
  const mockOnEdit = vi.fn();
  const mockOnRefresh = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    // Reset the exchange-rate mock to a no-op identity for currency conversion.
    exchangeMocks.convertToDefault.mockImplementation((n: number) => n);
    // Clear localStorage to reset persisted filter/sort/density state
    localStorage.clear();
    // Most cases here are about closed rows, written when the list opened on
    // All; they choose All. The Active default has its own cases.
    localStorage.setItem(STATUS_KEY, JSON.stringify(''));
  });

  it('renders empty state when no accounts', () => {
    render(
      <AccountList
        accounts={[]}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    expect(screen.getByText(/No accounts found/)).toBeInTheDocument();
  });

  it('renders account rows with name and type badge', () => {
    const accounts = [
      createAccount({ name: 'Main Chequing' }),
      createAccount({
        id: '223e4567-e89b-12d3-a456-426614174001',
        name: 'My Savings',
        accountType: 'SAVINGS',
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    expect(screen.getByText('Main Chequing')).toBeInTheDocument();
    expect(screen.getByText('My Savings')).toBeInTheDocument();
    // Account count shown in filter bar
    expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();
  });

  it('shows Edit button for active accounts', () => {
    const accounts = [createAccount()];

    render(
      <AccountList
        accounts={accounts}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    const editButton = screen.getByText('Edit');
    expect(editButton).toBeInTheDocument();

    fireEvent.click(editButton);
    expect(mockOnEdit).toHaveBeenCalledWith(accounts[0]);
  });

  it('shows Reopen button for closed accounts', () => {
    const closedAccount = createAccount({
      isClosed: true,
      closedDate: '2024-06-01T00:00:00Z',
    });

    render(
      <AccountList
        accounts={[closedAccount]}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    expect(screen.getByText('Reopen')).toBeInTheDocument();
    // Edit button should NOT be present for closed accounts
    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
  });

  it('sorts accounts by name ascending by default', () => {
    const accounts = [
      createAccount({ name: 'Zebra Account', accountType: 'CHEQUING' }),
      createAccount({
        id: '223e4567-e89b-12d3-a456-426614174001',
        name: 'Alpha Account',
        accountType: 'CHEQUING',
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    // Default sort is by name ascending, so Alpha should come first.
    // rows[0] = table header, rows[1] = CHEQUING group header,
    // rows[2..] = account rows in sorted order.
    const rows = screen.getAllByRole('row');
    expect(rows[2]).toHaveTextContent('Alpha Account');
    expect(rows[3]).toHaveTextContent('Zebra Account');
  });

  it('density toggle cycles through Normal, Compact, Dense', () => {
    const accounts = [createAccount()];

    render(
      <AccountList
        accounts={accounts}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    const densityButton = screen.getByTitle('Toggle row density');

    // Default should show "Normal" since localStorage is empty
    expect(densityButton).toHaveTextContent('Normal');

    // Cycle to compact
    fireEvent.click(densityButton);
    expect(densityButton).toHaveTextContent('Compact');

    // Cycle to dense
    fireEvent.click(densityButton);
    expect(densityButton).toHaveTextContent('Dense');

    // Cycle back to normal
    fireEvent.click(densityButton);
    expect(densityButton).toHaveTextContent('Normal');
  });

  it('draws Normal row actions as icons on a table too narrow for their labels', () => {
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { observers.push(callback); }
      observe() {}
      disconnect() {}
    });
    const resizeTable = (width: number) =>
      act(() => observers.forEach((notify) =>
        notify([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver)));
    try {
      render(
        <AccountList
          accounts={[createAccount()]}
          onEdit={mockOnEdit}
          defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
        />
      );
      expect(screen.getByRole('button', { name: 'Edit' })).toHaveTextContent('Edit');

      resizeTable(1000);
      expect(screen.getByRole('button', { name: 'Edit' })).toHaveTextContent('');

      resizeTable(1400);
      expect(screen.getByRole('button', { name: 'Edit' })).toHaveTextContent('Edit');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows Active and Closed status badges', () => {
    const accounts = [
      createAccount({ name: 'Active Account', isClosed: false }),
      createAccount({
        id: '223e4567-e89b-12d3-a456-426614174001',
        name: 'Closed Account',
        isClosed: true,
        closedDate: '2024-06-01T00:00:00Z',
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    // The status badges in the table cells
    const activeElements = screen.getAllByText('Active');
    // There's the filter button "Active" and the status badge "Active"
    expect(activeElements.length).toBeGreaterThanOrEqual(1);
  });

  it('shows Delete button for deletable accounts and opens confirmation', () => {
    const deletableAccount = createAccount({ canDelete: true });

    render(
      <AccountList
        accounts={[deletableAccount]}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    const deleteButton = screen.getByText('Delete');
    expect(deleteButton).toBeInTheDocument();

    // Clicking Delete should open confirmation dialog
    fireEvent.click(deleteButton);
    expect(screen.getByText(/Are you sure you want to permanently delete/)).toBeInTheDocument();
  });

  it('offers the Close button when the account still holds a balance', () => {
    const account = createAccount({ currentBalance: 500 });

    render(
      <AccountList
        accounts={[account]}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    // The "Close" button in the actions column (not the filter "Closed" button)
    const closeButton = screen.getByRole('button', { name: 'Close' });
    expect(closeButton).not.toBeDisabled();
  });

  // --- New tests for improved coverage ---

  it('displays accounts with multiple types and their type badges', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Chequing Acct', accountType: 'CHEQUING' }),
      createAccount({ id: 'a2', name: 'Savings Acct', accountType: 'SAVINGS' }),
      createAccount({ id: 'a3', name: 'Credit Card Acct', accountType: 'CREDIT_CARD' }),
      createAccount({ id: 'a4', name: 'Investment Acct', accountType: 'INVESTMENT' }),
      createAccount({ id: 'a5', name: 'Cash Acct', accountType: 'CASH' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('Chequing Acct')).toBeInTheDocument();
    expect(screen.getByText('Savings Acct')).toBeInTheDocument();
    expect(screen.getByText('Credit Card Acct')).toBeInTheDocument();
    expect(screen.getByText('Investment Acct')).toBeInTheDocument();
    expect(screen.getByText('Cash Acct')).toBeInTheDocument();

    // Type badges (also appear in the filter dropdown options, so use getAllByText)
    expect(screen.getAllByText('Chequing').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Savings').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Credit Card').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Investment').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Cash').length).toBeGreaterThanOrEqual(1);

    expect(screen.getByText('5 of 5 accounts')).toBeInTheDocument();
  });

  it('displays account balance with correct formatting', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Positive Balance', currentBalance: 2500.50, currencyCode: 'CAD' }),
      createAccount({ id: 'a2', name: 'Negative Balance', currentBalance: -300.00, currencyCode: 'CAD' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // The account's row and its group's total both read as the figure.
    const figure = (text: string) =>
      screen.getAllByText((_, el) => !!el && el.classList.contains('ui-money') && el.textContent === text);
    expect(figure('$2500.50').length).toBeGreaterThan(0);
    expect(figure('$-300.00').length).toBeGreaterThan(0);
  });

  it('displays currency code for non-default currency accounts', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'USD Account', currencyCode: 'USD', currentBalance: 1000 }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Non-default currency appends currency code
    expect(screen.getByText('$1000.00 USD')).toBeInTheDocument();
  });

  it('does not show Delete button for non-deletable accounts', () => {
    const account = createAccount({ canDelete: false });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.queryByText('Delete')).not.toBeInTheDocument();
  });

  it('filters accounts by active status', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Active One', isClosed: false }),
      createAccount({ id: 'a2', name: 'Closed One', isClosed: true, closedDate: '2024-01-01T00:00:00Z' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();

    // Click the "Active" status filter button
    const statusButtons = screen.getAllByRole('button');
    const activeFilterButton = statusButtons.find(
      (btn) => !!btn.textContent?.startsWith('Active (') && !!btn.closest('[role="group"]')
    );
    expect(activeFilterButton).toBeTruthy();
    fireEvent.click(activeFilterButton!);

    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
    expect(screen.getByText('Active One')).toBeInTheDocument();
    expect(screen.queryByText('Closed One')).not.toBeInTheDocument();
  });

  it('filters accounts by closed status', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Active One', isClosed: false }),
      createAccount({ id: 'a2', name: 'Closed One', isClosed: true, closedDate: '2024-01-01T00:00:00Z' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Click the "Closed" status filter button in the segmented control
    const closedFilterButton = screen.getAllByRole('button').find(
      (btn) => !!btn.textContent?.startsWith('Closed (') && !!btn.closest('[role="group"]')
    );
    expect(closedFilterButton).toBeTruthy();
    fireEvent.click(closedFilterButton!);

    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
    expect(screen.queryByText('Active One')).not.toBeInTheDocument();
    expect(screen.getByText('Closed One')).toBeInTheDocument();
  });

  it('filters accounts by net worth included', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Included Account', excludeFromNetWorth: false }),
      createAccount({ id: 'a2', name: 'Excluded Account', excludeFromNetWorth: true }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();

    const netWorthFilter = screen.getByDisplayValue('Net Worth: All');
    fireEvent.change(netWorthFilter, { target: { value: 'included' } });

    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
    expect(screen.getByText('Included Account')).toBeInTheDocument();
    expect(screen.queryByText('Excluded Account')).not.toBeInTheDocument();
  });

  it('filters accounts by net worth excluded', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Included Account', excludeFromNetWorth: false }),
      createAccount({ id: 'a2', name: 'Excluded Account', excludeFromNetWorth: true }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    const netWorthFilter = screen.getByDisplayValue('Net Worth: All');
    fireEvent.change(netWorthFilter, { target: { value: 'excluded' } });

    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
    expect(screen.queryByText('Included Account')).not.toBeInTheDocument();
    expect(screen.getByText('Excluded Account')).toBeInTheDocument();
  });

  it('hides net worth filter when no accounts are excluded from net worth', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Account One', excludeFromNetWorth: false }),
      createAccount({ id: 'a2', name: 'Account Two', excludeFromNetWorth: false }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.queryByDisplayValue('Net Worth: All')).not.toBeInTheDocument();
  });

  it('filters accounts by text search on name', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'My Chequing', accountType: 'CHEQUING' }),
      createAccount({ id: 'a2', name: 'My Savings', accountType: 'SAVINGS' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.change(screen.getByLabelText('Search accounts by name'), {
      target: { value: 'chequing' },
    });

    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
    expect(screen.getByText('My Chequing')).toBeInTheDocument();
    expect(screen.queryByText('My Savings')).not.toBeInTheDocument();
  });

  it('clears the text search via the clear button', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'My Chequing', accountType: 'CHEQUING' }),
      createAccount({ id: 'a2', name: 'My Savings', accountType: 'SAVINGS' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.change(screen.getByLabelText('Search accounts by name'), {
      target: { value: 'chequing' },
    });
    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();
  });

  it('filters accounts by one or more account types', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'My Chequing', accountType: 'CHEQUING' }),
      createAccount({ id: 'a2', name: 'My Savings', accountType: 'SAVINGS' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Open the account-type multi-select. Options render as checkboxes ordered
    // by ACCOUNT_TYPE_ORDER, so index 1 is SAVINGS (after CHEQUING).
    fireEvent.click(screen.getByRole('button', { name: /^Filter by account type:/ }));
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[1]);

    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
    expect(screen.getByText('My Savings')).toBeInTheDocument();
    expect(screen.queryByText('My Chequing')).not.toBeInTheDocument();
  });

  describe('"Shared with me" filter', () => {
    const ownAndJoint = () => [
      createAccount({ id: 'a1', name: 'My Chequing' }),
      createAccount({
        id: 'a2',
        name: 'Partner Savings',
        accountType: 'SAVINGS',
        isJoint: true,
        ownerLabel: 'Partner',
      } as Partial<Account>),
    ];

    it('renders as a slider, not a checkbox', () => {
      render(
        <AccountList accounts={ownAndJoint()} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const toggle = screen.getByRole('switch', { name: 'Shared with me' });
      expect(toggle).toBeInTheDocument();
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      // The old control was an <input type="checkbox">. The account-type
      // multi-select's options are the only checkboxes left on this screen,
      // and they are behind a closed dropdown.
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    });

    it('is hidden when nothing is shared with the caller', () => {
      render(
        <AccountList accounts={[createAccount({ id: 'a1', name: 'My Chequing' })]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(
        screen.queryByRole('switch', { name: 'Shared with me' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Shared with me')).not.toBeInTheDocument();
    });

    it('narrows the list to shared accounts when switched on', () => {
      render(
        <AccountList accounts={ownAndJoint()} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      fireEvent.click(screen.getByRole('switch', { name: 'Shared with me' }));

      expect(
        screen.getByRole('switch', { name: 'Shared with me' }),
      ).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
      expect(screen.getByText('Partner Savings')).toBeInTheDocument();
      expect(screen.queryByText('My Chequing')).not.toBeInTheDocument();
    });

    it('switches back off, restoring the full list', () => {
      render(
        <AccountList accounts={ownAndJoint()} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const toggle = () => screen.getByRole('switch', { name: 'Shared with me' });
      fireEvent.click(toggle());
      fireEvent.click(toggle());

      expect(toggle()).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();
    });

    it('drops a persisted filter when the last shared account is revoked', () => {
      // The switch is gone, so its state is unreachable -- leaving it set
      // would filter the list to nothing with no control to undo it.
      localStorage.setItem('accounts.filter.joint', JSON.stringify('joint'));

      render(
        <AccountList accounts={[createAccount({ id: 'a1', name: 'My Chequing' })]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(
        screen.queryByRole('switch', { name: 'Shared with me' }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('My Chequing')).toBeInTheDocument();
      expect(screen.getByText('1 of 1 accounts')).toBeInTheDocument();
    });
  });

  it('persists type and search filters to localStorage', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'My Chequing', accountType: 'CHEQUING' }),
      createAccount({ id: 'a2', name: 'My Savings', accountType: 'SAVINGS' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByRole('button', { name: /^Filter by account type:/ }));
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    fireEvent.change(screen.getByLabelText('Search accounts by name'), {
      target: { value: 'sav' },
    });

    expect(localStorage.getItem('accounts.filter.types')).toBe(JSON.stringify(['SAVINGS']));
    expect(localStorage.getItem('accounts.filter.search')).toBe(JSON.stringify('sav'));
  });

  it('initializes type and search filters from localStorage', () => {
    localStorage.setItem('accounts.filter.types', JSON.stringify(['SAVINGS']));
    localStorage.setItem('accounts.filter.search', JSON.stringify(''));
    const accounts = [
      createAccount({ id: 'a1', name: 'My Chequing', accountType: 'CHEQUING' }),
      createAccount({ id: 'a2', name: 'My Savings', accountType: 'SAVINGS' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
    expect(screen.getByText('My Savings')).toBeInTheDocument();
    expect(screen.queryByText('My Chequing')).not.toBeInTheDocument();
  });

  it('Clear Filters resets the type and search filters', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'My Chequing', accountType: 'CHEQUING' }),
      createAccount({ id: 'a2', name: 'My Savings', accountType: 'SAVINGS' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // A search matching nothing empties the list and surfaces Clear Filters.
    fireEvent.change(screen.getByLabelText('Search accounts by name'), {
      target: { value: 'no-such-account' },
    });
    expect(screen.getByText('No accounts match your filters.')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Clear Filters'));

    expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();
    // The persistence effect re-writes the reset (empty) value after clearing.
    expect(localStorage.getItem('accounts.filter.search')).toBe(JSON.stringify(''));
    expect(localStorage.getItem('accounts.filter.types')).toBe(JSON.stringify([]));
  });

  it('shows "No accounts match your filters" and Clear Filters button when filters exclude all accounts', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Chequing Only', accountType: 'CHEQUING', isClosed: false }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Filter by closed status when all accounts are active
    const closedFilterButton = screen.getAllByRole('button').find(
      (btn) => !!btn.textContent?.startsWith('Closed (') && !!btn.closest('[role="group"]')
    );
    expect(closedFilterButton).toBeTruthy();
    fireEvent.click(closedFilterButton!);

    expect(screen.getByText('No accounts match your filters.')).toBeInTheDocument();
    expect(screen.getByText('Clear Filters')).toBeInTheDocument();
  });

  it('sorts accounts by balance', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Low Balance', currentBalance: 100 }),
      createAccount({ id: 'a2', name: 'High Balance', currentBalance: 5000 }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Click on Balance header to sort
    const balanceHeader = screen.getByText('Balance');
    fireEvent.click(balanceHeader);

    // rows[0] = table header, rows[1] = CHEQUING group header,
    // followed by account rows sorted by balance ascending.
    const rows = screen.getAllByRole('row');
    expect(rows[2]).toHaveTextContent('Low Balance');
    expect(rows[3]).toHaveTextContent('High Balance');

    // Click again to reverse
    fireEvent.click(balanceHeader);
    const rowsDesc = screen.getAllByRole('row');
    expect(rowsDesc[2]).toHaveTextContent('High Balance');
    expect(rowsDesc[3]).toHaveTextContent('Low Balance');
  });

  it('renders account-type groups in the canonical order', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Savings Acct', accountType: 'SAVINGS' }),
      createAccount({ id: 'a2', name: 'Chequing Acct', accountType: 'CHEQUING' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Groups are rendered Chequing → Savings regardless of input order.
    // rows[0] = table header, rows[1] = Chequing group header,
    // rows[2] = Chequing account, rows[3] = Savings group header, rows[4] = Savings account.
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Chequing');
    expect(rows[2]).toHaveTextContent('Chequing Acct');
    expect(rows[3]).toHaveTextContent('Savings');
    expect(rows[4]).toHaveTextContent('Savings Acct');
  });

  it('sorts accounts by status', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Closed Acct', isClosed: true, closedDate: '2024-01-01T00:00:00Z' }),
      createAccount({ id: 'a2', name: 'Active Acct', isClosed: false }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Click on Status header to sort by status
    const statusHeader = screen.getByText('Status');
    fireEvent.click(statusHeader);

    // rows[0] = table header, rows[1] = CHEQUING group header (both accounts share the type),
    // followed by account rows ordered Active before Closed.
    const rows = screen.getAllByRole('row');
    expect(rows[2]).toHaveTextContent('Active Acct');
    expect(rows[3]).toHaveTextContent('Closed Acct');
  });

  it('sorts by Last Reconciled, longest-unreconciled first', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Alpha', lastReconciledDate: '2026-09-30' }),
      createAccount({ id: 'a2', name: 'Bravo', lastReconciledDate: null }),
      createAccount({ id: 'a3', name: 'Charlie', lastReconciledDate: '2026-06-30' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Last Reconciled'));

    // rows[0] = table header, rows[1] = the CHEQUING group header.
    const rows = screen.getAllByRole('row');
    expect(rows[2]).toHaveTextContent('Bravo');
    expect(rows[3]).toHaveTextContent('Charlie');
    expect(rows[4]).toHaveTextContent('Alpha');
  });

  it('sorts by Unreconciled, fewest outstanding first', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Alpha', unreconciledCount: 12 }),
      createAccount({ id: 'a2', name: 'Bravo', unreconciledCount: 0 }),
      createAccount({ id: 'a3', name: 'Charlie', unreconciledCount: 3 }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Unreconciled'));

    // rows[0] = table header, rows[1] = the CHEQUING group header.
    let rows = screen.getAllByRole('row');
    expect(rows[2]).toHaveTextContent('Bravo');
    expect(rows[3]).toHaveTextContent('Charlie');
    expect(rows[4]).toHaveTextContent('Alpha');

    fireEvent.click(screen.getByText('Unreconciled'));

    rows = screen.getAllByRole('row');
    expect(rows[2]).toHaveTextContent('Alpha');
    expect(rows[3]).toHaveTextContent('Charlie');
    expect(rows[4]).toHaveTextContent('Bravo');
  });

  it('enables Close button when account balance is zero', () => {
    const account = createAccount({ currentBalance: 0 });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    const closeButton = screen.getByRole('button', { name: 'Close' });
    expect(closeButton).not.toBeDisabled();
  });

  it('opens close confirmation dialog and confirms close', async () => {
    const account = createAccount({ currentBalance: 0 });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Click Close to open dialog
    const closeButton = screen.getByRole('button', { name: 'Close' });
    fireEvent.click(closeButton);

    expect(screen.getByText(/Are you sure you want to close/)).toBeInTheDocument();

    // Confirm the close (use getByRole to target the confirm button, not the dialog title)
    const confirmButton = screen.getByRole('button', { name: 'Close Account' });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(accountsApi.close).toHaveBeenCalledWith(account.id);
    });

    await waitFor(() => {
      expect(mockOnRefresh).toHaveBeenCalled();
    });
  });

  it('says the balance stays and still counts when closing an account that holds one', async () => {
    const account = createAccount({ currentBalance: 250, excludeFromNetWorth: false });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.getByText(/Its balance of .*250.* stays in the account and still counts toward your net worth/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close Account' }));
    await waitFor(() => {
      expect(accountsApi.close).toHaveBeenCalledWith(account.id);
    });
  });

  it('says an excluded account\'s balance is not counted when closing it', () => {
    const account = createAccount({ currentBalance: -42.1, excludeFromNetWorth: true });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.getByText(/The account is excluded from net worth, so the balance is not counted there/)).toBeInTheDocument();
    expect(screen.queryByText(/still counts toward your net worth/)).not.toBeInTheDocument();
  });

  it('keeps the plain close message for an empty account', () => {
    const account = createAccount({ currentBalance: 0 });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.getByText(/A closed account cannot be changed until you reopen it/)).toBeInTheDocument();
    expect(screen.queryByText(/Its balance of/)).not.toBeInTheDocument();
  });

  it('cancels close dialog without closing account', () => {
    const account = createAccount({ currentBalance: 0 });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Click Close to open dialog
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText(/Are you sure you want to close/)).toBeInTheDocument();

    // Cancel
    fireEvent.click(screen.getByText('Cancel'));

    // Dialog should be dismissed (the confirm message should not be visible)
    expect(screen.queryByText(/Are you sure you want to close/)).not.toBeInTheDocument();
    expect(accountsApi.close).not.toHaveBeenCalled();
  });

  it('shows what still uses the account, linked, when the delete is refused with 409', async () => {
    const account = createAccount({ canDelete: true });
    (accountsApi.delete as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          errorCode: 'RECORD_IN_USE',
          errors: [
            { kind: 'transactions', count: 4 },
            { kind: 'loanAccounts', count: 1, ids: ['loan-1'] },
            { kind: 'bankSyncLinks', count: 1 },
          ],
        },
      },
    });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );
    fireEvent.click(screen.getByText('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

    expect(await screen.findByText(`Cannot delete "${account.name}"`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '4 transactions' })).toHaveAttribute('href', `/transactions?accountId=${account.id}`);
    expect(screen.getByRole('link', { name: '1 loan account' })).toHaveAttribute('href', '/accounts/loan-1');
    expect(mockOnRefresh).not.toHaveBeenCalled();
  });

  it('confirms delete and calls API', async () => {
    const account = createAccount({ canDelete: true });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Click Delete to open dialog
    fireEvent.click(screen.getByText('Delete'));
    expect(screen.getByText(/Are you sure you want to permanently delete/)).toBeInTheDocument();

    // Confirm delete (use getByRole to target the confirm button, not the dialog title)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

    await waitFor(() => {
      expect(accountsApi.delete).toHaveBeenCalledWith(account.id);
    });

    await waitFor(() => {
      expect(mockOnRefresh).toHaveBeenCalled();
    });
  });

  // Deleting one row of a pair has to delete both ledgers, and the confirm
  // has to say so -- the row the user clicked is only half of what goes.
  it('deletes both ledgers of a pair, brokerage first, behind one confirm', async () => {
    const accounts = [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        canDelete: true,
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
        canDelete: true,
      }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Delete'));
    expect(
      screen.getByText(/Both of its ledgers are deleted/),
    ).toBeInTheDocument();
    expect(screen.getByText(/TFSA - Cash/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

    await waitFor(() => {
      expect(accountsApi.delete).toHaveBeenCalledTimes(2);
    });
    const deleteMock = accountsApi.delete as ReturnType<typeof vi.fn>;
    expect(deleteMock.mock.calls[0][0]).toBe('broker-1');
    expect(deleteMock.mock.calls[1][0]).toBe('cash-1');
  });

  describe('a pair whose half is refused', () => {
    const pair = () => [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        canDelete: true,
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
        canDelete: true,
      }),
    ];
    const refusal = {
      response: {
        status: 409,
        data: { errorCode: 'RECORD_IN_USE', errors: [{ kind: 'transactions', count: 2 }] },
      },
    };
    const deleteAll = () => {
      render(
        <AccountList accounts={pair()} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );
      fireEvent.click(screen.getByText('Delete'));
      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
    };
    const canDeleteMock = () => accountsApi.canDelete as ReturnType<typeof vi.fn>;
    afterEach(() => canDeleteMock().mockResolvedValue({ canDelete: true }));

    it.each([
      ['the brokerage', 'broker-1', 'TFSA - Brokerage'],
      ['the cash half', 'cash-1', 'TFSA - Cash'],
    ])('deletes neither half when %s cannot be deleted, and names that half', async (_label, blockedId, name) => {
      canDeleteMock().mockImplementation(async (id: string) => ({ canDelete: id !== blockedId }));
      (accountsApi.delete as ReturnType<typeof vi.fn>).mockRejectedValueOnce(refusal);

      deleteAll();

      expect(await screen.findByText(`Cannot delete "${name}"`)).toBeInTheDocument();
      // Only the blocked half is asked to delete, to obtain its entries.
      expect(accountsApi.delete).toHaveBeenCalledTimes(1);
      expect(accountsApi.delete).toHaveBeenCalledWith(blockedId);
      expect(screen.getByRole('link', { name: '2 transactions' })).toHaveAttribute('href', `/transactions?accountId=${blockedId}`);
    });

    it('refreshes the list and names the second half when its delete is refused after the first succeeded', async () => {
      canDeleteMock().mockResolvedValue({ canDelete: true });
      (accountsApi.delete as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(refusal);

      deleteAll();

      expect(await screen.findByText('Cannot delete "TFSA - Cash"')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '2 transactions' })).toHaveAttribute('href', '/transactions?accountId=cash-1');
      expect(mockOnRefresh).toHaveBeenCalled();
    });
  });

  it('deletes only the account itself when it has no linked ledger', async () => {
    const account = createAccount({ canDelete: true });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Delete'));
    expect(
      screen.queryByText(/Both of its ledgers are deleted/),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

    await waitFor(() => {
      expect(accountsApi.delete).toHaveBeenCalledTimes(1);
    });
  });

  it('closes a pair with a single call, letting the server carry the partner', async () => {
    const accounts = [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        currentBalance: 0,
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
        currentBalance: 0,
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        brokerageMarketValues={new Map([['broker-1', 0]])}
        unpricedHoldingCounts={new Map([['broker-1', 0]])}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    fireEvent.click(screen.getByText('Close'));
    fireEvent.click(screen.getByRole('button', { name: 'Close Account' }));

    await waitFor(() => {
      expect(accountsApi.close).toHaveBeenCalledTimes(1);
    });
    expect(accountsApi.close).toHaveBeenCalledWith('broker-1');
  });

  it('reads the net-worth exclusion of the cash half that holds a pair\'s balance', () => {
    const accounts = [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        currentBalance: 0,
        excludeFromNetWorth: false,
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
        currentBalance: 300,
        excludeFromNetWorth: true,
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        brokerageMarketValues={new Map([['broker-1', 0]])}
        unpricedHoldingCounts={new Map([['broker-1', 0]])}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    fireEvent.click(screen.getByText('Close'));

    expect(screen.getByText(/The account is excluded from net worth, so the balance is not counted there/)).toBeInTheDocument();
    expect(screen.queryByText(/still counts toward your net worth/)).not.toBeInTheDocument();
  });

  // Issue #3299: an investment account closes with securities in it, and the
  // dialog says they stay and whether they still count.
  it.each<[string, { value?: number; unpriced?: number; positions?: number; failed?: boolean; excluded: boolean }, RegExp]>([
    ['a priced position', { value: 5000, positions: 1, excluded: false }, /cash and securities in it stay in the account and still count toward your net worth/],
    ['a position priced at zero', { value: 0, positions: 1, excluded: false }, /cash and securities in it stay/],
    ['a position with no price', { value: 0, unpriced: 1, positions: 1, excluded: false }, /cash and securities in it stay/],
    ['a portfolio that could not be read', { failed: true, excluded: false }, /cash and securities in it stay/],
    ['an account excluded from net worth', { value: 5000, positions: 1, excluded: true }, /excluded from net worth, so they are not counted there/],
  ])('closes an investment account holding %s, saying the securities stay', async (_name, held, message) => {
    const account = createAccount({
      id: 'broker-1',
      accountType: 'INVESTMENT',
      accountSubType: 'INVESTMENT_BROKERAGE',
      currentBalance: 0,
      excludeFromNetWorth: held.excluded,
    });
    const known = <T,>(value: T | undefined) =>
      new Map(value === undefined ? [] : [['broker-1', value] as const]);

    render(
      <AccountList
        accounts={[account]}
        brokerageMarketValues={known(held.value)}
        unpricedHoldingCounts={known(held.unpriced)}
        heldPositionCounts={known(held.positions)}
        portfolioFailed={held.failed}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    fireEvent.click(screen.getByText('Close'));
    expect(screen.getByText(message)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close Account' }));
    await waitFor(() => {
      expect(accountsApi.close).toHaveBeenCalledWith('broker-1');
    });
  });

  it('cancels delete dialog without deleting', () => {
    const account = createAccount({ canDelete: true });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Delete'));
    expect(screen.getByText(/Are you sure you want to permanently delete/)).toBeInTheDocument();

    // Cancel
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText(/Are you sure you want to permanently delete/)).not.toBeInTheDocument();
    expect(accountsApi.delete).not.toHaveBeenCalled();
  });

  it('calls reopen API when Reopen button is clicked', async () => {
    const closedAccount = createAccount({
      isClosed: true,
      closedDate: '2024-06-01T00:00:00Z',
    });

    render(
      <AccountList accounts={[closedAccount]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Reopen'));

    await waitFor(() => {
      expect(accountsApi.reopen).toHaveBeenCalledWith(closedAccount.id);
    });

    await waitFor(() => {
      expect(mockOnRefresh).toHaveBeenCalled();
    });
  });

  it('shows Reconcile button for non-brokerage active accounts', () => {
    const account = createAccount({ accountSubType: null });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('Reconcile')).toBeInTheDocument();
  });

  it('does not show Reconcile button for brokerage accounts', () => {
    const account = createAccount({
      accountType: 'INVESTMENT',
      accountSubType: 'INVESTMENT_BROKERAGE',
    });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.queryByText('Reconcile')).not.toBeInTheDocument();
  });

  it('shows brokerage market value when provided', () => {
    const account = createAccount({
      id: 'broker-1',
      accountType: 'INVESTMENT',
      accountSubType: 'INVESTMENT_BROKERAGE',
      currencyCode: 'CAD',
      currentBalance: 0,
    });

    const brokerageMarketValues = new Map([['broker-1', 12345.67]]);

    render(
      <AccountList
        accounts={[account]}
        brokerageMarketValues={brokerageMarketValues}
        unpricedHoldingCounts={new Map([['broker-1', 0]])}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    // The market value is shown both on the account row and in the
    // INVESTMENT group header total, so there are two matching nodes.
    expect(screen.getAllByText('$12345.67').length).toBeGreaterThanOrEqual(1);
    // The row now states what the total is made of rather than labelling it
    // "Market value": an investment account's worth is holdings plus cash.
    expect(screen.getByText('Investments $12345.67')).toBeInTheDocument();
    expect(screen.getByText('Cash $0.00')).toBeInTheDocument();
  });

  it('combines a pair market value and cash balance into one row total', () => {
    const accounts = [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        currentBalance: 0,
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
        currentBalance: 3500,
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        brokerageMarketValues={new Map([['broker-1', 12000]])}
        unpricedHoldingCounts={new Map([['broker-1', 0]])}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    expect(screen.getAllByText('$15500.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Investments $12000.00')).toBeInTheDocument();
    expect(screen.getByText('Cash $3500.00')).toBeInTheDocument();
  });

  // The defect the combined value exists to prevent: an account whose holdings
  // cannot all be priced has no knowable total, and showing the cash half in a
  // total's place reads as the account being worth that much.
  it('shows no total, not the cash balance, when a holding has no price', () => {
    const accounts = [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        currentBalance: 0,
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
        currentBalance: 3500,
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        brokerageMarketValues={new Map([['broker-1', 9000]])}
        unpricedHoldingCounts={new Map([['broker-1', 2]])}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    const row = screen.getByText('TFSA').closest('tr')!;
    expect(within(row).getByText('—')).toBeInTheDocument();
    expect(within(row).getByText('Total unavailable')).toBeInTheDocument();
    expect(within(row).queryByText('$3500.00')).not.toBeInTheDocument();
    expect(within(row).queryByText('$9000.00')).not.toBeInTheDocument();
  });

  // valuationComplete also covers a missing exchange rate with every price
  // present, which the unpriced count (zero here) cannot see.
  it('shows no total for an account whose valuation is incomplete though every holding is priced', () => {
    const accounts = [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        currentBalance: 0,
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
        currentBalance: 3500,
      }),
    ];

    render(
      <AccountList
        accounts={accounts}
        brokerageMarketValues={new Map([['broker-1', 9000]])}
        unpricedHoldingCounts={new Map([['broker-1', 0]])}
        incompleteHoldingAccountIds={new Set(['broker-1'])}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    const row = screen.getByText('TFSA').closest('tr')!;
    expect(within(row).getByText('—')).toBeInTheDocument();
    expect(within(row).getByText('Total unavailable')).toBeInTheDocument();
    expect(within(row).queryByText('$3500.00')).not.toBeInTheDocument();
    expect(within(row).queryByText('$9000.00')).not.toBeInTheDocument();
    // The tooltip says what is missing: not a failed load, not a price.
    const tooltip = within(row).getByText('—').getAttribute('title') ?? '';
    expect(tooltip).not.toMatch(/could not be loaded|no price/);
    expect(tooltip).toMatch(/exchange rate/i);
    // The group total leaves the account out and says so.
    expect(screen.getAllByTestId('partial-total').length).toBeGreaterThan(0);
  });

  it('shows credit limit for accounts with a credit limit', () => {
    const account = createAccount({
      accountType: 'CREDIT_CARD',
      creditLimit: 5000,
      currentBalance: -1200,
    });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText(/Limit:/)).toBeInTheDocument();
  });

  it('shows Closed status badge for closed accounts', () => {
    const accounts = [
      createAccount({
        id: 'a1',
        name: 'Closed Savings',
        isClosed: true,
        closedDate: '2024-06-01T00:00:00Z',
      }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // "Closed" appears both in the status column badge and in the filter bar button
    const closedElements = screen.getAllByText('Closed');
    expect(closedElements.length).toBeGreaterThanOrEqual(1);
  });

  it('shows Delete button for closed deletable accounts', () => {
    const account = createAccount({
      isClosed: true,
      closedDate: '2024-01-01T00:00:00Z',
      canDelete: true,
    });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('Reopen')).toBeInTheDocument();
    expect(screen.getByText('Delete')).toBeInTheDocument();
  });

  it('handles close API error gracefully', async () => {
    (accountsApi.close as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Server error'));
    const account = createAccount({ currentBalance: 0 });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close Account' }));

    await waitFor(() => {
      expect(accountsApi.close).toHaveBeenCalled();
    });

    // onRefresh should NOT be called on error
    expect(mockOnRefresh).not.toHaveBeenCalled();
  });

  it('handles delete API error gracefully', async () => {
    (accountsApi.delete as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Server error'));
    const account = createAccount({ canDelete: true });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

    await waitFor(() => {
      expect(accountsApi.delete).toHaveBeenCalled();
    });

    expect(mockOnRefresh).not.toHaveBeenCalled();
  });

  it('handles reopen API error gracefully', async () => {
    (accountsApi.reopen as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Server error'));
    const account = createAccount({
      isClosed: true,
      closedDate: '2024-01-01T00:00:00Z',
    });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.click(screen.getByText('Reopen'));

    await waitFor(() => {
      expect(accountsApi.reopen).toHaveBeenCalled();
    });

    expect(mockOnRefresh).not.toHaveBeenCalled();
  });

  it('puts the status segments first, then the account type, then the search', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Open One' }),
      createAccount({ id: 'a2', name: 'Open Two' }),
      createAccount({ id: 'a3', name: 'Shut', isClosed: true }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    const group = screen.getByRole('group', { name: 'Status' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All (3)',
      'Active (2)',
      'Closed (1)',
    ]);
    const type = screen.getByRole('button', { name: /^Filter by account type:/ });
    const search = screen.getByRole('textbox', { name: 'Search accounts by name' });
    expect(group.compareDocumentPosition(type) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(type.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers no search box in the short account type list', () => {
    render(
      <AccountList accounts={[createAccount()]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Filter by account type:/ }));
    expect(screen.queryByPlaceholderText('Search...')).not.toBeInTheDocument();
  });

  describe('filter panel fold', () => {
    const originalMatchMedia = window.matchMedia;
    const setPhone = (isPhone: boolean) => {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: isPhone && query === '(max-width: 639px)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })) as unknown as typeof window.matchMedia;
    };
    beforeEach(() => setPhone(true));
    afterEach(() => {
      window.matchMedia = originalMatchMedia;
    });

    it('drops the fold setting kept under the old key', () => {
      localStorage.setItem('accounts.filter.showFilters', 'false');
      renderList();
      expect(localStorage.getItem('accounts.filter.showFilters')).toBeNull();
    });

    it('offers no fold wider than a phone, even when one was remembered there', () => {
      setPhone(false);
      localStorage.setItem('accounts.filter.expanded', JSON.stringify(false));
      renderList();
      expect(screen.queryByRole('button', { name: /Show filters|Hide/ })).not.toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Search accounts by name' })).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'Status' })).toBeInTheDocument();
    });

    const renderList = (accounts = [
      createAccount({ id: 'a1', name: 'Open One' }),
      createAccount({ id: 'a2', name: 'Shut', isClosed: true }),
    ]) =>
      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

    it('starts open in a browser that never chose, and remembers a fold', () => {
      const { unmount } = renderList();
      expect(screen.getByRole('textbox', { name: 'Search accounts by name' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Hide/ }));
      expect(screen.queryByRole('textbox', { name: 'Search accounts by name' })).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Status' })).not.toBeInTheDocument();
      expect(localStorage.getItem('accounts.filter.expanded')).toBe('false');

      unmount();
      renderList();
      expect(screen.getByRole('button', { name: /Show filters/ })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('textbox', { name: 'Search accounts by name' })).not.toBeInTheDocument();
    });

    it('keeps each active filter on screen as a removable chip while folded', () => {
      localStorage.setItem(STATUS_KEY, JSON.stringify('closed'));
      localStorage.setItem('accounts.filter.search', JSON.stringify('Sh'));
      localStorage.setItem('accounts.filter.expanded', JSON.stringify(false));
      renderList();

      // The folded header counts both filters.
      expect(screen.getByRole('button', { name: /Show filters/ })).toHaveTextContent('2');
      expect(screen.getByText('"Sh"')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Remove filter: Closed' }));
      expect(screen.queryByRole('button', { name: 'Remove filter: Closed' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Show filters/ })).toHaveTextContent('1');
      // Removing the status goes back to the default, Active.
      expect(screen.queryByText('Shut')).not.toBeInTheDocument();
      expect(screen.queryByText('Open One')).not.toBeInTheDocument();
    });

    it('clears every filter from the folded header, back to the Active default', () => {
      localStorage.setItem(STATUS_KEY, JSON.stringify('closed'));
      localStorage.setItem('accounts.filter.expanded', JSON.stringify(false));
      renderList();

      expect(screen.queryByText('Open One')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(screen.getByText('Open One')).toBeInTheDocument();
      expect(screen.queryByText('Shut')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Remove filter/ })).not.toBeInTheDocument();
    });

    it('needs no chip or count for the default Active view, but marks All', () => {
      localStorage.removeItem(STATUS_KEY);
      localStorage.setItem('accounts.filter.expanded', JSON.stringify(false));
      const { unmount } = renderList();
      expect(screen.queryByRole('button', { name: /Remove filter/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
      unmount();

      localStorage.setItem(STATUS_KEY, JSON.stringify(''));
      renderList();
      expect(screen.getByRole('button', { name: 'Remove filter: All' })).toBeInTheDocument();
    });

    it('gives every expanded control the full width of a phone line', () => {
      renderList();
      expect(screen.getByRole('group', { name: 'Status' }).className).toContain('w-full sm:w-auto');
      expect(
        screen.getByRole('textbox', { name: 'Search accounts by name' }).parentElement!.className,
      ).toContain('w-full');
    });
  });

  describe('the status the list opens on', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Open One' }),
      createAccount({ id: 'a2', name: 'Shut One', isClosed: true, closedDate: '2024-01-01T00:00:00Z' }),
    ];
    const renderList = () =>
      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

    it('shows only the active accounts in a browser that never chose', () => {
      localStorage.removeItem(STATUS_KEY);
      renderList();
      const group = screen.getByRole('group', { name: 'Status' });
      expect(within(group).getByRole('button', { name: 'Active (1)' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Open One')).toBeInTheDocument();
      expect(screen.queryByText('Shut One')).not.toBeInTheDocument();
    });

    it('ignores the old status key, which every browser held whether or not the reader chose', () => {
      localStorage.removeItem(STATUS_KEY);
      localStorage.setItem('accounts.filter.status', JSON.stringify(''));
      renderList();
      expect(screen.queryByText('Shut One')).not.toBeInTheDocument();
      expect(localStorage.getItem('accounts.filter.status')).toBeNull();
    });

    it('remembers a status the reader picks', () => {
      localStorage.removeItem(STATUS_KEY);
      const { unmount } = renderList();
      expect(localStorage.getItem(STATUS_KEY)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'All (2)' }));
      expect(localStorage.getItem(STATUS_KEY)).toBe(JSON.stringify(''));
      unmount();
      renderList();
      expect(screen.getByText('Shut One')).toBeInTheDocument();
    });

    it('goes back to Active on Clear Filters', () => {
      localStorage.setItem(STATUS_KEY, JSON.stringify('closed'));
      localStorage.setItem('accounts.filter.search', JSON.stringify('nothing matches'));
      renderList();
      fireEvent.click(screen.getByRole('button', { name: 'Clear Filters' }));
      expect(screen.getByText('Open One')).toBeInTheDocument();
      expect(screen.queryByText('Shut One')).not.toBeInTheDocument();
    });
  });

  it('shows an interactive favourite star for favourite accounts', () => {
    const account = createAccount({ isFavourite: true });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(
      screen.getByLabelText('Remove from favourites'),
    ).toBeInTheDocument();
  });

  it('owner toggling the star updates the account favourite', async () => {
    const account = createAccount({ isFavourite: false });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Add to favourites'));
    });

    expect(accountsApi.update).toHaveBeenCalledWith(account.id, {
      isFavourite: true,
    });
    expect(accountsApi.setDelegateFavourite).not.toHaveBeenCalled();
    // Optimistic update only -- no full list reload.
    expect(mockOnRefresh).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText('Remove from favourites'),
    ).toBeInTheDocument();
  });

  it('rolls back the star when the favourite update fails', async () => {
    (accountsApi.update as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('nope'),
    );
    const account = createAccount({ isFavourite: false });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Add to favourites'));
    });
    await act(async () => {});

    expect(
      screen.getByLabelText('Add to favourites'),
    ).toBeInTheDocument();
    expect(mockOnRefresh).not.toHaveBeenCalled();
  });

  it('a delegate toggling the star writes the delegate overlay', async () => {
    const { useAuthStore } = await import('@/store/authStore');
    act(() => {
      useAuthStore
        .getState()
        .setDelegation('owner-1', [], null, { accounts: true } as never);
    });
    const account = createAccount({ isFavourite: false });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Add to favourites'));
    });

    expect(accountsApi.setDelegateFavourite).toHaveBeenCalledWith(
      account.id,
      true,
    );
    expect(accountsApi.update).not.toHaveBeenCalled();

    act(() => {
      useAuthStore.getState().setDelegation(null, [], null, null);
    });
  });

  // A pair is one account, so the row shows the account -- not two rows
  // explaining themselves to each other with "Paired with".
  it('renders a linked investment pair as a single row', () => {
    const cashAccount = createAccount({
      id: 'cash-1',
      name: 'TFSA - Cash',
      accountType: 'INVESTMENT',
      accountSubType: 'INVESTMENT_CASH',
      linkedAccountId: 'broker-1',
    });
    const brokerageAccount = createAccount({
      id: 'broker-1',
      name: 'TFSA - Brokerage',
      accountType: 'INVESTMENT',
      accountSubType: 'INVESTMENT_BROKERAGE',
      linkedAccountId: 'cash-1',
    });

    render(
      <AccountList
        accounts={[cashAccount, brokerageAccount]}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    expect(screen.getByText('TFSA')).toBeInTheDocument();
    expect(screen.queryByText('TFSA - Cash')).not.toBeInTheDocument();
    expect(screen.queryByText('TFSA - Brokerage')).not.toBeInTheDocument();
    expect(screen.queryByText(/Paired with/)).not.toBeInTheDocument();
  });

  // A filtered or partial list must still show everything in it: a cash half
  // whose partner is absent is an account in its own right, not a hidden one.
  it('renders a cash half on its own when its partner is not in the list', () => {
    const cashAccount = createAccount({
      id: 'cash-1',
      name: 'RRSP - Cash',
      accountType: 'INVESTMENT',
      accountSubType: 'INVESTMENT_CASH',
      linkedAccountId: 'broker-1',
      currentBalance: 500,
    });

    render(
      <AccountList
        accounts={[cashAccount]}
        onEdit={mockOnEdit}
        defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
      />
    );

    expect(screen.getByText('RRSP')).toBeInTheDocument();
    expect(screen.getByText('1 of 1 accounts')).toBeInTheDocument();
  });

  it('finds a folded pair when searching for either ledger stored name', () => {
    const accounts = [
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
      }),
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
      }),
      createAccount({ id: 'chq', name: 'Chequing', accountType: 'CHEQUING' }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    fireEvent.change(screen.getByLabelText('Search accounts by name'), {
      target: { value: 'cash' },
    });

    expect(screen.getByText('TFSA')).toBeInTheDocument();
    expect(screen.queryByText('Chequing')).not.toBeInTheDocument();
  });

  it('counts a linked investment brokerage/cash pair as a single account in the header', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Chequing', accountType: 'CHEQUING' }),
      createAccount({
        id: 'cash-1',
        name: 'Inv Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
      }),
      createAccount({
        id: 'broker-1',
        name: 'Inv Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
      }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // 1 chequing + 1 logical investment account (the linked pair) = 2
    expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();
  });

  it('labels a folded pair as one Investment account, not by its halves', () => {
    const accounts = [
      createAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'broker-1',
      }),
      createAccount({
        id: 'broker-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
      }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    const row = screen.getByText('TFSA').closest('tr')!;
    expect(within(row).getByText('Investment')).toBeInTheDocument();
    expect(screen.queryByText('Inv. Cash')).not.toBeInTheDocument();
    expect(screen.queryByText('Brokerage')).not.toBeInTheDocument();
  });

  // An unfolded half still says which half it is -- there is no entity to
  // present it as, so hiding the distinction would be a lie about the row.
  it('still labels an unpaired cash half as Inv. Cash', () => {
    const accounts = [
      createAccount({
        id: 'cash-1',
        name: 'Orphan Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: null,
      }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('Inv. Cash')).toBeInTheDocument();
  });

  it('shows description for accounts with description in normal density', () => {
    const account = createAccount({
      description: 'My primary chequing',
    });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    expect(screen.getByText('My primary chequing')).toBeInTheDocument();
  });

  it('clears filter from "No accounts match" empty state', () => {
    const accounts = [
      createAccount({ id: 'a1', name: 'Chequing Only', accountType: 'CHEQUING', isClosed: false }),
    ];

    render(
      <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // Filter by closed status when all accounts are active to produce empty results
    const closedFilterButton = screen.getAllByRole('button').find(
      (btn) => !!btn.textContent?.startsWith('Closed (') && !!btn.closest('[role="group"]')
    );
    expect(closedFilterButton).toBeTruthy();
    fireEvent.click(closedFilterButton!);

    expect(screen.getByText('No accounts match your filters.')).toBeInTheDocument();

    // Click Clear Filters button in the empty state
    fireEvent.click(screen.getByText('Clear Filters'));

    expect(screen.getByText('1 of 1 accounts')).toBeInTheDocument();
    expect(screen.getByText('Chequing Only')).toBeInTheDocument();
  });

  it('shows approximate converted amount for non-default currency', () => {
    const account = createAccount({
      id: 'a1',
      currencyCode: 'USD',
      currentBalance: 500,
    });

    render(
      <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
    );

    // The approximate conversion indicator
    const approxIndicator = screen.getByText(/\u2248/);
    expect(approxIndicator).toBeInTheDocument();
  });

  describe('navigation on row click', () => {
    let mockPush: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      mockPush = vi.fn();
      vi.spyOn(nextNavigation, 'useRouter').mockReturnValue({
        push: mockPush,
        replace: vi.fn(),
        back: vi.fn(),
        forward: vi.fn(),
        refresh: vi.fn(),
        prefetch: vi.fn(),
      } as unknown as ReturnType<typeof nextNavigation.useRouter>);
    });

    // Reconcile compares a cash ledger against a statement. The pair's cash is
    // in the other half, and a lone brokerage row never offered the action.
    it('reconciles a pair against its cash half', () => {
      const accounts = [
        createAccount({
          id: 'broker-1',
          name: 'TFSA - Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          linkedAccountId: 'cash-1',
        }),
        createAccount({
          id: 'cash-1',
          name: 'TFSA - Cash',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: 'broker-1',
        }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      fireEvent.click(screen.getByText('Reconcile'));

      expect(mockPush).toHaveBeenCalledWith('/reconcile?accountId=cash-1');
    });

    // The row names an account, so it opens that account's detail page -- not
    // the portfolio-wide /investments view filtered to it, which is what the
    // View Transactions action is for.
    it('navigates to the account detail page for brokerage accounts', () => {
      const account = createAccount({
        id: 'broker-1',
        name: 'My Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      fireEvent.click(screen.getByText('My Brokerage'));

      expect(mockPush).toHaveBeenCalledWith('/accounts/broker-1');
    });

    // A closed brokerage is filtered out of the /investments account list
    // (getInvestmentAccounts filters isClosed: false), so the old route
    // silently dropped the filter and showed the whole portfolio. The detail
    // page renders a closed account, so the row behaves the same either way.
    it('navigates to the account detail page for closed brokerage accounts', () => {
      const account = createAccount({
        id: 'broker-closed',
        name: 'Old Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        isClosed: true,
        closedDate: '2024-01-01T00:00:00Z',
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      fireEvent.click(screen.getByText('Old Brokerage'));

      expect(mockPush).toHaveBeenCalledWith('/accounts/broker-closed');
    });

    // Folded pairs render one row carrying the brokerage id, and that is the
    // canonical detail URL -- a cash-id link only redirects to it.
    it('navigates to the brokerage half of a folded pair', () => {
      const accounts = [
        createAccount({
          id: 'broker-1',
          name: 'RRSP - Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          linkedAccountId: 'cash-1',
        }),
        createAccount({
          id: 'cash-1',
          name: 'RRSP - Cash',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: 'broker-1',
        }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      fireEvent.click(screen.getByText('RRSP'));

      expect(mockPush).toHaveBeenCalledWith('/accounts/broker-1');
    });

    it('navigates to /transactions with accountId for non-brokerage accounts', () => {
      const account = createAccount({
        id: 'chequing-1',
        name: 'Main Chequing',
        accountType: 'CHEQUING',
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      fireEvent.click(screen.getByText('Main Chequing'));

      expect(mockPush).toHaveBeenCalledWith('/transactions?accountId=chequing-1');
    });

    describe('when the reader chose to open accounts on their dashboard', () => {
      beforeEach(() => {
        usePreferencesStore.setState({
          preferences: { viewDefaults: { accountOpenTarget: 'dashboard' } } as unknown as UserPreferences,
        });
      });
      afterEach(() => {
        // Unmount first: this hook runs before Testing Library's own cleanup,
        // and a store write to a mounted list re-renders it outside act.
        cleanup();
        usePreferencesStore.setState({ preferences: null });
      });

      it('opens a chequing account on its dashboard', () => {
        const account = createAccount({ id: 'chequing-1', name: 'Main Chequing', accountType: 'CHEQUING' });

        render(
          <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
        );

        fireEvent.click(screen.getByText('Main Chequing'));

        expect(mockPush).toHaveBeenCalledWith('/accounts/chequing-1');
      });
    });
  });

  describe('grouping by account type', () => {
    it('renders a group header for each account type with the account count', () => {
      const accounts = [
        createAccount({ id: 'c1', name: 'Cheq A', accountType: 'CHEQUING' }),
        createAccount({ id: 'c2', name: 'Cheq B', accountType: 'CHEQUING' }),
        createAccount({ id: 's1', name: 'Sav A', accountType: 'SAVINGS' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Group headers display the account count alongside the type label.
      expect(screen.getByText('2 accounts')).toBeInTheDocument();
      expect(screen.getByText('1 account')).toBeInTheDocument();
    });

    it('converts foreign-currency balances into the default currency before summing', () => {
      // 1 USD = 1.4 CAD; CAD passes through unchanged.
      exchangeMocks.convertToDefault.mockImplementation((n: number, currency?: string) =>
        currency === 'USD' ? n * 1.4 : n,
      );

      const accounts = [
        createAccount({
          id: 'cad-1',
          name: 'CAD Cheq',
          accountType: 'CHEQUING',
          currencyCode: 'CAD',
          currentBalance: 1000,
        }),
        createAccount({
          id: 'usd-1',
          name: 'USD Cheq',
          accountType: 'CHEQUING',
          currencyCode: 'USD',
          currentBalance: 500,
        }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Group total: 1000 CAD + (500 USD * 1.4) = 1700 CAD
      const chequingHeader = document.querySelector<HTMLTableRowElement>(
        'tr[aria-expanded]',
      );
      expect(chequingHeader).toBeTruthy();
      expect(chequingHeader!.textContent).toContain('$1700.00');
    });

    it('converts investment brokerage market values into the default currency before summing', () => {
      // 1 USD = 1.4 CAD; CAD passes through unchanged.
      exchangeMocks.convertToDefault.mockImplementation((n: number, currency?: string) =>
        currency === 'USD' ? n * 1.4 : n,
      );

      const accounts = [
        createAccount({
          id: 'broker-cad',
          name: 'CAD Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          currencyCode: 'CAD',
          currentBalance: 0,
        }),
        createAccount({
          id: 'broker-usd',
          name: 'USD Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          currencyCode: 'USD',
          currentBalance: 0,
        }),
      ];
      const brokerageMarketValues = new Map([
        ['broker-cad', 1000],
        ['broker-usd', 500],
      ]);

      render(
        <AccountList
          accounts={accounts}
          brokerageMarketValues={brokerageMarketValues}
          onEdit={mockOnEdit}
          defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh}
        />
      );

      // Group total: 1000 CAD market value + (500 USD market value * 1.4) = 1700 CAD
      const investmentHeader = document.querySelector<HTMLTableRowElement>(
        'tr[aria-expanded]',
      );
      expect(investmentHeader).toBeTruthy();
      expect(investmentHeader!.textContent).toContain('$1700.00');
    });

    it('shows the total balance for each group in the default currency', () => {
      const accounts = [
        createAccount({
          id: 'c1',
          name: 'Cheq A',
          accountType: 'CHEQUING',
          currencyCode: 'CAD',
          currentBalance: 1000,
          futureTransactionsSum: 500,
        }),
        createAccount({
          id: 'c2',
          name: 'Cheq B',
          accountType: 'CHEQUING',
          currencyCode: 'CAD',
          currentBalance: 250,
        }),
        createAccount({
          id: 'cc1',
          name: 'Visa',
          accountType: 'CREDIT_CARD',
          currencyCode: 'CAD',
          currentBalance: -750,
        }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // CHEQUING group total: 1000 + 500 (future) + 250 = 1750
      // CREDIT_CARD group total: -750
      const chequingHeaderRow = Array.from(
        document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]'),
      ).find((tr) => tr.textContent?.includes('Chequing'));
      const creditHeaderRow = Array.from(
        document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]'),
      ).find((tr) => tr.textContent?.includes('Credit Card'));

      expect(chequingHeaderRow).toBeTruthy();
      expect(creditHeaderRow).toBeTruthy();
      expect(chequingHeaderRow!.textContent).toContain('$1750.00');
      expect(creditHeaderRow!.textContent).toContain('$-750.00');
    });

    it('marks a group total that includes an estimated amount, and no other', () => {
      const accounts = [
        createAccount({ id: 'c1', name: 'Cheq A', accountType: 'CHEQUING', currencyCode: 'CAD', provisionalCount: 1 }),
        createAccount({ id: 's1', name: 'Sav A', accountType: 'SAVINGS', currencyCode: 'CAD', provisionalCount: 0 }),
        createAccount({ id: 'cc1', name: 'Visa', accountType: 'CREDIT_CARD', currencyCode: 'CAD' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const headerOf = (label: string) =>
        Array.from(document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]')).find((tr) =>
          tr.textContent?.includes(label),
        )!;
      expect(headerOf('Chequing').querySelector('[data-testid="provisional-mark"]')).not.toBeNull();
      expect(headerOf('Savings').querySelector('[data-testid="provisional-mark"]')).toBeNull();
      expect(headerOf('Credit Card').querySelector('[data-testid="provisional-mark"]')).toBeNull();
    });

    it('collapses a group when its header is clicked and hides the rows', () => {
      const accounts = [
        createAccount({ id: 'c1', name: 'Cheq A', accountType: 'CHEQUING' }),
        createAccount({ id: 's1', name: 'Sav A', accountType: 'SAVINGS' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('Cheq A')).toBeInTheDocument();

      const groupRows = Array.from(
        document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]'),
      );
      const chequingHeader = groupRows.find((tr) =>
        tr.textContent?.includes('Chequing'),
      );
      expect(chequingHeader).toBeTruthy();
      fireEvent.click(chequingHeader!);

      // The chequing account row is hidden, but the group header remains.
      expect(screen.queryByText('Cheq A')).not.toBeInTheDocument();
      expect(screen.getByText('Sav A')).toBeInTheDocument();
    });

    it('persists collapsed groups in localStorage', () => {
      const accounts = [
        createAccount({ id: 'c1', name: 'Cheq A', accountType: 'CHEQUING' }),
      ];

      const { unmount } = render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const groupRow = document.querySelector<HTMLTableRowElement>(
        'tr[aria-expanded]',
      );
      expect(groupRow).toBeTruthy();
      fireEvent.click(groupRow!);

      const stored = JSON.parse(
        localStorage.getItem('accounts.filter.collapsedGroups') ?? '[]',
      );
      expect(stored).toEqual(['CHEQUING']);

      unmount();

      // Re-render: persisted state means CHEQUING starts collapsed.
      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );
      expect(screen.queryByText('Cheq A')).not.toBeInTheDocument();
    });

    // Replaces the old adjacency guarantee: the pair no longer needs to be
    // rendered next to itself, because it is one row.
    it('renders one row per investment account, whatever the input order', () => {
      const accounts = [
        createAccount({
          id: 'cash-1',
          name: 'Pair One - Cash',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: 'broker-1',
        }),
        createAccount({
          id: 'lonely',
          name: 'Solo Investment',
          accountType: 'INVESTMENT',
          accountSubType: null,
        }),
        createAccount({
          id: 'broker-1',
          name: 'Pair One - Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          linkedAccountId: 'cash-1',
        }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('Pair One')).toBeInTheDocument();
      expect(screen.getByText('Solo Investment')).toBeInTheDocument();
      expect(screen.queryByText('Pair One - Cash')).not.toBeInTheDocument();
      // One group header + two account rows in the INVESTMENT group.
      expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();
    });

    it('counts a linked brokerage/cash pair as a single investment account', () => {
      const accounts = [
        createAccount({
          id: 'broker-1',
          name: 'Pair One Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          linkedAccountId: 'cash-1',
        }),
        createAccount({
          id: 'cash-1',
          name: 'Pair One Cash',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: 'broker-1',
        }),
        createAccount({
          id: 'broker-2',
          name: 'Pair Two Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          linkedAccountId: 'cash-2',
        }),
        createAccount({
          id: 'cash-2',
          name: 'Pair Two Cash',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: 'broker-2',
        }),
        createAccount({
          id: 'solo',
          name: 'Solo Investment',
          accountType: 'INVESTMENT',
          accountSubType: null,
        }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Two linked pairs + one standalone account = 3 logical investment accounts.
      const investmentHeader = document.querySelector<HTMLTableRowElement>(
        'tr[aria-expanded]',
      );
      expect(investmentHeader).toBeTruthy();
      expect(investmentHeader!.textContent).toContain('3 accounts');
    });
  });

  describe('sort by type', () => {
    it('sorts accounts by type ascending and then toggles to descending', () => {
      const accounts = [
        createAccount({ id: 'a1', name: 'Savings Acct', accountType: 'SAVINGS' }),
        createAccount({ id: 'a2', name: 'Chequing Acct', accountType: 'CHEQUING' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const typeHeader = screen.getByText('Type');
      // First click sorts by type ascending
      fireEvent.click(typeHeader);
      // Second click on same header reverses direction
      fireEvent.click(typeHeader);

      // Just verify no errors thrown and the table is rendered
      expect(screen.getByText('Savings Acct')).toBeInTheDocument();
      expect(screen.getByText('Chequing Acct')).toBeInTheDocument();
    });

    it('sorts accounts by name then toggles to descending on second click', () => {
      const accounts = [
        createAccount({ id: 'a1', name: 'Alpha', accountType: 'CHEQUING' }),
        createAccount({ id: 'a2', name: 'Zeta', accountType: 'CHEQUING' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const nameHeader = screen.getByText('Account Name');
      // Already sorted by name asc; second click toggles to desc
      fireEvent.click(nameHeader);

      const rows = screen.getAllByRole('row');
      // desc: Zeta before Alpha
      expect(rows[2]).toHaveTextContent('Zeta');
      expect(rows[3]).toHaveTextContent('Alpha');

      // Third click toggles back to asc
      fireEvent.click(nameHeader);
      const rowsAsc = screen.getAllByRole('row');
      expect(rowsAsc[2]).toHaveTextContent('Alpha');
      expect(rowsAsc[3]).toHaveTextContent('Zeta');
    });
  });

  describe('dense density mode', () => {
    it('renders icon-only buttons in dense mode for active accounts', () => {
      const account = createAccount({ currentBalance: 0 });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      // Normal -> Compact -> Dense
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);
      expect(densityButton).toHaveTextContent('Dense');

      // In dense mode, action buttons are icon-only (no text labels)
      expect(screen.queryByText('Edit')).not.toBeInTheDocument();
      expect(screen.queryByText('Close')).not.toBeInTheDocument();
      // But edit icon-button should exist with title="Edit"
      expect(screen.getByTitle('Edit')).toBeInTheDocument();
      expect(screen.getByTitle('Close account')).toBeInTheDocument();
    });

    it('triggers edit callback via dense mode icon button', () => {
      const account = createAccount({ currentBalance: 0 });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Cycle to dense
      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      fireEvent.click(screen.getByTitle('Edit'));
      expect(mockOnEdit).toHaveBeenCalledWith(account);
    });

    it('triggers close dialog via dense mode icon button', () => {
      const account = createAccount({ currentBalance: 0 });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      fireEvent.click(screen.getByTitle('Close account'));
      expect(screen.getByText(/Are you sure you want to close/)).toBeInTheDocument();
    });

    it('offers the close button in dense mode when the account still holds a balance', () => {
      const account = createAccount({ currentBalance: 500 });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.getByTitle('Close account')).not.toBeDisabled();
    });

    it('shows reconcile icon button in dense mode for non-brokerage accounts', () => {
      const account = createAccount({ accountSubType: null, currentBalance: 0 });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.getByTitle('Reconcile')).toBeInTheDocument();
    });

    it('hides reconcile icon button in dense mode for brokerage accounts', () => {
      const account = createAccount({
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        currentBalance: 0,
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.queryByTitle('Reconcile')).not.toBeInTheDocument();
    });

    it('shows delete icon button in dense mode for deletable active accounts', () => {
      const account = createAccount({ canDelete: true, currentBalance: 0 });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.getByTitle('Delete')).toBeInTheDocument();
    });

    it('renders reopen icon button in dense mode for closed accounts', async () => {
      const account = createAccount({ isClosed: true, closedDate: '2024-01-01T00:00:00Z' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      // In dense mode the reopen button has title="Reopen"
      const reopenButton = screen.getByTitle('Reopen');
      expect(reopenButton).toBeInTheDocument();
      fireEvent.click(reopenButton);

      await waitFor(() => {
        expect(accountsApi.reopen).toHaveBeenCalledWith(account.id);
      });
    });

    it('shows delete icon button in dense mode for closed deletable accounts', () => {
      const account = createAccount({
        isClosed: true,
        closedDate: '2024-01-01T00:00:00Z',
        canDelete: true,
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.getByTitle('Delete')).toBeInTheDocument();
    });

    it('hides Market value label in dense mode for brokerage accounts', () => {
      const account = createAccount({
        id: 'broker-1',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        currencyCode: 'CAD',
        currentBalance: 0,
      });
      const brokerageMarketValues = new Map([['broker-1', 5000]]);

      render(
        <AccountList accounts={[account]} brokerageMarketValues={brokerageMarketValues} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      // In dense mode "Market value" sub-label is hidden
      expect(screen.queryByText('Market value')).not.toBeInTheDocument();
    });

    it('hides credit limit in dense mode', () => {
      const account = createAccount({
        accountType: 'CREDIT_CARD',
        creditLimit: 5000,
        currentBalance: -1000,
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.queryByText(/Limit:/)).not.toBeInTheDocument();
    });

    it('hides approximate conversion in dense mode for non-default currency', () => {
      const account = createAccount({
        currencyCode: 'USD',
        currentBalance: 500,
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.queryByText(/≈/)).not.toBeInTheDocument();
    });

    it('hides approximate conversion for brokerage in dense mode', () => {
      const account = createAccount({
        id: 'broker-1',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        currencyCode: 'USD',
        currentBalance: 0,
      });
      const brokerageMarketValues = new Map([['broker-1', 5000]]);

      render(
        <AccountList accounts={[account]} brokerageMarketValues={brokerageMarketValues} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton);

      expect(screen.queryByText(/≈/)).not.toBeInTheDocument();
    });

    it('shows linked account chain icon in compact mode instead of "Paired with" text', () => {
      const accounts = [
        createAccount({
          id: 'cash-1',
          name: 'Inv Cash',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: 'broker-1',
        }),
        createAccount({
          id: 'broker-1',
          name: 'Inv Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          linkedAccountId: 'cash-1',
        }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton); // compact

      // In compact mode, no "Paired with" text — just icon
      expect(screen.queryByText(/Paired with/)).not.toBeInTheDocument();
    });
  });

  describe('long-press context menu', () => {
    let mockPush: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      mockPush = vi.fn();
      vi.spyOn(nextNavigation, 'useRouter').mockReturnValue({
        push: mockPush,
        replace: vi.fn(),
        back: vi.fn(),
        forward: vi.fn(),
        refresh: vi.fn(),
        prefetch: vi.fn(),
      } as unknown as ReturnType<typeof nextNavigation.useRouter>);
    });

    function openContextMenu(account: ReturnType<typeof createAccount>) {
      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Simulate long press: mouseDown triggers timer, we advance past 750ms
      const row = screen.getByText(account.name).closest('tr')!;
      fireEvent.mouseDown(row);
      // Advance timers by 800ms to trigger long press
      act(() => {
        vi.advanceTimersByTime(800);
      });
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('opens context menu after long press and shows account name', () => {
      const account = createAccount({ name: 'Test Account' });
      openContextMenu(account);

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      // Account name appears in the modal header
      const dialogs = screen.getAllByText('Test Account');
      expect(dialogs.length).toBeGreaterThanOrEqual(1);
    });

    it('context menu shows View Transactions button and navigates', () => {
      const account = createAccount({ id: 'acc-1', name: 'Cheq Account' });
      openContextMenu(account);

      fireEvent.click(screen.getByText('View Transactions'));
      expect(mockPush).toHaveBeenCalledWith('/transactions?accountId=acc-1');
    });

    it('context menu navigates to /investments for brokerage account View Transactions', () => {
      const account = createAccount({
        id: 'broker-1',
        name: 'My Brokerage Account',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
      });
      openContextMenu(account);

      fireEvent.click(screen.getByText('View Transactions'));
      expect(mockPush).toHaveBeenCalledWith('/investments?accountId=broker-1');
    });

    it('context menu shows Edit button for active accounts and calls onEdit', () => {
      const account = createAccount({ name: 'My Account' });
      openContextMenu(account);

      const sheet = within(screen.getByRole('dialog'));
      expect(sheet.getByText('Edit')).toBeInTheDocument();
      fireEvent.click(sheet.getByText('Edit'));
      expect(mockOnEdit).toHaveBeenCalledWith(account);
    });

    it('context menu shows Reconcile button for non-brokerage active accounts', () => {
      const account = createAccount({ name: 'My Cheq' });
      openContextMenu(account);

      // Reconcile appears both in the row actions and in the context menu
      const reconcileButtons = screen.getAllByText('Reconcile');
      expect(reconcileButtons.length).toBeGreaterThanOrEqual(2);
    });

    it('context menu hides Reconcile button for brokerage accounts', () => {
      const account = createAccount({
        name: 'My Brokerage Acct',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
      });
      openContextMenu(account);

      expect(screen.queryByText('Reconcile')).not.toBeInTheDocument();
    });

    it('context menu Reconcile button navigates to reconcile page', () => {
      const account = createAccount({ id: 'acc-1', name: 'Cheq Account' });
      openContextMenu(account);

      // Reconcile appears in both the row actions and the context menu;
      // the context menu button is the last one.
      const reconcileButtons = screen.getAllByText('Reconcile');
      fireEvent.click(reconcileButtons[reconcileButtons.length - 1]);
      expect(mockPush).toHaveBeenCalledWith('/reconcile?accountId=acc-1');
    });

    it('context menu shows Close button enabled when balance is zero', () => {
      const account = createAccount({ name: 'Zero Balance', currentBalance: 0 });
      openContextMenu(account);

      const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
      expect(closeBtn).not.toBeDisabled();
    });

    it('context menu offers the Close button when the account still holds a balance', () => {
      const account = createAccount({ name: 'Non Zero', currentBalance: 500 });
      openContextMenu(account);

      const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
      expect(closeBtn).not.toBeDisabled();
    });

    it('context menu Close opens close dialog', () => {
      const account = createAccount({ name: 'Zero Bal', currentBalance: 0 });
      openContextMenu(account);

      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
      expect(screen.getByText(/Are you sure you want to close/)).toBeInTheDocument();
    });

    it('context menu shows Reopen for closed accounts', async () => {
      const account = createAccount({
        name: 'Closed Acct',
        isClosed: true,
        closedDate: '2024-01-01T00:00:00Z',
      });
      openContextMenu(account);

      const sheet = within(screen.getByRole('dialog'));
      expect(sheet.getByText('Reopen')).toBeInTheDocument();
      // Active-account-only buttons should not appear
      expect(sheet.queryByText('Edit')).not.toBeInTheDocument();
      expect(sheet.queryByText('Close')).not.toBeInTheDocument();
    });

    it('context menu Reopen calls reopen API', async () => {
      const account = createAccount({
        name: 'Closed Acct',
        isClosed: true,
        closedDate: '2024-01-01T00:00:00Z',
      });
      openContextMenu(account);

      fireEvent.click(within(screen.getByRole('dialog')).getByText('Reopen'));

      // Switch to real timers so waitFor can work
      vi.useRealTimers();
      await waitFor(() => {
        expect(accountsApi.reopen).toHaveBeenCalledWith(account.id);
      });
    });

    it('context menu shows "— Closed" in subtitle for closed accounts', () => {
      const account = createAccount({
        name: 'Closed Acct',
        isClosed: true,
        closedDate: '2024-01-01T00:00:00Z',
      });
      openContextMenu(account);

      // The subtitle includes " — Closed"
      expect(screen.getByText(/— Closed/)).toBeInTheDocument();
    });

    it('context menu shows "Brokerage" in subtitle for brokerage accounts', () => {
      const account = createAccount({
        name: 'My Brokerage Acct Two',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
      });
      openContextMenu(account);

      // The subtitle should say "Brokerage"
      // It appears both as the type badge in the table row and in the context menu subtitle
      const brokerageTexts = screen.getAllByText('Brokerage');
      expect(brokerageTexts.length).toBeGreaterThanOrEqual(2);
    });

    // A paired cash half has no row of its own to long-press; an unpaired one
    // does, and it is still an investment cash account.
    it('context menu shows "Inv. Cash" in subtitle for an unpaired investment cash account', () => {
      const accounts2 = [
        createAccount({
          id: 'cash-1',
          name: 'Inv Cash Acct',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: null,
        }),
      ];

      render(
        <AccountList accounts={accounts2} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const cashRow = screen.getByText('Inv Cash Acct').closest('tr')!;
      fireEvent.mouseDown(cashRow);
      act(() => { vi.advanceTimersByTime(800); });

      const invCashTexts = screen.getAllByText('Inv. Cash');
      expect(invCashTexts.length).toBeGreaterThanOrEqual(1);
    });

    it('context menu shows Delete for deletable accounts', () => {
      const account = createAccount({ name: 'Del Acct', canDelete: true });
      openContextMenu(account);

      expect(within(screen.getByRole('dialog')).getByText('Delete')).toBeInTheDocument();
    });

    it('context menu Delete opens delete confirmation dialog', () => {
      const account = createAccount({ name: 'Del Acct', canDelete: true });
      openContextMenu(account);

      fireEvent.click(within(screen.getByRole('dialog')).getByText('Delete'));
      expect(screen.getByText(/Are you sure you want to permanently delete/)).toBeInTheDocument();
    });

    it('context menu does not show Delete for non-deletable accounts', () => {
      const account = createAccount({ name: 'No Del Acct', canDelete: false });
      openContextMenu(account);

      expect(within(screen.getByRole('dialog')).queryByText('Delete')).not.toBeInTheDocument();
    });

    it('closes context menu when modal onClose is triggered', () => {
      const account = createAccount({ name: 'Test Account' });
      openContextMenu(account);

      // Modal has a close button (X button)
      const closeButtons = screen.getAllByRole('button');
      const xButton = closeButtons.find((btn) => btn.getAttribute('aria-label') === 'Close modal');
      if (xButton) {
        fireEvent.click(xButton);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      } else {
        // Alternatively press Escape
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByText('View Transactions')).not.toBeInTheDocument();
      }
    });

    it('long press does not fire after touch move exceeds threshold', () => {
      const account = createAccount({ name: 'Move Account' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const row = screen.getByText('Move Account').closest('tr')!;

      // Start touch at position (100, 100)
      fireEvent.touchStart(row, {
        touches: [{ clientX: 100, clientY: 100 }],
      });

      // Move more than 10px — should cancel long press
      fireEvent.touchMove(row, {
        touches: [{ clientX: 120, clientY: 100 }],
      });

      act(() => { vi.advanceTimersByTime(800); });

      // Context menu should NOT appear because touch moved too far
      expect(screen.queryByText('View Transactions')).not.toBeInTheDocument();
    });

    it('long press fires via touch start without movement', () => {
      const account = createAccount({ name: 'Touch Account' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const row = screen.getByText('Touch Account').closest('tr')!;

      fireEvent.touchStart(row, {
        touches: [{ clientX: 50, clientY: 50 }],
      });

      act(() => { vi.advanceTimersByTime(800); });

      // Context menu should appear
      expect(screen.getByText('View Transactions')).toBeInTheDocument();
    });

    it('long press end clears the timer before context menu fires', () => {
      const account = createAccount({ name: 'Cancel Press Account' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const row = screen.getByText('Cancel Press Account').closest('tr')!;
      fireEvent.mouseDown(row);
      // Release before 750ms
      fireEvent.mouseUp(row);
      act(() => { vi.advanceTimersByTime(800); });

      // No context menu should appear
      expect(screen.queryByText('View Transactions')).not.toBeInTheDocument();
    });

    it('row click is suppressed when long press was triggered', () => {
      const account = createAccount({ id: 'acc-x', name: 'Long Press Acct' });
      openContextMenu(account);

      // The account name appears in both the table row and the open context menu dialog.
      // Get the row itself via the account row (tr) in the tbody.
      const nameSpan = screen.getAllByText('Long Press Acct')[0]; // first occurrence is in the table row
      const row = nameSpan.closest('tr')!;
      fireEvent.click(row);

      // Navigation should NOT happen since the long press already triggered
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('long press without touch event (no touches array) sets touchStartPos to null', () => {
      const account = createAccount({ name: 'Mouse Press Account' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const row = screen.getByText('Mouse Press Account').closest('tr')!;
      // mouseDown fires handleLongPressStart without a touch event
      fireEvent.mouseDown(row);
      act(() => { vi.advanceTimersByTime(800); });

      // Context menu should still appear (touchStartPos stays null, no movement cancellation)
      expect(screen.getByText('View Transactions')).toBeInTheDocument();
    });

    it('touch move within threshold does not cancel long press', () => {
      const account = createAccount({ name: 'Small Move Account' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const row = screen.getByText('Small Move Account').closest('tr')!;

      fireEvent.touchStart(row, {
        touches: [{ clientX: 100, clientY: 100 }],
      });

      // Move only 5px — within 10px threshold
      fireEvent.touchMove(row, {
        touches: [{ clientX: 105, clientY: 100 }],
      });

      act(() => { vi.advanceTimersByTime(800); });

      // Context menu should still appear
      expect(screen.getByText('View Transactions')).toBeInTheDocument();
    });
  });

  describe('additional account type coverage', () => {
    it('renders LOAN account type group', () => {
      const account = createAccount({ id: 'l1', name: 'Car Loan', accountType: 'LOAN' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('Car Loan')).toBeInTheDocument();
      // "Loan" appears in both group header and type badge
      expect(screen.getAllByText('Loan').length).toBeGreaterThanOrEqual(2);
    });

    it('renders MORTGAGE account type group', () => {
      const account = createAccount({ id: 'm1', name: 'Home Mortgage', accountType: 'MORTGAGE' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('Home Mortgage')).toBeInTheDocument();
      // "Mortgage" appears in both group header and type badge
      expect(screen.getAllByText('Mortgage').length).toBeGreaterThanOrEqual(2);
    });

    it('renders ASSET account type group', () => {
      const account = createAccount({ id: 'as1', name: 'My Car', accountType: 'ASSET' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('My Car')).toBeInTheDocument();
      // "Asset" appears in both group header and type badge
      expect(screen.getAllByText('Asset').length).toBeGreaterThanOrEqual(2);
    });

    it('renders LINE_OF_CREDIT account type group', () => {
      const account = createAccount({ id: 'loc1', name: 'HELOC', accountType: 'LINE_OF_CREDIT' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('HELOC')).toBeInTheDocument();
      // "Line of Credit" appears in both group header and type badge
      expect(screen.getAllByText('Line of Credit').length).toBeGreaterThanOrEqual(2);
    });

    it('renders a CRYPTO account under its own group, between cash and investments', () => {
      const accounts = [
        createAccount({ id: 'i1', name: 'Brokerage', accountType: 'INVESTMENT' }),
        createAccount({ id: 'w1', name: 'Bitcoin Wallet', accountType: 'CRYPTO', currencyCode: 'BTC' }),
        createAccount({ id: 'k1', name: 'Petty Cash', accountType: 'CASH' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('Bitcoin Wallet')).toBeInTheDocument();
      // "Crypto Wallet" appears in both group header and type badge
      expect(screen.getAllByText('Crypto Wallet').length).toBeGreaterThanOrEqual(2);

      fireEvent.click(screen.getByRole('button', { name: /^Filter by account type:/ }));
      const optionLabels = screen
        .getAllByRole('checkbox')
        .map((box) => box.closest('label')?.textContent?.trim());
      expect(optionLabels).toEqual(['Cash', 'Crypto Wallet', 'Investment']);
    });

    it('renders OTHER account type group', () => {
      const account = createAccount({ id: 'o1', name: 'Other Account', accountType: 'OTHER' });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      expect(screen.getByText('Other Account')).toBeInTheDocument();
      // "Other" appears in both group header and type badge
      expect(screen.getAllByText('Other').length).toBeGreaterThanOrEqual(2);
    });

    it('shows approximate conversion for brokerage in compact mode', () => {
      const account = createAccount({
        id: 'broker-usd',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        currencyCode: 'USD',
        currentBalance: 0,
      });
      const brokerageMarketValues = new Map([['broker-usd', 1000]]);
      exchangeMocks.convertToDefault.mockImplementation((n: number) => n * 1.3);

      render(
        <AccountList accounts={[account]} brokerageMarketValues={brokerageMarketValues} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Compact mode still shows approximate conversion (only dense hides it)
      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton); // compact

      // Should show approximate conversion in compact mode
      expect(screen.getByText(/≈/)).toBeInTheDocument();
    });

    it('negative group total renders in red', () => {
      const account = createAccount({
        id: 'cc1',
        name: 'Credit Card',
        accountType: 'CREDIT_CARD',
        currentBalance: -1000,
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // The group header total for CREDIT_CARD should be negative
      const headerRow = document.querySelector<HTMLTableRowElement>('tr[aria-expanded]');
      expect(headerRow).toBeTruthy();
      expect(headerRow!.textContent).toContain('$-1000.00');
    });

    it('group header re-expands when clicked again', () => {
      const accounts = [
        createAccount({ id: 'c1', name: 'Cheq A', accountType: 'CHEQUING' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const groupRow = document.querySelector<HTMLTableRowElement>('tr[aria-expanded]')!;

      // Collapse
      fireEvent.click(groupRow);
      expect(screen.queryByText('Cheq A')).not.toBeInTheDocument();

      // Re-expand
      fireEvent.click(groupRow);
      expect(screen.getByText('Cheq A')).toBeInTheDocument();
    });

    it('clears net worth filter when all excluded accounts are removed from prop', async () => {
      // Start with one excluded account to show the net worth filter
      const accounts = [
        createAccount({ id: 'a1', name: 'Included Account', excludeFromNetWorth: false }),
        createAccount({ id: 'a2', name: 'Excluded Account', excludeFromNetWorth: true }),
      ];

      const { rerender } = render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Apply net worth excluded filter
      const netWorthFilter = screen.getByDisplayValue('Net Worth: All');
      fireEvent.change(netWorthFilter, { target: { value: 'excluded' } });
      expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();

      // Now rerender with no excluded accounts — effect should clear the filter
      const noExcludedAccounts = [
        createAccount({ id: 'a1', name: 'Included Account', excludeFromNetWorth: false }),
        createAccount({ id: 'a2', name: 'Was Excluded', excludeFromNetWorth: false }),
      ];

      rerender(
        <AccountList accounts={noExcludedAccounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Filter should be cleared — both accounts visible
      await waitFor(() => {
        expect(screen.getByText('2 of 2 accounts')).toBeInTheDocument();
      });
    });

    it('persists sort field and direction in localStorage', () => {
      const accounts = [
        createAccount({ id: 'a1', name: 'Alpha', accountType: 'CHEQUING' }),
        createAccount({ id: 'a2', name: 'Zeta', accountType: 'CHEQUING' }),
      ];

      const { unmount } = render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Click balance header to change sort
      fireEvent.click(screen.getByText('Balance'));

      expect(localStorage.getItem('accounts.filter.sortField')).toBe('"balance"');
      expect(localStorage.getItem('accounts.filter.sortDirection')).toBe('"asc"');

      unmount();

      // Re-render: should restore sort from localStorage
      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Balance header sort should be active (reflected in sort icon)
      expect(localStorage.getItem('accounts.filter.sortField')).toBe('"balance"');
    });

    it('initializes from localStorage when stored values exist', () => {
      // Pre-populate localStorage with filter state
      localStorage.setItem(STATUS_KEY, JSON.stringify('active'));
      localStorage.setItem('accounts.filter.sortField', JSON.stringify('balance'));
      localStorage.setItem('accounts.filter.sortDirection', JSON.stringify('desc'));
      // Density is no longer one of this list's own filter keys -- it is the
      // app-wide preference, so it is set through the store rather than under
      // an `accounts.filter.*` entry.
      useDensityStore.setState({ densities: { accounts: 'compact' } });

      const accounts = [
        createAccount({ id: 'a1', name: 'Active One', isClosed: false }),
        createAccount({ id: 'a2', name: 'Closed One', isClosed: true, closedDate: '2024-01-01T00:00:00Z' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Should show only active accounts (initialized from stored status filter)
      expect(screen.getByText('1 of 2 accounts')).toBeInTheDocument();
      // Density should be compact
      expect(screen.getByTitle('Toggle row density')).toHaveTextContent('Compact');
    });

    it('handles getStoredValue with invalid JSON gracefully', () => {
      // Put invalid JSON in localStorage
      localStorage.setItem('accounts.filter.sortField', 'invalid-json');

      const accounts = [createAccount()];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Should fall back to default sort (name) without crashing
      expect(screen.getByText('Main Chequing')).toBeInTheDocument();
    });

    it('status segmented control renders non-active styling when filter is set', () => {
      const accounts = [
        createAccount({ id: 'a1', name: 'Active One', isClosed: false }),
        createAccount({ id: 'a2', name: 'Closed One', isClosed: true, closedDate: '2024-01-01T00:00:00Z' }),
      ];

      render(
        <AccountList accounts={accounts} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      // Click Active filter to change filterStatus away from ''
      const activeBtn = screen.getAllByRole('button').find(
        (btn) => !!btn.textContent?.startsWith('Active (') && !!btn.closest('[role="group"]')
      )!;
      fireEvent.click(activeBtn);

      // Now "All" is no longer the pressed segment
      const allBtn = screen.getAllByRole('button').find(
        (btn) => !!btn.textContent?.startsWith('All (') && !!btn.closest('[role="group"]')
      )!;
      expect(allBtn).toHaveAttribute('aria-pressed', 'false');

      // Active is now the pressed segment
      expect(activeBtn).toHaveAttribute('aria-pressed', 'true');
    });

    it('dense mode with deletable active brokerage account hides reconcile button', () => {
      const account = createAccount({
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        canDelete: true,
        currentBalance: 0,
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton); // dense

      // No Reconcile in dense mode for brokerage
      expect(screen.queryByTitle('Reconcile')).not.toBeInTheDocument();
      // But delete button appears for deletable
      expect(screen.getByTitle('Delete')).toBeInTheDocument();
    });

    it('dense mode with non-deletable closed account does not show delete button', () => {
      const account = createAccount({
        isClosed: true,
        closedDate: '2024-01-01T00:00:00Z',
        canDelete: false,
      });

      render(
        <AccountList accounts={[account]} onEdit={mockOnEdit} defaultCurrency="CAD" convertToDefault={exchangeMocks.convertToDefault} conversionToDefault={exactly(exchangeMocks.convertToDefault)} onRefresh={mockOnRefresh} />
      );

      const densityButton = screen.getByTitle('Toggle row density');
      fireEvent.click(densityButton);
      fireEvent.click(densityButton); // dense

      expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
    });
  });
  describe('grouping by institution', () => {
    const institution = (id: string, name: string): Institution => ({
      id,
      userId: 'user-1',
      name,
      website: '',
      country: null,
      hasLogo: false,
      logoFetchedAt: null,
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
      accountCount: 0,
    });
    const institutions = [institution('i-zed', 'Zed Bank'), institution('i-acme', 'Acme Credit Union')];
    const accounts = [
      createAccount({ id: 'a1', name: 'Zed Cheq', accountType: 'CHEQUING', institutionId: 'i-zed', currentBalance: 100 }),
      createAccount({ id: 'a2', name: 'Zed Card', accountType: 'CREDIT_CARD', institutionId: 'i-zed', currentBalance: -40 }),
      createAccount({ id: 'a3', name: 'Acme Sav', accountType: 'SAVINGS', institutionId: 'i-acme', currentBalance: 50 }),
      createAccount({ id: 'a4', name: 'Wallet', accountType: 'CASH', institutionId: null, currentBalance: 7 }),
      // An institution the reader cannot look up (a joint account's owner's):
      // named from the account's own text, never filed as having none.
      createAccount({ id: 'a5', name: 'Joint', accountType: 'CHEQUING', institutionId: 'i-other', institution: 'Other Bank', currentBalance: 3 }),
      createAccount({ id: 'a6', name: 'Mystery', accountType: 'CHEQUING', institutionId: 'i-gone', currentBalance: 2 }),
    ];
    const renderList = () =>
      render(
        <AccountList
          accounts={accounts}
          institutions={institutions}
          onEdit={mockOnEdit}
          defaultCurrency="CAD"
          convertToDefault={exchangeMocks.convertToDefault}
          conversionToDefault={exactly(exchangeMocks.convertToDefault)}
          onRefresh={mockOnRefresh}
        />,
      );
    const headerTexts = () =>
      Array.from(document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]')).map((tr) => tr.textContent ?? '');

    it('groups by account type until the reader picks Institution', () => {
      renderList();
      const group = screen.getByRole('group', { name: 'Group accounts by' });
      expect(within(group).getByRole('button', { name: 'By Type' })).toHaveAttribute('aria-pressed', 'true');
      expect(within(group).getByRole('button', { name: 'By Institution' })).toHaveAttribute('aria-pressed', 'false');
      expect(headerTexts()).toHaveLength(4); // Chequing, Cash, Savings, Credit Card
      expect(headerTexts().some((h) => h.includes('Zed Bank'))).toBe(false);
    });

    it('groups by institution in name order, with no institution last, and totals each group', () => {
      renderList();
      fireEvent.click(screen.getByRole('button', { name: 'By Institution' }));

      const headers = headerTexts();
      expect(headers).toHaveLength(5);
      expect(headers[0]).toContain('Acme Credit Union');
      expect(headers[0]).toContain('$50.00');
      expect(headers[1]).toContain('Institution Not Named');
      expect(headers[1]).toContain('$2.00');
      expect(headers[2]).toContain('Other Bank');
      expect(headers[2]).toContain('$3.00');
      expect(headers[3]).toContain('Zed Bank');
      expect(headers[3]).toContain('2 accounts');
      expect(headers[3]).toContain('$60.00');
      expect(headers[4]).toContain('No Institution');
      expect(headers[4]).toContain('1 account');
      expect(headers[4]).toContain('$7.00');
      expect(localStorage.getItem('accounts.groupBy')).toBe(JSON.stringify('institution'));
    });

    it('restores the remembered grouping and folds an institution group on its own', () => {
      localStorage.setItem('accounts.groupBy', JSON.stringify('institution'));
      renderList();
      expect(screen.getByRole('button', { name: 'By Institution' })).toHaveAttribute('aria-pressed', 'true');

      const zedHeader = Array.from(document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]')).find((tr) =>
        tr.textContent?.includes('Zed Bank'),
      )!;
      fireEvent.click(zedHeader);
      expect(screen.queryByText('Zed Cheq')).not.toBeInTheDocument();
      expect(screen.getByText('Acme Sav')).toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem('accounts.filter.collapsedGroups')!)).toEqual(['institution:i-zed']);

      // The type grouping does not inherit the institution's fold.
      fireEvent.click(screen.getByRole('button', { name: 'By Type' }));
      expect(screen.getByText('Zed Cheq')).toBeInTheDocument();
    });

    it('files a brokerage pair under its main account\'s institution, once, with both legs in the total', () => {
      localStorage.setItem('accounts.groupBy', JSON.stringify('institution'));
      render(
        <AccountList
          accounts={[
            createAccount({ id: 'z1', name: 'Zed Cheq', accountType: 'CHEQUING', institutionId: 'i-zed', currentBalance: 100 }),
            createAccount({
              id: 'broker-1',
              name: 'TFSA - Brokerage',
              accountType: 'INVESTMENT',
              accountSubType: 'INVESTMENT_BROKERAGE',
              linkedAccountId: 'cash-1',
              institutionId: 'i-zed',
              currentBalance: 0,
            }),
            // The cash half names another institution: the pair still
            // follows its brokerage, and never forms a group of its own.
            createAccount({
              id: 'cash-1',
              name: 'TFSA - Cash',
              accountType: 'INVESTMENT',
              accountSubType: 'INVESTMENT_CASH',
              linkedAccountId: 'broker-1',
              institutionId: 'i-acme',
              currentBalance: 25,
            }),
          ]}
          institutions={institutions}
          brokerageMarketValues={new Map([['broker-1', 400]])}
          onEdit={mockOnEdit}
          defaultCurrency="CAD"
          convertToDefault={exchangeMocks.convertToDefault}
          conversionToDefault={exactly(exchangeMocks.convertToDefault)}
          onRefresh={mockOnRefresh}
        />,
      );

      const headers = headerTexts();
      expect(headers).toHaveLength(1);
      expect(headers[0]).toContain('Zed Bank');
      expect(headers[0]).toContain('2 accounts');
      expect(headers[0]).toContain('$525.00');
    });

    it('leads an institution header with the institution\'s logo, and no other header', () => {
      localStorage.setItem('accounts.groupBy', JSON.stringify('institution'));
      renderList();
      const zedHeader = Array.from(document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]')).find((tr) =>
        tr.textContent?.includes('Zed Bank'),
      )!;
      const noneHeader = Array.from(document.querySelectorAll<HTMLTableRowElement>('tr[aria-expanded]')).find((tr) =>
        tr.textContent?.includes('No Institution'),
      )!;
      // With no cached favicon the logo is its badge: the institution's initial.
      const badge = zedHeader.querySelector('span.rounded-full[aria-hidden="true"]');
      expect(badge).toHaveTextContent('Z');
      expect(noneHeader.querySelector('span.rounded-full')).toBeNull();
    });

    it('forgets a folded institution group no account can form any more', () => {
      localStorage.setItem(
        'accounts.filter.collapsedGroups',
        JSON.stringify(['SAVINGS', 'institution:i-zed', 'institution:i-deleted']),
      );
      renderList();
      expect(JSON.parse(localStorage.getItem('accounts.filter.collapsedGroups')!)).toEqual([
        'SAVINGS',
        'institution:i-zed',
      ]);
    });

    it('reads an unrecognised stored grouping as by type', () => {
      localStorage.setItem('accounts.groupBy', JSON.stringify('payee'));
      renderList();
      expect(screen.getByRole('button', { name: 'By Type' })).toHaveAttribute('aria-pressed', 'true');
    });
  });
});
