import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { TransferTransactionFields } from './TransferTransactionFields';
import { Account, TransferCandidate } from '@/types/account';
import { Payee } from '@/types/payee';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';
import { getSelectByLabel } from '@/test/icon-select';
import { usePreferencesStore } from '@/store/preferencesStore';

let mockActingAsUserId: string | null = null;
vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (state: { actingAsUserId: string | null }) => unknown) =>
    selector({ actingAsUserId: mockActingAsUserId }),
}));

vi.mock('@/lib/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/format')>()),
  getCurrencySymbol: (code: string) => {
    const map: Record<string, string> = { CAD: '$', USD: 'US$', EUR: 'E' };
    return map[code] || '$';
  },
  getDecimalPlacesForCurrency: () => 2,
}));

vi.mock('@/components/ui/Combobox', () => ({
  Combobox: ({ label, options, value, onChange, placeholder }: any) => (
    <div data-testid={`combobox-${label}`}>
      <label>{label}</label>
      <select
        data-testid={`combobox-select-${label}`}
        value={value}
        onChange={(e) => {
          const selected = options.find((o: any) => o.value === e.target.value);
          onChange(e.target.value, selected?.label || e.target.value);
        }}
      >
        <option value="">{placeholder || 'Select...'}</option>
        {options.map((opt: any) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  ),
}));

vi.mock('@/components/ui/CurrencyInput', () => ({
  CurrencyInput: ({ label, value, onChange, error, prefix, decimalPlaces, allowNegative: _allowNegative }: any) => (
    <div data-testid={`currency-input-${label}`} data-decimal-places={decimalPlaces ?? ''}>
      <label>{label}</label>
      {prefix && <span data-testid={`currency-prefix-${label}`}>{prefix}</span>}
      <input
        data-testid={`currency-input-field-${label}`}
        type="number"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}
      />
      {error && <span data-testid={`currency-error-${label}`}>{error}</span>}
    </div>
  ),
}));

function createAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1',
    userId: 'user-1',
    accountType: 'CHEQUING',
    accountSubType: null,
    linkedAccountId: null,
    name: 'Chequing',
    description: null,
    currencyCode: 'CAD',
    accountNumber: null,
    institution: null, institutionId: null,
    openingBalance: 0,
    currentBalance: 1000,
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
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function createPayee(overrides: Partial<Payee> = {}): Payee {
  return {
    id: 'payee-1',
    userId: 'user-1',
    name: 'Test Payee',
    defaultCategoryId: null,
    defaultCategory: null,
    notes: null,
    website: null,
    hasLogo: false,
    logoFetchedAt: null,
    contactLookupAt: null,
    contactLookupSource: null,
    address: null,
    email: null,
    phone: null,
    isActive: true,
    createdAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('TransferTransactionFields', () => {
  const mockRegister = vi.fn().mockReturnValue({
    name: 'fieldName', onChange: vi.fn(), onBlur: vi.fn(), ref: vi.fn(),
  });

  const defaultProps = {
    register: mockRegister,
    errors: {},
    watchedAccountId: '',
    watchedAmount: 0,
    watchedCurrencyCode: 'CAD',
    accounts: [] as Account[],
    setValue: vi.fn(),
    transferToAccountId: '',
    setTransferToAccountId: vi.fn(),
    transferTargetAmount: undefined as number | undefined,
    setTransferTargetAmount: vi.fn(),
    transferPayeeId: '',
    transferPayeeName: '',
    setTransferPayeeId: vi.fn(),
    setTransferPayeeName: vi.fn(),
    crossCurrencyInfo: null as any,
    payees: [] as Payee[],
    categoryOptions: [] as Array<{ value: string; label: string }>,
    selectedCategoryId: '',
    handleCategoryChange: vi.fn(),
    handleCategoryCreate: vi.fn(),
  };

  beforeEach(() => {
    // One test sets a CAD default currency; every other test starts without one.
    usePreferencesStore.setState({ preferences: null });
    vi.clearAllMocks();
    mockActingAsUserId = null;
  });

  function createCandidate(
    overrides: Partial<TransferCandidate> = {},
  ): TransferCandidate {
    return {
      id: 'cand-1',
      name: 'Owner Chequing',
      currencyCode: 'CAD',
      accountType: 'CHEQUING',
      accountSubType: null,
      isClosed: false,
      ownerLabel: 'Alice Owner',
      canCreate: true,
      canEdit: true,
      canDelete: false,
      ...overrides,
    };
  }

  it('renders Date input', () => {
    render(<TransferTransactionFields {...defaultProps} />);

    expect(screen.getByText('Date')).toBeInTheDocument();
  });

  it('renders From Account select', () => {
    render(<TransferTransactionFields {...defaultProps} />);

    expect(screen.getByText('From Account')).toBeInTheDocument();
  });

  it('renders To Account select', () => {
    render(<TransferTransactionFields {...defaultProps} />);

    expect(screen.getByText('To Account')).toBeInTheDocument();
  });

  it('renders Transfer Amount input', () => {
    render(<TransferTransactionFields {...defaultProps} />);

    expect(screen.getByText('Transfer Amount')).toBeInTheDocument();
  });

  it('renders Reference Number input', () => {
    render(<TransferTransactionFields {...defaultProps} />);

    expect(screen.getByText('Reference Number')).toBeInTheDocument();
  });

  it('renders the optional Category field with its explanatory note', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        categoryOptions={[{ value: 'cat-1', label: 'Investments' }]}
      />,
    );

    expect(screen.getByText('Category (optional)')).toBeInTheDocument();
    expect(
      screen.getByText(/won't count as income or expense/i),
    ).toBeInTheDocument();
  });

  it('does not show cross-currency section when crossCurrencyInfo is null', () => {
    render(<TransferTransactionFields {...defaultProps} />);

    expect(screen.queryByText(/Amount Received/)).not.toBeInTheDocument();
  });

  it('shows cross-currency section when crossCurrencyInfo is provided', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        crossCurrencyInfo={{
          fromCurrency: 'CAD',
          toCurrency: 'USD',
          fromAccountName: 'CAD Account',
          toAccountName: 'USD Account',
        }}
      />
    );

    expect(screen.getByText('Amount Received (USD)')).toBeInTheDocument();
  });

  // --- New tests below ---

  it('filters out investment brokerage accounts from From Account dropdown', () => {
    const chequingAccount = createAccount({ id: 'acc-1', name: 'Chequing' });
    const investmentAccount = createAccount({
      id: 'acc-inv',
      name: 'Brokerage',
      accountSubType: 'INVESTMENT_BROKERAGE',
    });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[chequingAccount, investmentAccount]}
      />
    );

    const fromSelect = getSelectByLabel('From Account');
    const options = Array.from(fromSelect.querySelectorAll('option'));
    const labels = options.map(o => o.label);

    expect(labels).toContain('Chequing (CAD)');
    expect(labels).not.toContain('Brokerage (CAD)');
  });

  it('filters out investment brokerage accounts from To Account dropdown', () => {
    const savingsAccount = createAccount({ id: 'acc-2', name: 'Savings' });
    const investmentAccount = createAccount({
      id: 'acc-inv',
      name: 'Brokerage',
      accountSubType: 'INVESTMENT_BROKERAGE',
    });
    const walletAccount = createAccount({
      id: 'acc-btc',
      name: 'Bitcoin Wallet',
      accountType: 'CRYPTO',
      currencyCode: 'BTC',
    });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[savingsAccount, investmentAccount, walletAccount]}
      />
    );

    const toSelect = getSelectByLabel('To Account');
    const options = Array.from(toSelect.querySelectorAll('option'));
    const labels = options.map(o => o.label);

    expect(labels).toContain('Savings (CAD)');
    expect(labels).not.toContain('Brokerage (CAD)');
    // A crypto wallet is a transfer destination like any bank account.
    expect(labels).toContain('Bitcoin Wallet (BTC)');
  });

  it('excludes the currently selected "From" account from To Account dropdown', () => {
    const account1 = createAccount({ id: 'acc-1', name: 'Chequing' });
    const account2 = createAccount({ id: 'acc-2', name: 'Savings' });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[account1, account2]}
        watchedAccountId="acc-1"
      />
    );

    const toSelect = getSelectByLabel('To Account');
    const options = Array.from(toSelect.querySelectorAll('option'));
    const labels = options.map(o => o.label);

    expect(labels).toContain('Savings (CAD)');
    expect(labels).not.toContain('Chequing (CAD)');
  });

  it('hides closed accounts from From Account dropdown unless they are the current selection', () => {
    const openAccount = createAccount({ id: 'acc-open', name: 'Open Account', isClosed: false });
    const closedAccount = createAccount({ id: 'acc-closed', name: 'Closed Account', isClosed: true });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[openAccount, closedAccount]}
      />
    );

    const fromSelect = getSelectByLabel('From Account');
    const options = Array.from(fromSelect.querySelectorAll('option'));
    const labels = options.map(o => o.label);

    expect(labels).toContain('Open Account (CAD)');
    // Closed accounts are shown but disabled (unless currently selected)
    // The component uses: (!account.isClosed || account.id === watchedAccountId)
    expect(labels).not.toContain('Closed Account (CAD)');
  });

  it('shows a closed account in From Account dropdown if it is the currently selected account', () => {
    const closedAccount = createAccount({ id: 'acc-closed', name: 'Closed Account', isClosed: true });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[closedAccount]}
        watchedAccountId="acc-closed"
      />
    );

    const fromSelect = getSelectByLabel('From Account');
    const options = Array.from(fromSelect.querySelectorAll('option'));
    const labels = options.map(o => o.label);

    expect(labels).toContain('Closed Account (CAD) (Closed)');
  });

  it('sorts account options alphabetically in both dropdowns', () => {
    const accountC = createAccount({ id: 'acc-c', name: 'Charlie' });
    const accountA = createAccount({ id: 'acc-a', name: 'Alpha' });
    const accountB = createAccount({ id: 'acc-b', name: 'Beta' });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[accountC, accountA, accountB]}
      />
    );

    const fromSelect = getSelectByLabel('From Account');
    const fromOptions = Array.from(fromSelect.querySelectorAll('option'));
    const fromLabels = fromOptions.slice(1).map(o => o.label);

    expect(fromLabels).toEqual([
      'Alpha (CAD)',
      'Beta (CAD)',
      'Charlie (CAD)',
    ]);
  });

  it('shows currency code label suffix for cross-currency Transfer Amount', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        crossCurrencyInfo={{
          fromCurrency: 'CAD',
          toCurrency: 'USD',
          fromAccountName: 'CAD Account',
          toAccountName: 'USD Account',
        }}
      />
    );

    expect(screen.getByText('Transfer Amount (CAD)')).toBeInTheDocument();
    expect(screen.getByText('Amount Received (USD)')).toBeInTheDocument();
  });

  it('enters each leg of a coin transfer at its own places, and an ISO leg at the default', () => {
    registerCurrencyDecimals([{ code: 'BTC', decimalPlaces: 4 }]);
    try {
      render(
        <TransferTransactionFields
          {...defaultProps}
          watchedCurrencyCode="CAD"
          crossCurrencyInfo={{
            fromCurrency: 'CAD',
            toCurrency: 'BTC',
            fromAccountName: 'CAD Account',
            toAccountName: 'Bitcoin Wallet',
          }}
        />
      );
      expect(screen.getByTestId('currency-input-Transfer Amount (CAD)')).toHaveAttribute(
        'data-decimal-places',
        '2',
      );
      expect(screen.getByTestId('currency-input-Amount Received (BTC)')).toHaveAttribute(
        'data-decimal-places',
        '4',
      );
    } finally {
      clearCurrencyDecimals();
    }
  });

  it('enters each coin leg at the column scale before the registry has loaded', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        watchedCurrencyCode="BTC"
        crossCurrencyInfo={{
          fromCurrency: 'BTC',
          toCurrency: 'ETH',
          fromAccountName: 'Bitcoin Wallet',
          toAccountName: 'Ether Wallet',
        }}
      />
    );
    expect(screen.getByTestId('currency-input-Transfer Amount (BTC)')).toHaveAttribute(
      'data-decimal-places',
      '8',
    );
    expect(screen.getByTestId('currency-input-Amount Received (ETH)')).toHaveAttribute(
      'data-decimal-places',
      '8',
    );
  });

  it('enters a coin transfer amount at its own places', () => {
    registerCurrencyDecimals([{ code: 'BTC', decimalPlaces: 4 }]);
    try {
      render(<TransferTransactionFields {...defaultProps} watchedCurrencyCode="BTC" />);
      expect(screen.getByTestId('currency-input-Transfer Amount')).toHaveAttribute(
        'data-decimal-places',
        '4',
      );
    } finally {
      clearCurrencyDecimals();
    }
  });

  it('routes cross-currency amount edits through the supplied handlers', () => {
    const onTransferAmountChange = vi.fn();
    const onTransferTargetAmountChange = vi.fn();
    render(
      <TransferTransactionFields
        {...defaultProps}
        onTransferAmountChange={onTransferAmountChange}
        onTransferTargetAmountChange={onTransferTargetAmountChange}
        crossCurrencyInfo={{
          fromCurrency: 'CAD',
          toCurrency: 'USD',
          fromAccountName: 'CAD Account',
          toAccountName: 'USD Account',
        }}
      />
    );

    fireEvent.change(screen.getByTestId('currency-input-field-Transfer Amount (CAD)'), {
      target: { value: '100' },
    });
    fireEvent.change(screen.getByTestId('currency-input-field-Amount Received (USD)'), {
      target: { value: '73' },
    });

    expect(onTransferAmountChange).toHaveBeenCalledWith(100);
    expect(onTransferTargetAmountChange).toHaveBeenCalledWith(73);
    expect(defaultProps.setValue).not.toHaveBeenCalledWith('amount', expect.anything(), expect.anything());
    expect(defaultProps.setTransferTargetAmount).not.toHaveBeenCalled();
  });

  it('does not show "Amount must be positive" hint when in cross-currency mode', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        crossCurrencyInfo={{
          fromCurrency: 'CAD',
          toCurrency: 'USD',
          fromAccountName: 'CAD Account',
          toAccountName: 'USD Account',
        }}
      />
    );

    expect(screen.queryByText('Amount must be positive for transfers')).not.toBeInTheDocument();
  });

  it('shows "Amount must be positive" hint when not in cross-currency mode', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        crossCurrencyInfo={null}
      />
    );

    expect(screen.getByText('Amount must be positive for transfers')).toBeInTheDocument();
  });

  it('shows "Amount received after currency conversion" hint for cross-currency', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        crossCurrencyInfo={{
          fromCurrency: 'CAD',
          toCurrency: 'EUR',
          fromAccountName: 'CAD Account',
          toAccountName: 'EUR Account',
        }}
      />
    );

    expect(screen.getByText('Amount received after currency conversion')).toBeInTheDocument();
  });

  it('calls setTransferToAccountId when To Account is changed', () => {
    const account1 = createAccount({ id: 'acc-1', name: 'Account A' });
    const account2 = createAccount({ id: 'acc-2', name: 'Account B' });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[account1, account2]}
      />
    );

    const toSelect = getSelectByLabel('To Account');
    fireEvent.change(toSelect, { target: { value: 'acc-2' } });

    expect(defaultProps.setTransferToAccountId).toHaveBeenCalledWith('acc-2');
  });

  it('resets transferTargetAmount when To Account is changed', () => {
    const account1 = createAccount({ id: 'acc-1', name: 'Account A' });
    const account2 = createAccount({ id: 'acc-2', name: 'Account B' });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[account1, account2]}
      />
    );

    const toSelect = getSelectByLabel('To Account');
    fireEvent.change(toSelect, { target: { value: 'acc-2' } });

    expect(defaultProps.setTransferTargetAmount).toHaveBeenCalledWith(undefined);
  });

  it('renders payee options in the Payee combobox', () => {
    const payees = [
      createPayee({ id: 'p1', name: 'Bank Transfer' }),
      createPayee({ id: 'p2', name: 'Wire Service' }),
    ];

    render(
      <TransferTransactionFields
        {...defaultProps}
        payees={payees}
      />
    );

    const payeeSelect = screen.getByTestId('combobox-select-Payee (optional)');
    const options = Array.from(payeeSelect.querySelectorAll('option'));
    const labels = options.map(o => o.label);

    expect(labels).toContain('Bank Transfer');
    expect(labels).toContain('Wire Service');
  });

  it('calls setTransferPayeeId and setTransferPayeeName when payee is selected', () => {
    const payees = [
      createPayee({ id: 'p1', name: 'Bank Transfer' }),
    ];

    render(
      <TransferTransactionFields
        {...defaultProps}
        payees={payees}
      />
    );

    const payeeSelect = screen.getByTestId('combobox-select-Payee (optional)');
    fireEvent.change(payeeSelect, { target: { value: 'p1' } });

    expect(defaultProps.setTransferPayeeId).toHaveBeenCalledWith('p1');
    expect(defaultProps.setTransferPayeeName).toHaveBeenCalledWith('Bank Transfer');
  });

  it('displays "Select destination account..." as To Account placeholder', () => {
    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[createAccount()]}
      />
    );

    const toSelect = getSelectByLabel('To Account');
    const firstOption = toSelect.querySelector('option');

    expect(firstOption?.label).toBe('Select destination account...');
  });

  it('calls setValue for amount when Transfer Amount changes', () => {
    render(<TransferTransactionFields {...defaultProps} />);

    const amountInput = screen.getByTestId('currency-input-field-Transfer Amount');
    fireEvent.change(amountInput, { target: { value: '500' } });

    expect(defaultProps.setValue).toHaveBeenCalledWith(
      'amount',
      500,
      { shouldDirty: true, shouldValidate: true }
    );
  });

  it('includes the currency code only for accounts outside the default currency', () => {
    // A CAD user: their CAD accounts need no code, the USD one does.
    usePreferencesStore.setState({ preferences: { defaultCurrency: 'CAD' } as never });
    const usdAccount = createAccount({ id: 'acc-usd', name: 'US Account', currencyCode: 'USD' });
    const cadAccount = createAccount({ id: 'acc-cad', name: 'CAD Account', currencyCode: 'CAD' });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[usdAccount, cadAccount]}
      />
    );

    const fromSelect = getSelectByLabel('From Account');
    const options = Array.from(fromSelect.querySelectorAll('option'));
    const labels = options.map(o => o.label);

    expect(labels).toContain('CAD Account');
    expect(labels).toContain('US Account (USD)');
  });

  it('shows a "Hidden account" option when the To account is not accessible (delegate)', () => {
    const accessible = createAccount({ id: 'acc-1', name: 'Chequing' });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[accessible]}
        transferToAccountId="acc-hidden"
        transaction={
          {
            linkedTransaction: { account: { name: 'Hidden account' } },
          } as never
        }
      />
    );

    const toSelect = getSelectByLabel('To Account');
    const labels = Array.from(toSelect.querySelectorAll('option')).map(
      (o) => o.label,
    );
    expect(labels).toContain('Hidden account');
  });

  it('falls back to "Hidden account" for an inaccessible From account', () => {
    const accessible = createAccount({ id: 'acc-1', name: 'Chequing' });

    render(
      <TransferTransactionFields
        {...defaultProps}
        accounts={[accessible]}
        watchedAccountId="acc-hidden"
      />
    );

    const fromSelect = getSelectByLabel('From Account');
    const labels = Array.from(fromSelect.querySelectorAll('option')).map(
      (o) => o.label,
    );
    expect(labels).toContain('Hidden account');
  });

  describe('cross-owner transfer candidates', () => {
    it('renders a grouped "Shared with you" section with owner-labelled options', () => {
      render(
        <TransferTransactionFields
          {...defaultProps}
          accounts={[createAccount({ id: 'acc-1', name: 'Chequing' })]}
          transferCandidates={[createCandidate()]}
        />,
      );

      const toSelect = getSelectByLabel('To Account');
      const labels = Array.from(toSelect.querySelectorAll('option')).map(
        (o) => o.label,
      );
      expect(labels).toContain('Shared with you');
      expect(labels).toContain('Owner Chequing (CAD) — Alice Owner');
    });

    it('labels the group "Your accounts" while acting as an owner', () => {
      mockActingAsUserId = 'owner-1';
      render(
        <TransferTransactionFields
          {...defaultProps}
          accounts={[createAccount({ id: 'acc-1', name: 'Chequing' })]}
          transferCandidates={[createCandidate({ ownerLabel: 'Me' })]}
        />,
      );

      const toSelect = getSelectByLabel('To Account');
      const labels = Array.from(toSelect.querySelectorAll('option')).map(
        (o) => o.label,
      );
      expect(labels).toContain('Your accounts');
    });

    it('filters candidates by canCreate when creating', () => {
      render(
        <TransferTransactionFields
          {...defaultProps}
          accounts={[createAccount({ id: 'acc-1', name: 'Chequing' })]}
          transferCandidates={[
            createCandidate({ id: 'c-yes', name: 'Creatable', canCreate: true }),
            createCandidate({ id: 'c-no', name: 'ReadOnly', canCreate: false }),
          ]}
        />,
      );

      const toSelect = getSelectByLabel('To Account');
      const labels = Array.from(toSelect.querySelectorAll('option')).map(
        (o) => o.label,
      );
      expect(labels).toContain('Creatable (CAD) — Alice Owner');
      expect(labels).not.toContain('ReadOnly (CAD) — Alice Owner');
    });

    it('filters candidates by canEdit when editing', () => {
      render(
        <TransferTransactionFields
          {...defaultProps}
          accounts={[createAccount({ id: 'acc-1', name: 'Chequing' })]}
          transferCandidates={[
            createCandidate({
              id: 'c-no-edit',
              name: 'NoEdit',
              canCreate: true,
              canEdit: false,
            }),
          ]}
          transaction={{ id: 'tx-1' } as never}
        />,
      );

      const toSelect = getSelectByLabel('To Account');
      const labels = Array.from(toSelect.querySelectorAll('option')).map(
        (o) => o.label,
      );
      expect(labels).not.toContain('NoEdit (CAD) — Alice Owner');
    });

    it('does not treat a candidate counterpart as a hidden account', () => {
      render(
        <TransferTransactionFields
          {...defaultProps}
          accounts={[createAccount({ id: 'acc-1', name: 'Chequing' })]}
          transferCandidates={[createCandidate({ id: 'cand-1' })]}
          transferToAccountId="cand-1"
        />,
      );

      const toSelect = getSelectByLabel('To Account');
      const labels = Array.from(toSelect.querySelectorAll('option')).map(
        (o) => o.label,
      );
      expect(labels).not.toContain('Hidden account');
      expect(labels).toContain('Owner Chequing (CAD) — Alice Owner');
    });

    it('locks From/To/Amount/Date when editing a frozen (hidden-counterpart) transfer', () => {
      render(
        <TransferTransactionFields
          {...defaultProps}
          accounts={[createAccount({ id: 'acc-1', name: 'Chequing' })]}
          watchedAccountId="acc-1"
          transferToAccountId="acc-hidden"
          transaction={
            {
              id: 'tx-1',
              linkedTransaction: { account: { name: 'Hidden account' } },
            } as never
          }
        />,
      );

      expect(getSelectByLabel('From Account')).toBeDisabled();
      expect(getSelectByLabel('To Account')).toBeDisabled();
      expect(
        screen.getByText(/no longer shared with you/i),
      ).toBeInTheDocument();
    });

    it('does not lock anything while creating', () => {
      render(
        <TransferTransactionFields
          {...defaultProps}
          accounts={[createAccount({ id: 'acc-1', name: 'Chequing' })]}
        />,
      );

      expect(getSelectByLabel('From Account')).not.toBeDisabled();
      expect(getSelectByLabel('To Account')).not.toBeDisabled();
      expect(
        screen.queryByText(/no longer shared with you/i),
      ).not.toBeInTheDocument();
    });
  });
});
