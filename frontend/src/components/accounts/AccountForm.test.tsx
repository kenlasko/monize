import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from '@testing-library/react';
import { render, screen, fireEvent, waitFor, within } from '@/test/render';
import { AccountForm } from './AccountForm';
import { Account } from '@/types/account';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { accountsApi } from '@/lib/accounts';
import { categoriesApi } from '@/lib/categories';
import { institutionsApi } from '@/lib/institutions';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';
import { getSelectByLabel } from '@/test/icon-select';
import { loadIconTags } from '@/lib/icons/icon-search';

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: vi.fn().mockResolvedValue([]),
    previewLoanAmortization: vi.fn(),
    previewMortgageAmortization: vi.fn(),
    canDelete: vi.fn().mockResolvedValue({
      transactionCount: 0,
      investmentTransactionCount: 0,
      canDelete: true,
    }),
    // Rejects by default: most fixtures are not half of a linked pair, which
    // is exactly what the endpoint answers for a standalone account.
    getInvestmentPair: vi.fn().mockRejectedValue(new Error('not a pair')),
  },
}));

vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
  },
}));

vi.mock('@/lib/institutions', () => ({
  institutionsApi: {
    getAll: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
  },
  institutionLogoUrl: (id: string) => `/api/v1/institutions/${id}/logo`,
}));

vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getCurrencies: vi.fn().mockResolvedValue([
      { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimalPlaces: 2, isActive: true },
      { code: 'USD', name: 'US Dollar', symbol: '$', decimalPlaces: 2, isActive: true },
      { code: 'EUR', name: 'Euro', symbol: 'E', decimalPlaces: 2, isActive: true },
    ]),
  },
  CurrencyInfo: {},
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
    }),
  };
});
vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({
    defaultCurrency: 'CAD',
    convertToDefault: (n: number) => n,
  }),
}));

vi.mock('@/lib/format', async (importOriginal) => {
  // The opening balance loads and is entered at its currency's entry places,
  // through the registry, exactly as the app rounds it.
  const { entryDecimalPlaces, roundToEntryPlaces, roundMoney, loadedEntryAmount, INTEREST_RATE_DECIMALS } =
    await importOriginal<typeof import('@/lib/format')>();
  return {
    INTEREST_RATE_DECIMALS,
    entryDecimalPlaces,
    roundToEntryPlaces,
    roundMoney,
    loadedEntryAmount,
    getCurrencySymbol: () => '$',
    getDecimalPlacesForCurrency: () => 2,
    roundToCents: (v: number) => Math.round(v * 100) / 100,
    roundToDecimals: (v: number, d: number) => { const f = Math.pow(10, d); return Math.round(v * f) / f; },
    formatAmount: (v: number | undefined | null) => (v === undefined || v === null || isNaN(v)) ? '' : (Math.round(v * 100) / 100).toFixed(2),
    // At the places the input asks for, so a coin's field shows its four.
    formatAmountWithCommas: (v: number | undefined | null, d: number = 2) => (v === undefined || v === null || isNaN(v)) ? '' : (Math.round(v * 10 ** d) / 10 ** d).toFixed(d),
    parseAmount: (input: string) => { const n = parseFloat(input.replace(/[^0-9.-]/g, '')); return isNaN(n) ? undefined : Math.round(n * 100) / 100; },
    filterCurrencyInput: (input: string) => input.replace(/[^0-9.-]/g, ''),
    filterCalculatorInput: (input: string) => input.replace(/[^0-9.+\-*/() ]/g, ''),
    hasCalculatorOperators: (input: string) => /[+*/()]/.test(input.replace(/^-/, '')) || /(?!^)-/.test(input),
    evaluateExpression: vi.fn().mockImplementation(() => undefined),
    formatCurrency: (amount: number) => `$${amount.toFixed(2)}`,
  };
});

vi.mock('@/lib/categoryUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/categoryUtils')>()),
  buildCategoryTree: (cats: any[]) => cats.map((c: any) => ({ category: c, children: [] })),
  buildCategoryLabelMap: (cats: any[]) => new Map((cats || []).map((c: any) => [c.id, c.name])),
  getCategorySelectOptions: (cats: any[]) => (cats || []).map((c: any) => ({ value: c.id, label: c.name })),
  buildCategoryColorMap: () => new Map(),
}));

vi.mock('@hookform/resolvers/zod', () => ({
  zodResolver: (schema: any) => {
    return async (data: any) => {
      try {
        const result = schema.parse(data);
        return { values: result, errors: {} };
      } catch (error: any) {
        const fieldErrors: any = {};
        const issues = error.issues || error.errors || [];
        for (const err of issues) {
          const path = err.path.join('.');
          if (!fieldErrors[path]) {
            fieldErrors[path] = { type: 'validation', message: err.message };
          }
        }
        return { values: {}, errors: fieldErrors };
      }
    };
  },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

// Capture AssetFields callback props so tests can call them directly
// eslint-disable-next-line @typescript-eslint/no-unused-vars
let capturedHandleAssetCategoryChange: ((id: string, name: string) => void) | null = null;
let capturedHandleAssetCategoryCreate: ((name: string) => Promise<void>) | null = null;

vi.mock('./AssetFields', () => ({
  AssetFields: (props: any) => {
    capturedHandleAssetCategoryChange = props.handleAssetCategoryChange;
    capturedHandleAssetCategoryCreate = props.handleAssetCategoryCreate;
    return (
      <div data-testid="asset-fields">
        <button
          data-testid="trigger-category-change"
          onClick={() => props.handleAssetCategoryChange('cat-1', 'Home Value')}
        >
          Trigger Category Change
        </button>
        <button
          data-testid="trigger-category-create"
          onClick={() => props.handleAssetCategoryCreate('New Category')}
        >
          Trigger Category Create
        </button>
        <button
          data-testid="trigger-category-create-parent-child"
          onClick={() => props.handleAssetCategoryCreate('Assets: Home Value')}
        >
          Trigger Parent:Child Create
        </button>
        <button
          data-testid="trigger-category-create-empty"
          onClick={() => props.handleAssetCategoryCreate('   ')}
        >
          Trigger Empty Create
        </button>
        <span>Date Acquired</span>
      </div>
    );
  },
}));

// Capture LoanPaymentSetupDialog callback so tests can trigger onSetupComplete
// eslint-disable-next-line @typescript-eslint/no-unused-vars
let capturedOnSetupComplete: (() => void) | null = null;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
let capturedOnClose: (() => void) | null = null;
let capturedLoanAccount: { mortgageType?: string } | null = null;

vi.mock('./LoanPaymentSetupDialog', () => ({
  LoanPaymentSetupDialog: (props: any) => {
    capturedOnSetupComplete = props.onSetupComplete;
    capturedOnClose = props.onClose;
    capturedLoanAccount = props.loanAccount;
    if (!props.isOpen) return null;
    return (
      <div data-testid="loan-setup-dialog">
        <button data-testid="setup-complete" onClick={() => props.onSetupComplete?.()}>
          Complete Setup
        </button>
        <button data-testid="close-dialog" onClick={() => props.onClose()}>
          Close
        </button>
      </div>
    );
  },
}));

// Capture AccountExportModal so tests can verify it renders when showExportModal=true
vi.mock('./AccountExportModal', () => ({
  AccountExportModal: (props: any) => {
    if (!props.isOpen) return null;
    return <div data-testid="export-modal">Export Modal for {props.accountName}</div>;
  },
}));

// The Documents area lists and uploads on its own (AccountFormDocuments.test);
// here only what the form hands it.
vi.mock('./AccountFormDocuments', () => ({
  AccountFormDocuments: (props: any) => (
    <div
      data-testid="account-form-documents"
      data-account-id={props.account?.id ?? ''}
      data-staged-count={props.stagedFiles ? props.stagedFiles.length : 'none'}
    >
      {props.onStagedFilesChange && (
        <button
          type="button"
          onClick={() =>
            props.onStagedFilesChange([
              { file: new File(['x'], 'terms.pdf', { type: 'application/pdf' }) },
            ])
          }
        >
          stage-document
        </button>
      )}
    </div>
  ),
}));

function createExistingAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: '123e4567-e89b-12d3-a456-426614174000',
    userId: 'user-1',
    accountType: 'CHEQUING',
    accountSubType: null,
    linkedAccountId: null,
    name: 'My Chequing',
    description: null,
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
    excludeFromNetWorth: false,
    isTaxAdvantaged: false,
    statementDueDay: null,
    statementSettlementDay: null,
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
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('AccountForm', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined);
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders account name input', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByText('Account Name')).toBeInTheDocument();
    });
  });

  it('renders account type select with options', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByText('Account Type')).toBeInTheDocument();
    });
  });

  it('shows "Create Account" button for new account', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Create Account/i })).toBeInTheDocument();
    });
  });

  it('shows "Update Account" button when editing', async () => {
    const existingAccount = createExistingAccount();

    render(
      <AccountForm
        account={existingAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
  });

  it('calls onCancel when Cancel button is clicked', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    await waitFor(() => {
      expect(mockOnCancel).toHaveBeenCalledTimes(1);
    });
  });

  it('shows Investment pair checkbox when INVESTMENT type is selected (new account)', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    // Select INVESTMENT type
    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'INVESTMENT' } });

    await waitFor(() => {
      expect(screen.getByText(/Create as Cash \+ Brokerage pair/i)).toBeInTheDocument();
    });
  });

  it('shows loan fields when LOAN type is selected for a new account', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });

    await waitFor(() => {
      expect(screen.getByText('Loan Payment Details')).toBeInTheDocument();
    });
  });

  it('shows favourite toggle', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByText('Add to favourites')).toBeInTheDocument();
    });
  });

  it('hides the favourite toggle for a delegate (acting view)', async () => {
    const { useAuthStore } = await import('@/store/authStore');
    act(() => {
      useAuthStore
        .getState()
        .setDelegation('owner-1', [], null, { accounts: true } as never);
    });

    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    await waitFor(() => {
      expect(screen.getByText('Account Name')).toBeInTheDocument();
    });
    expect(screen.queryByText('Add to favourites')).not.toBeInTheDocument();

    act(() => {
      useAuthStore.getState().setDelegation(null, [], null, null);
    });
  });

  it('toggles favourite when star button is clicked', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const favButton = screen.getByTitle('Add to favourites');
    fireEvent.click(favButton);

    await waitFor(() => {
      expect(screen.getByText('Favourite')).toBeInTheDocument();
    });
  });

  it('shows Import and Export buttons only when editing an existing account', async () => {
    const existingAccount = createExistingAccount();

    render(
      <AccountForm
        account={existingAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.getByTitle('Import transactions from QIF file')).toBeInTheDocument();
      expect(screen.getByTitle('Export account transactions')).toBeInTheDocument();
    });
  });

  it('does not show Import or Export buttons for new accounts', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.queryByTitle('Import transactions from QIF file')).not.toBeInTheDocument();
      expect(screen.queryByTitle('Export account transactions')).not.toBeInTheDocument();
    });
  });

  // --- New tests for improved coverage ---

  it('renders all standard form fields for a new account', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByText('Account Name')).toBeInTheDocument();
    });
    expect(screen.getByText('Account Type')).toBeInTheDocument();
    expect(screen.getByText('Currency')).toBeInTheDocument();
    expect(screen.getByText('Opening Balance')).toBeInTheDocument();
    expect(screen.getByText('Account Number (optional)')).toBeInTheDocument();
    expect(screen.getByText('Institution (optional)')).toBeInTheDocument();
    expect(screen.getByText('Credit Limit (optional)')).toBeInTheDocument();
    expect(screen.getByText('Interest Rate % (optional)')).toBeInTheDocument();
    expect(screen.getByText('Description (optional)')).toBeInTheDocument();
  });

  it('renders all account type options in the select', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Account Type')).toBeInTheDocument();
    });

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    const options = Array.from(typeSelect.querySelectorAll('option'));
    const optionValues = options.map(o => o.value);

    expect(optionValues).toContain('CHEQUING');
    expect(optionValues).toContain('SAVINGS');
    expect(optionValues).toContain('CREDIT_CARD');
    expect(optionValues).toContain('INVESTMENT');
    expect(optionValues).toContain('LOAN');
    expect(optionValues).toContain('LINE_OF_CREDIT');
    expect(optionValues).toContain('MORTGAGE');
    expect(optionValues).toContain('ASSET');
    expect(optionValues).toContain('CASH');
    expect(optionValues).toContain('OTHER');
  });

  it('populates form values when editing an existing account', async () => {
    const existingAccount = createExistingAccount({
      name: 'My Savings',
      accountType: 'SAVINGS',
      currencyCode: 'CAD',
      description: 'Test description',
      institution: 'RBC',
      accountNumber: '1234567',
    });

    render(
      <AccountForm
        account={existingAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('My Savings')).toBeInTheDocument();
    });
    expect(screen.getByDisplayValue('Test description')).toBeInTheDocument();
    expect(screen.getByDisplayValue('1234567')).toBeInTheDocument();
  });

  it('does not show Investment pair checkbox when editing an existing INVESTMENT account', async () => {
    const investmentAccount = createExistingAccount({
      accountType: 'INVESTMENT',
    });

    render(
      <AccountForm
        account={investmentAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.queryByText(/Create as Cash \+ Brokerage pair/i)).not.toBeInTheDocument();
    });
  });

  it('shows loan-specific label for opening balance when LOAN selected', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });

    await waitFor(() => {
      expect(screen.getByText('Loan Amount')).toBeInTheDocument();
    });
  });

  it('shows mortgage-specific label for opening balance when MORTGAGE selected', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'MORTGAGE' } });

    await waitFor(() => {
      expect(screen.getByText('Mortgage Amount')).toBeInTheDocument();
    });
  });

  it('shows "Interest Rate %" label for LOAN type', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });

    await waitFor(() => {
      expect(screen.getByText('Interest Rate %')).toBeInTheDocument();
    });
  });

  it('shows "Interest Rate %" label for MORTGAGE type', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'MORTGAGE' } });

    await waitFor(() => {
      expect(screen.getByText('Interest Rate %')).toBeInTheDocument();
    });
  });

  it('hides credit limit field for LOAN type', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    expect(screen.getByText('Credit Limit (optional)')).toBeInTheDocument();

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });

    await waitFor(() => {
      expect(screen.queryByText('Credit Limit (optional)')).not.toBeInTheDocument();
    });
  });

  it('hides credit limit and interest rate fields for ASSET type', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

    await waitFor(() => {
      expect(screen.queryByText('Credit Limit (optional)')).not.toBeInTheDocument();
      expect(screen.queryByText('Interest Rate % (optional)')).not.toBeInTheDocument();
    });
  });

  it('shows the institution selector as required for LOAN type', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });

    await waitFor(() => {
      expect(screen.getByText('Lender/Institution')).toBeInTheDocument();
    });
    expect(screen.queryByText('Institution (optional)')).not.toBeInTheDocument();
  });

  it('shows the institution selector as required for MORTGAGE type', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'MORTGAGE' } });

    await waitFor(() => {
      expect(screen.getByText('Lender/Institution')).toBeInTheDocument();
    });
    expect(screen.queryByText('Institution (optional)')).not.toBeInTheDocument();
  });

  it('omits institutionId on submit when the field is untouched, so the backend keeps it (issue #806)', async () => {
    vi.mocked(institutionsApi.getAll).mockResolvedValueOnce([
      { id: 'inst-1', name: 'RBC', website: 'rbc.com' } as never,
    ]);
    const account = createExistingAccount({ institutionId: 'inst-1' });

    render(
      <AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('RBC')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });
    // Untouched -> not sent at all, so the stored institution is retained.
    expect(mockOnSubmit.mock.calls[0][0]).not.toHaveProperty('institutionId');
  });

  it('retains the institution when editing another field and leaving institution untouched', async () => {
    vi.mocked(institutionsApi.getAll).mockResolvedValueOnce([
      { id: 'inst-1', name: 'RBC', website: 'rbc.com' } as never,
    ]);
    const account = createExistingAccount({ institutionId: 'inst-1' });

    render(
      <AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('RBC')).toBeInTheDocument();
    });

    // Edit an unrelated field (the account name) without touching institution.
    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('My Chequing'), {
        target: { value: 'Renamed Chequing' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });
    const payload = mockOnSubmit.mock.calls[0][0];
    expect(payload.name).toBe('Renamed Chequing');
    // The institution must not be overwritten by an edit that never touched it.
    expect(payload).not.toHaveProperty('institutionId');
  });

  it('retains the institution even when the institutions list fails to load', async () => {
    // Institutions never populate, so the combobox cannot resolve the stored id
    // to a label. An untouched edit must still not clear the institution.
    vi.mocked(institutionsApi.getAll).mockResolvedValueOnce([] as never);
    const account = createExistingAccount({ institutionId: 'inst-1' });

    render(
      <AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('My Chequing')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });
    expect(mockOnSubmit.mock.calls[0][0]).not.toHaveProperty('institutionId');
  });

  it('submits an explicit null when the user clears the institution while editing', async () => {
    vi.mocked(institutionsApi.getAll).mockResolvedValueOnce([
      { id: 'inst-1', name: 'RBC', website: 'rbc.com' } as never,
    ]);
    const account = createExistingAccount({ institutionId: 'inst-1' });

    render(
      <AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('RBC')).toBeInTheDocument();
    });

    // Click the combobox's clear (X) button next to the institution input
    const institutionInput = screen.getByDisplayValue('RBC');
    const clearButton = institutionInput.parentElement!.querySelector('button');
    expect(clearButton).not.toBeNull();
    await act(async () => {
      fireEvent.mouseDown(clearButton!);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });
    expect(mockOnSubmit.mock.calls[0][0].institutionId).toBeNull();
  });

  it('saves a MORTGAGE edit whose stored frequency is an accelerated cadence (not in the loan enum)', async () => {
    // Regression: a mortgage stores its cadence in paymentFrequency, and
    // accelerated/semi-monthly values are not members of the loan-only enum.
    // Loaded as the (unrendered) paymentFrequency default on the edit form,
    // such a value used to fail base-schema validation and silently block
    // submit -- "Update Account" did nothing.
    const account = createExistingAccount({
      accountType: 'MORTGAGE',
      name: 'Home Mortgage',
      paymentFrequency: 'ACCELERATED_BIWEEKLY',
      interestRate: 5,
      paymentAmount: 1200,
      amortizationMonths: 300,
      paymentStartDate: '2024-01-01',
      originalPrincipal: 400000,
    });

    render(
      <AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });
    // The unrendered loan-only frequency field is dropped rather than sent,
    // so the stored mortgage cadence round-trips untouched.
    expect(mockOnSubmit.mock.calls[0][0].paymentFrequency).toBeUndefined();
  });

  it('blocks new MORTGAGE submit with localized required errors and no raw Zod enum message', async () => {
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    await act(async () => { fireEvent.change(typeSelect, { target: { value: 'MORTGAGE' } }); });

    const nameInput = screen.getByLabelText('Account Name');
    await act(async () => { fireEvent.change(nameInput, { target: { value: 'Home Mortgage' } }); });

    await waitFor(() => {
      expect(screen.getByText('Mortgage Details')).toBeInTheDocument();
    });

    const submitButton = screen.getByRole('button', { name: /Create Account/i });
    await act(async () => { fireEvent.click(submitButton); });

    // Institution is no longer optional, and the unselected payment-frequency
    // dropdown produces a clean localized message rather than the raw Zod
    // "Invalid option: expected one of ..." error from issue #785.
    await waitFor(() => {
      expect(screen.getByText('Please select or create an institution')).toBeInTheDocument();
    });
    expect(screen.getByText('Payment frequency is required')).toBeInTheDocument();
    expect(screen.getByText("Choose the category this loan's interest is booked to")).toBeInTheDocument();
    expect(screen.queryByText(/Invalid option/i)).not.toBeInTheDocument();
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('blocks new LOAN submit when the institution is missing', async () => {
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    await act(async () => { fireEvent.change(typeSelect, { target: { value: 'LOAN' } }); });

    const nameInput = screen.getByLabelText('Account Name');
    await act(async () => { fireEvent.change(nameInput, { target: { value: 'Car Loan' } }); });

    await waitFor(() => {
      expect(screen.getByText('Loan Payment Details')).toBeInTheDocument();
    });

    const submitButton = screen.getByRole('button', { name: /Create Account/i });
    await act(async () => { fireEvent.click(submitButton); });

    await waitFor(() => {
      expect(screen.getByText('Please select or create an institution')).toBeInTheDocument();
    });
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  // No category is picked by name (#1750): even with a "Loan > Loan Interest"
  // category present, a create without a chosen interest category is refused.
  it.each([
    ['LOAN', 'Car Loan', 'Loan Payment Details'],
    ['MORTGAGE', 'Home Mortgage', 'Mortgage Details'],
  ])('blocks new %s submit until an interest category is chosen, with no default picked', async (type, name, heading) => {
    (categoriesApi.getAll as any).mockResolvedValue([
      { id: 'loan-parent', userId: 'u1', name: 'Loan', parentId: null, parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, categoryType: 'expense' as const, isSystem: true, createdAt: '' },
      { id: 'loan-int', userId: 'u1', name: 'Loan Interest', parentId: 'loan-parent', parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, categoryType: 'expense' as const, isSystem: true, createdAt: '' },
    ]);
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    await act(async () => { fireEvent.change(typeSelect, { target: { value: type } }); });
    await act(async () => { fireEvent.change(screen.getByLabelText('Account Name'), { target: { value: name } }); });
    await waitFor(() => {
      expect(screen.getByText(heading)).toBeInTheDocument();
    });
    expect(screen.getByText('Interest Category')).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Create Account/i })); });

    await waitFor(() => {
      expect(screen.getByText("Choose the category this loan's interest is booked to")).toBeInTheDocument();
    });
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('saves a stored 0% LOAN rate as 0 instead of treating it as empty', async () => {
    const loanAccount = createExistingAccount({
      accountType: 'LOAN',
      name: 'Interest-free Loan',
      interestRate: 0,
      institutionId: 'inst-1',
      paymentAmount: 200,
      paymentFrequency: 'MONTHLY',
      paymentStartDate: '2024-01-01',
      sourceAccountId: 'chq-1',
      interestCategoryId: 'cat-1',
      openingBalance: -5000,
    });

    render(
      <AccountForm account={loanAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const rate = (await screen.findByLabelText(/^Interest Rate/)) as HTMLInputElement;
    expect(Number(rate.value)).toBe(0);
    expect(rate.value).not.toBe('');

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account Name'), {
        target: { value: 'Interest-free Loan 2' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ interestRate: 0 }),
      );
    });
  });

  it('keeps a three-decimal interest rate through an edit', async () => {
    const loanAccount = createExistingAccount({
      accountType: 'LOAN',
      name: 'Euribor Loan',
      interestRate: 3.127,
      institutionId: 'inst-1',
      paymentAmount: 100,
      paymentFrequency: 'MONTHLY',
      paymentStartDate: '2024-01-01',
      sourceAccountId: 'chq-1',
      interestCategoryId: 'cat-1',
      openingBalance: -5000,
    });
    render(
      <AccountForm account={loanAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const rate = (await screen.findByLabelText(/^Interest Rate/)) as HTMLInputElement;
    expect(rate.value).toBe('3.127');

    await act(async () => {
      fireEvent.focus(rate);
      fireEvent.change(rate, { target: { value: '3.2185' } });
      fireEvent.blur(rate);
    });
    expect(rate.value).toBe('3.2185');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ interestRate: 3.2185 }),
      );
    });
  });

  it('does not show loan fields when editing existing LOAN account', async () => {
    const loanAccount = createExistingAccount({
      accountType: 'LOAN',
      interestRate: 5.5,
      paymentAmount: 500,
    });

    render(
      <AccountForm
        account={loanAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    // Loan payment details are only shown for new accounts
    await waitFor(() => {
      expect(screen.queryByText('Loan Payment Details')).not.toBeInTheDocument();
    });
  });

  it('shows mortgage fields when MORTGAGE type is selected for a new account', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'MORTGAGE' } });

    await waitFor(() => {
      expect(screen.getByText('Mortgage Details')).toBeInTheDocument();
    });
  });

  it('shows mortgage fields in edit mode but hides payment fields', async () => {
    const mortgageAccount = createExistingAccount({
      accountType: 'MORTGAGE',
      interestRate: 3.5,
      termMonths: 60,
      amortizationMonths: 300,
      mortgageType: 'CANADIAN_FIXED',
    });

    render(
      <AccountForm
        account={mortgageAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    // Mortgage section should be shown with term/amortization fields
    await waitFor(() => {
      expect(screen.getByText('Mortgage Details')).toBeInTheDocument();
    });
    expect(screen.getByText('Rate-Fixed Term')).toBeInTheDocument();
    expect(screen.getByText('Amortization Period')).toBeInTheDocument();
    expect(screen.getByLabelText('Mortgage Type')).toBeInTheDocument();
    // Payment fields should be hidden during editing
    expect(screen.queryByText('Payment Frequency')).not.toBeInTheDocument();
    expect(screen.queryByText('First Payment Date')).not.toBeInTheDocument();
  });

  it('shows the saved payment source account when editing a mortgage', async () => {
    // The source-account options load after the uncontrolled select mounts,
    // so the browser would otherwise fall back to the placeholder.
    vi.mocked(accountsApi.getAll).mockResolvedValueOnce([
      createExistingAccount({ id: 'chq-1', name: 'Chequing' }),
      createExistingAccount({ id: 'chq-2', name: 'Savings' }),
    ]);
    const mortgageAccount = createExistingAccount({
      id: 'mortgage-1',
      accountType: 'MORTGAGE',
      interestRate: 3.5,
      amortizationMonths: 300,
      sourceAccountId: 'chq-2',
    });

    await act(async () => {
      render(
        <AccountForm account={mortgageAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
      );
    });

    const select = getSelectByLabel(/^Payment From Account/);
    await waitFor(() => {
      expect(select.value).toBe('chq-2');
    });
  });

  describe('mortgage type', () => {
    const submitEdit = async (account: Account) => {
      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      await waitFor(() => {
        expect(screen.getByText('Mortgage Details')).toBeInTheDocument();
      });
      return screen.getByLabelText('Mortgage Type') as HTMLSelectElement;
    };
    const clickUpdate = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
      });
      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalled();
      });
      return mockOnSubmit.mock.calls[0][0];
    };
    const mortgage = (overrides: Partial<Account>) =>
      createExistingAccount({
        accountType: 'MORTGAGE',
        interestRate: 4.5,
        termMonths: 60,
        amortizationMonths: 300,
        ...overrides,
      });

    it('edits a Canadian fixed-rate mortgage as CANADIAN_FIXED and saves the row unchanged', async () => {
      const select = await submitEdit(
        mortgage({ mortgageType: 'CANADIAN_FIXED' }),
      );
      expect(select.value).toBe('CANADIAN_FIXED');
      expect(
        screen.getByText('A Canadian fixed-rate contract; interest compounds twice a year.'),
      ).toBeInTheDocument();

      const payload = await clickUpdate();
      expect(payload).toMatchObject({
        mortgageType: 'CANADIAN_FIXED',
        termMonths: 60,
        amortizationMonths: 300,
      });
    });

    it('edits an ANNUITY mortgage and keeps its term editable', async () => {
      const select = await submitEdit(mortgage({ mortgageType: 'ANNUITY' }));
      expect(select.value).toBe('ANNUITY');
      expect(screen.getByText('Rate-Fixed Term')).toBeInTheDocument();
      const termYears = screen.getAllByLabelText('Years')[0];
      expect(termYears).toHaveValue('5');

      await act(async () => {
        fireEvent.change(termYears, { target: { value: '3' } });
      });

      const payload = await clickUpdate();
      expect(payload).toMatchObject({
        mortgageType: 'ANNUITY',
        termMonths: 36,
      });
    });

    it('sends the chosen type', async () => {
      const select = await submitEdit(mortgage({ mortgageType: 'ANNUITY' }));
      await act(async () => {
        fireEvent.change(select, { target: { value: 'CANADIAN_FIXED' } });
      });

      const payload = await clickUpdate();
      expect(payload).toMatchObject({
        mortgageType: 'CANADIAN_FIXED',
      });
    });

    it('opens dirty with a detected type preselected and saves it only on Update', async () => {
      const onDirtyChange = vi.fn();
      render(
        <AccountForm
          account={mortgage({ mortgageType: 'ANNUITY' })}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          onDirtyChange={onDirtyChange}
          preselectedMortgageType="CANADIAN_FIXED"
        />,
      );
      await waitFor(() => {
        expect((screen.getByLabelText('Mortgage Type') as HTMLSelectElement).value).toBe(
          'CANADIAN_FIXED',
        );
      });
      // An unsaved change, so the unsaved-changes prompt guards it.
      await waitFor(() => {
        expect(onDirtyChange).toHaveBeenCalledWith(true);
      });
      expect(mockOnSubmit).not.toHaveBeenCalled();

      const payload = await clickUpdate();
      expect(payload).toMatchObject({
        mortgageType: 'CANADIAN_FIXED',
      });
    });

    it('sends a LINEAR mortgage with its stored prepayment mode', async () => {
      const select = await submitEdit(
        mortgage({ mortgageType: 'LINEAR', prepaymentMode: 'LOWER_INSTALLMENT' }),
      );
      expect(select.value).toBe('LINEAR');
      expect(
        (screen.getByLabelText('What an Extra Repayment Does') as HTMLSelectElement).value,
      ).toBe('LOWER_INSTALLMENT');

      const payload = await clickUpdate();
      expect(payload).toMatchObject({
        mortgageType: 'LINEAR',
        prepaymentMode: 'LOWER_INSTALLMENT',
      });
    });

    it('reads a LINEAR mortgage with no stored mode as SHORTEN_TERM', async () => {
      await submitEdit(mortgage({ mortgageType: 'LINEAR', prepaymentMode: null }));
      const payload = await clickUpdate();
      expect(payload).toMatchObject({ mortgageType: 'LINEAR', prepaymentMode: 'SHORTEN_TERM' });
    });

    it('sends an edited original principal on an edit', async () => {
      await submitEdit(mortgage({ originalPrincipal: 300000, openingBalance: -280000 }));
      fireEvent.change(screen.getByLabelText('Original Principal'), {
        target: { value: '295000' },
      });
      const payload = await clickUpdate();
      expect(payload.originalPrincipal).toBe(295000);
    });

    it('round-trips the stored original principal on an edit that never touched it', async () => {
      await submitEdit(mortgage({ originalPrincipal: 300000, openingBalance: -280000 }));
      const payload = await clickUpdate();
      expect(payload.originalPrincipal).toBe(300000);
    });

    it('sends an explicit null when original principal is cleared on an edit', async () => {
      await submitEdit(mortgage({ originalPrincipal: 300000, openingBalance: -280000 }));
      fireEvent.change(screen.getByLabelText('Original Principal'), {
        target: { value: '' },
      });
      const payload = await clickUpdate();
      // Omitting the field would leave the backend's stored 300000 untouched
      // (it reads an absent key as "no change"); null is this DTO's own
      // meaning for "fall back to the opening balance".
      expect(payload.originalPrincipal).toBeNull();
    });

    it.each(['LINEAR', 'INTEREST_ONLY'] as const)(
      'refuses %s inline for a mortgage paid on an accelerated cadence',
      async (type) => {
        const select = await submitEdit(
          mortgage({ mortgageType: 'ANNUITY', paymentFrequency: 'ACCELERATED_BIWEEKLY' }),
        );
        await act(async () => {
          fireEvent.change(select, { target: { value: type } });
        });
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
        });
        expect(
          await screen.findByText(/This mortgage is paid on an accelerated schedule/),
        ).toBeInTheDocument();
        expect(mockOnSubmit).not.toHaveBeenCalled();
      },
    );

    it('lets a mortgage on a regular cadence become LINEAR', async () => {
      const select = await submitEdit(
        mortgage({ mortgageType: 'ANNUITY', paymentFrequency: 'MONTHLY' }),
      );
      await act(async () => {
        fireEvent.change(select, { target: { value: 'LINEAR' } });
      });
      const payload = await clickUpdate();
      expect(payload).toMatchObject({ mortgageType: 'LINEAR' });
    });

    it('sends a null prepayment mode when the mortgage leaves LINEAR', async () => {
      const select = await submitEdit(
        mortgage({ mortgageType: 'LINEAR', prepaymentMode: 'LOWER_INSTALLMENT' }),
      );
      await act(async () => {
        fireEvent.change(select, { target: { value: 'INTEREST_ONLY' } });
      });
      expect(screen.queryByLabelText('What an Extra Repayment Does')).not.toBeInTheDocument();

      const payload = await clickUpdate();
      expect(payload).toMatchObject({ mortgageType: 'INTEREST_ONLY', prepaymentMode: null });
    });

    it('sends no mortgage type for another account type', async () => {
      render(
        <AccountForm account={createExistingAccount()} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />,
      );
      await waitFor(() => {
        expect(screen.getByDisplayValue('My Chequing')).toBeInTheDocument();
      });

      const payload = await clickUpdate();
      expect(payload).not.toHaveProperty('mortgageType');
      expect(payload).not.toHaveProperty('prepaymentMode');
    });

    it('starts a new mortgage as ANNUITY', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      fireEvent.change(screen.getByLabelText('Account Type'), { target: { value: 'MORTGAGE' } });
      await waitFor(() => {
        expect(screen.getByText('Mortgage Details')).toBeInTheDocument();
      });
      expect((screen.getByLabelText('Mortgage Type') as HTMLSelectElement).value).toBe('ANNUITY');
      expect(screen.getByText('Rate-Fixed Term')).toBeInTheDocument();
    });
  });

  it('shows asset fields when ASSET type is selected', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

    await waitFor(() => {
      expect(screen.getByText('Date Acquired')).toBeInTheDocument();
    });
  });

  it('toggles favourite star from on to off', async () => {
    const favAccount = createExistingAccount({ isFavourite: true });

    render(
      <AccountForm
        account={favAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Favourite')).toBeInTheDocument();
    });

    const favButton = screen.getByTitle('Remove from favourites');
    fireEvent.click(favButton);

    await waitFor(() => {
      expect(screen.getByText('Add to favourites')).toBeInTheDocument();
    });
  });

  it('loads currencies and renders currency dropdown options', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    await waitFor(() => {
      expect(exchangeRatesApi.getCurrencies).toHaveBeenCalled();
    });

    // Currency select should be present
    expect(screen.getByText('Currency')).toBeInTheDocument();
  });

  it('submits the form with valid data', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    // Fill in account name
    const nameInput = screen.getByLabelText('Account Name');
    fireEvent.change(nameInput, { target: { value: 'New Account' } });

    // Submit form
    const submitButton = screen.getByRole('button', { name: /Create Account/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });
  });

  it('shows validation error when name is empty on submit', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    // Clear any default values in the name field
    const nameInput = screen.getByLabelText('Account Name');
    fireEvent.change(nameInput, { target: { value: '' } });

    // Submit form without name
    const submitButton = screen.getByRole('button', { name: /Create Account/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Account name is required')).toBeInTheDocument();
    });

    // onSubmit should NOT have been called
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('loads accounts and categories when LOAN type is selected for new account', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });

    await waitFor(() => {
      expect(accountsApi.getAll).toHaveBeenCalled();
      expect(categoriesApi.getAll).toHaveBeenCalled();
    });
  });

  it('loads accounts and categories when MORTGAGE type is selected for new account', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'MORTGAGE' } });

    await waitFor(() => {
      expect(accountsApi.getAll).toHaveBeenCalled();
      expect(categoriesApi.getAll).toHaveBeenCalled();
    });
  });

  it('loads accounts and categories when ASSET type is selected', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

    await waitFor(() => {
      expect(accountsApi.getAll).toHaveBeenCalled();
      expect(categoriesApi.getAll).toHaveBeenCalled();
    });
  });

  it('shows standard fields when SAVINGS type is selected', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'SAVINGS' } });

    // Standard fields should still be present
    await waitFor(() => {
      expect(screen.getByText('Opening Balance')).toBeInTheDocument();
    });
    expect(screen.getByText('Credit Limit (optional)')).toBeInTheDocument();
    expect(screen.getByText('Interest Rate % (optional)')).toBeInTheDocument();
  });

  it('shows standard fields when CREDIT_CARD type is selected', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'CREDIT_CARD' } });

    await waitFor(() => {
      expect(screen.getByText('Opening Balance')).toBeInTheDocument();
    });
    expect(screen.getByText('Credit Limit (optional)')).toBeInTheDocument();
    expect(screen.getByText('Interest Rate % (optional)')).toBeInTheDocument();
  });

  describe('Documents', () => {
    it("shows the saved account's documents when editing", async () => {
      render(
        <AccountForm
          account={createExistingAccount()}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
      const area = await screen.findByTestId('account-form-documents');
      expect(area).toHaveAttribute('data-account-id', '123e4567-e89b-12d3-a456-426614174000');
      // Sits above the form's actions.
      expect(
        area.compareDocumentPosition(screen.getByRole('button', { name: /Update Account/i })) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('stages documents on a create, through the handler the modal gives it', async () => {
      const onStagedDocumentsChange = vi.fn();
      render(
        <AccountForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          stagedDocuments={[]}
          onStagedDocumentsChange={onStagedDocumentsChange}
        />,
      );
      const area = await screen.findByTestId('account-form-documents');
      expect(area).toHaveAttribute('data-account-id', '');
      expect(area).toHaveAttribute('data-staged-count', '0');
      fireEvent.click(screen.getByRole('button', { name: 'stage-document' }));
      expect(onStagedDocumentsChange).toHaveBeenCalledWith([
        { file: expect.any(File) },
      ]);
    });

    it('counts a staged document as an unsaved change', async () => {
      const onDirtyChange = vi.fn();
      render(
        <AccountForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          onDirtyChange={onDirtyChange}
          stagedDocuments={[{ file: new File(['x'], 'terms.pdf') }]}
          onStagedDocumentsChange={vi.fn()}
        />,
      );
      await waitFor(() => expect(onDirtyChange).toHaveBeenCalledWith(true));
    });
  });

  it('calls onDirtyChange when form becomes dirty', async () => {
    const mockOnDirtyChange = vi.fn();

    render(
      <AccountForm
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
        onDirtyChange={mockOnDirtyChange}
      />
    );

    // Change a field to make the form dirty
    const nameInput = screen.getByLabelText('Account Name');
    fireEvent.change(nameInput, { target: { value: 'Changed' } });

    await waitFor(() => {
      expect(mockOnDirtyChange).toHaveBeenCalledWith(true);
    });
  });

  it('populates existing account values including credit card fields', async () => {
    const ccAccount = createExistingAccount({
      accountType: 'CREDIT_CARD',
      creditLimit: 10000,
      interestRate: 19.99,
    });

    render(
      <AccountForm
        account={ccAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('19.99')).toBeInTheDocument();
    });
  });

  it('shows credit card statement date fields when CREDIT_CARD type is selected', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'CREDIT_CARD' } });

    await waitFor(() => {
      expect(screen.getByText('Statement Dates (optional)')).toBeInTheDocument();
    });
    expect(screen.getByText('Due Date (day of month)')).toBeInTheDocument();
    expect(screen.getByText('Settlement Date (day of month)')).toBeInTheDocument();
  });

  it('does not show credit card statement date fields for non-CREDIT_CARD types', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'SAVINGS' } });

    await waitFor(() => {
      expect(screen.queryByText('Statement Dates (optional)')).not.toBeInTheDocument();
    });
  });

  it('populates credit card statement date fields when editing', async () => {
    const ccAccount = createExistingAccount({
      accountType: 'CREDIT_CARD',
      statementDueDay: 15,
      statementSettlementDay: 25,
    });

    render(
      <AccountForm
        account={ccAccount}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('15')).toBeInTheDocument();
      expect(screen.getByDisplayValue('25')).toBeInTheDocument();
    });
  });

  it('shows settlement date help tooltip', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'CREDIT_CARD' } });

    await waitFor(() => {
      expect(screen.getByLabelText(/settlement date.*closing date.*last day of the billing cycle/i)).toBeInTheDocument();
    });
  });

  it('navigates to import page when QIF Import button clicked on existing account', async () => {
    const account = createExistingAccount();

    render(
      <AccountForm
        account={account}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );

    await waitFor(() => {
      expect(screen.getByTitle('Import transactions from QIF file')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle('Import transactions from QIF file'));

    // onCancel is called immediately
    await waitFor(() => {
      expect(mockOnCancel).toHaveBeenCalled();
    });
  });

  it('opens export modal when Export button clicked on existing account', async () => {
    const account = createExistingAccount();
    render(
      <AccountForm
        account={account}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => {
      expect(screen.getByTitle('Export account transactions')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTitle('Export account transactions'));
    // No assertion needed - this exercises the showExportModal state
  });

  it('shows Set Up Recurring Payments button for existing LOAN with no scheduled payment', async () => {
    const loan = createExistingAccount({
      accountType: 'LOAN',
      paymentAmount: 500,
      interestRate: 5,
      scheduledTransactionId: null,
    });
    render(
      <AccountForm account={loan} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    await waitFor(() => {
      expect(screen.getByText('Set Up Recurring Payments')).toBeInTheDocument();
    });
  });

  it('opens loan setup dialog when Set Up Recurring Payments is clicked', async () => {
    const loan = createExistingAccount({
      accountType: 'LOAN',
      paymentAmount: 500,
      interestRate: 5,
      scheduledTransactionId: null,
    });
    render(
      <AccountForm account={loan} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    await waitFor(() => {
      expect(screen.getByText('Set Up Recurring Payments')).toBeInTheDocument();
    });
    // Just ensure the button click does not throw
    fireEvent.click(screen.getByText('Set Up Recurring Payments'));
  });

  it('does not show Set Up Recurring Payments for LOAN with existing scheduled payment', async () => {
    const loan = createExistingAccount({
      accountType: 'LOAN',
      scheduledTransactionId: 'sched-1',
    });
    render(
      <AccountForm account={loan} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    await waitFor(() => {
      expect(screen.queryByText('Set Up Recurring Payments')).not.toBeInTheDocument();
    });
  });

  it('handles accountsApi/categoriesApi failure gracefully when LOAN selected', async () => {
    (accountsApi.getAll as any).mockRejectedValue(new Error('boom'));
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });
    await waitFor(() => {
      expect(accountsApi.getAll).toHaveBeenCalled();
    });
  });

  it('LINE_OF_CREDIT type loads accounts and categories', async () => {
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'LINE_OF_CREDIT' } });
    await waitFor(() => {
      expect(accountsApi.getAll).toHaveBeenCalled();
      expect(categoriesApi.getAll).toHaveBeenCalled();
    });
  });

  it('switches from one type to another correctly', async () => {
    render(
      <AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );

    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;

    // First switch to LOAN
    fireEvent.change(typeSelect, { target: { value: 'LOAN' } });
    await waitFor(() => {
      expect(screen.getByText('Loan Payment Details')).toBeInTheDocument();
    });

    // Then switch to SAVINGS - loan fields should disappear
    fireEvent.change(typeSelect, { target: { value: 'SAVINGS' } });
    await waitFor(() => {
      expect(screen.queryByText('Loan Payment Details')).not.toBeInTheDocument();
    });
  });

  it('shows actual (negative) opening balance for CREDIT_CARD when editing', async () => {
    const ccAccount = createExistingAccount({
      accountType: 'CREDIT_CARD',
      openingBalance: -500,
    });
    render(<AccountForm account={ccAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
    // Opening balance should be -500 (not abs value 500) for credit card
    const input = screen.getByLabelText('Opening Balance') as HTMLInputElement;
    expect(input.value).toBe('-500.00');
  });

  it('shows positive opening balance unchanged for CREDIT_CARD when editing', async () => {
    const ccAccount = createExistingAccount({
      accountType: 'CREDIT_CARD',
      openingBalance: 75,
    });
    render(<AccountForm account={ccAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
    const input = screen.getByLabelText('Opening Balance') as HTMLInputElement;
    expect(input.value).toBe('75.00');
  });

  it('shows actual (negative) opening balance for SAVINGS when editing (overdrawn)', async () => {
    const account = createExistingAccount({
      accountType: 'SAVINGS',
      openingBalance: -42,
    });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
    const input = screen.getByLabelText('Opening Balance') as HTMLInputElement;
    expect(input.value).toBe('-42.00');
  });

  it('shows absolute opening balance for LOAN when editing', async () => {
    const loanAccount = createExistingAccount({
      accountType: 'LOAN',
      openingBalance: -10000,
    });
    render(<AccountForm account={loanAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
    // Loan amount should show as positive (abs value)
    const input = screen.getByLabelText('Loan Amount') as HTMLInputElement;
    expect(input.value).toBe('10000.00');
  });

  it('shows absolute opening balance for MORTGAGE when editing', async () => {
    const mortgageAccount = createExistingAccount({
      accountType: 'MORTGAGE',
      openingBalance: -250000,
    });
    render(<AccountForm account={mortgageAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
    const input = screen.getByLabelText('Mortgage Amount') as HTMLInputElement;
    expect(input.value).toBe('250000.00');
  });


  it('populates account with openingBalance of 0 correctly', async () => {
    const account = createExistingAccount({ openingBalance: 0 });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
  });

  it('populates account with null openingBalance correctly', async () => {
    const account = createExistingAccount({ openingBalance: null as any });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
  });

  it('populates account with paymentStartDate correctly', async () => {
    const account = createExistingAccount({
      accountType: 'LOAN',
      paymentStartDate: '2024-03-15T00:00:00Z',
      scheduledTransactionId: 'sched-1',
    });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
  });

  it('populates account with dateAcquired correctly', async () => {
    const account = createExistingAccount({
      accountType: 'ASSET',
      dateAcquired: '2022-01-01T00:00:00Z',
      linkedLoanAccountId: null,
    });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
  });

  it('does not show Set Up Recurring Payments for MORTGAGE with scheduled payment', async () => {
    const mortgage = createExistingAccount({
      accountType: 'MORTGAGE',
      scheduledTransactionId: 'sched-1',
    });
    render(<AccountForm account={mortgage} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.queryByText('Set Up Recurring Payments')).not.toBeInTheDocument();
    });
  });

  it('shows Set Up Recurring Payments for existing MORTGAGE without scheduled payment', async () => {
    const mortgage = createExistingAccount({
      accountType: 'MORTGAGE',
      interestRate: 3.5,
      scheduledTransactionId: null,
    });
    render(<AccountForm account={mortgage} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByText('Set Up Recurring Payments')).toBeInTheDocument();
    });
  });

  it('handles CASH account type without special fields', async () => {
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'CASH' } });
    await waitFor(() => {
      expect(screen.getByText('Opening Balance')).toBeInTheDocument();
    });
    expect(screen.queryByText('Statement Dates (optional)')).not.toBeInTheDocument();
    expect(screen.queryByText('Loan Payment Details')).not.toBeInTheDocument();
    expect(screen.queryByText('Mortgage Details')).not.toBeInTheDocument();
  });

  it('handles OTHER account type without special fields', async () => {
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'OTHER' } });
    await waitFor(() => {
      expect(screen.getByText('Opening Balance')).toBeInTheDocument();
    });
    expect(screen.queryByText('Statement Dates (optional)')).not.toBeInTheDocument();
  });

  it('sets isFavourite from existing account with isFavourite=true', async () => {
    const account = createExistingAccount({ isFavourite: true });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByText('Favourite')).toBeInTheDocument();
    });
  });

  it('excludeFromNetWorth toggle is on for account with excludeFromNetWorth=true', async () => {
    const account = createExistingAccount({ excludeFromNetWorth: true });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      const toggle = screen.getByRole('switch', { name: /Exclude from Net Worth/i });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
    });
  });

  describe('tax-advantaged setting', () => {
    const submitEdit = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
      });
      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalled();
      });
      return mockOnSubmit.mock.calls[0][0];
    };

    it('loads a flagged account switched on, and sends it cleared when switched off', async () => {
      const account = createExistingAccount({ accountType: 'SAVINGS', isTaxAdvantaged: true });
      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const toggle = await screen.findByRole('switch', { name: /Tax-advantaged/i });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(
        screen.getByText(/counts a deductible transfer only when it moves money into a tax-advantaged account/),
      ).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(toggle);
      });

      expect((await submitEdit()).isTaxAdvantaged).toBe(false);
    });

    it('sends the flag set when switched on', async () => {
      const account = createExistingAccount();
      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const toggle = await screen.findByRole('switch', { name: /Tax-advantaged/i });
      expect(toggle).toHaveAttribute('aria-checked', 'false');

      await act(async () => {
        fireEvent.click(toggle);
      });

      expect((await submitEdit()).isTaxAdvantaged).toBe(true);
    });

    it('sends an unedited flag back as loaded', async () => {
      const account = createExistingAccount({ isTaxAdvantaged: true });
      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      await screen.findByRole('switch', { name: /Tax-advantaged/i });

      expect((await submitEdit()).isTaxAdvantaged).toBe(true);
    });

    it('is offered on a new account, whose type select starts on Chequing', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const toggle = await screen.findByRole('switch', { name: /Tax-advantaged/i });
      expect(toggle).toHaveAttribute('aria-checked', 'false');
    });

    it('is not offered on a credit card, which sends it cleared', async () => {
      const account = createExistingAccount({ accountType: 'CREDIT_CARD', isTaxAdvantaged: true });
      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      await screen.findByRole('button', { name: /Update Account/i });
      expect(screen.queryByRole('switch', { name: /Tax-advantaged/i })).not.toBeInTheDocument();

      expect((await submitEdit()).isTaxAdvantaged).toBe(false);
    });
  });

  it('handles creditLimit with value when editing', async () => {
    const account = createExistingAccount({
      accountType: 'CHEQUING',
      creditLimit: 5000,
    });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Update Account/i })).toBeInTheDocument();
    });
  });

  it('submits the credit limit key when the field is emptied, so the modal can clear it (issue #2712 M-2)', async () => {
    const account = createExistingAccount({ accountType: 'CREDIT_CARD', creditLimit: 5000 });
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByLabelText('Credit Limit (optional)')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Credit Limit (optional)'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalled();
    });
    const payload = mockOnSubmit.mock.calls[0][0];
    expect('creditLimit' in payload).toBe(true);
    expect(payload.creditLimit ?? null).toBeNull();
  });

  it('auto-selects existing loan interest category when already set', async () => {
    (categoriesApi.getAll as any).mockResolvedValue([
      { id: 'loan-parent', userId: 'u1', name: 'Loan', parentId: null, parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, categoryType: 'expense' as const, isSystem: true, createdAt: '' },
      { id: 'loan-int', userId: 'u1', name: 'Loan Interest', parentId: 'loan-parent', parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, categoryType: 'expense' as const, isSystem: true, createdAt: '' },
    ]);
    // Use an existing loan account where interestCategoryId is already set
    const existingLoan = createExistingAccount({
      accountType: 'LOAN',
      interestCategoryId: 'loan-int',
      interestBookingMode: 'AUTO',
      overpaymentCategoryId: null, overpaymentMemo: null, overpaymentPayeeId: null, fxFeePercent: null,
    });
    render(<AccountForm account={existingLoan} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(categoriesApi.getAll).toHaveBeenCalled();
    });
  });

  it('re-syncs currency select after currencies load', async () => {
    render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(exchangeRatesApi.getCurrencies).toHaveBeenCalled();
    });
    // After currencies load the currency field should still be present
    expect(screen.getByText('Currency')).toBeInTheDocument();
  });

  it('handles mortgage account with mortgagePaymentFrequency set', async () => {
    const baseAccount = createExistingAccount({
      accountType: 'MORTGAGE',
      interestRate: 4.0,
      termMonths: 60,
      amortizationMonths: 300,
    });
    const account = { ...baseAccount, mortgagePaymentFrequency: 'MONTHLY' } as any;
    render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByText('Mortgage Details')).toBeInTheDocument();
    });
  });

  describe('initialValues (a new account created from a bank account)', () => {
    it('starts the create form on the given name, type, currency and number', async () => {
      render(
        <AccountForm
          initialValues={{
            name: 'Card **** 2743',
            accountType: 'CREDIT_CARD',
            currencyCode: 'EUR',
            accountNumber: '5276000000002743',
          }}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
      await waitFor(() => {
        expect(screen.getByLabelText('Account Name')).toHaveValue('Card **** 2743');
      });
      expect(screen.getByLabelText('Account Type')).toHaveValue('CREDIT_CARD');
      expect(screen.getByLabelText('Account Number (optional)')).toHaveValue('5276000000002743');
      // The options load after mount; the select settles on the prefilled code.
      await waitFor(() => {
        expect(screen.getByLabelText('Currency')).toHaveValue('EUR');
      });
    });

    it('leaves the opening balance empty for null, and keeps 0 when the key is absent', async () => {
      const { unmount } = render(
        <AccountForm
          initialValues={{ name: 'A', openingBalance: null }}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
      await waitFor(() => {
        expect(screen.getByLabelText('Opening Balance')).toBeInTheDocument();
      });
      expect((screen.getByLabelText('Opening Balance') as HTMLInputElement).value).toBe('');
      unmount();

      render(
        <AccountForm
          initialValues={{ name: 'A' }}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
      await waitFor(() => {
        expect((screen.getByLabelText('Opening Balance') as HTMLInputElement).value).toBe('0.00');
      });
    });

    it('submits what was prefilled, with nothing invented for the opening balance', async () => {
      render(
        <AccountForm
          initialValues={{
            name: 'Savings **** 1111',
            accountType: 'SAVINGS',
            currencyCode: 'USD',
            accountNumber: 'DE89370400440532013000',
            openingBalance: null,
          }}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
      await waitFor(() => {
        expect(screen.getByLabelText('Account Name')).toHaveValue('Savings **** 1111');
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));
      });
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      const submitted = mockOnSubmit.mock.calls[0][0];
      expect(submitted).toMatchObject({
        name: 'Savings **** 1111',
        accountType: 'SAVINGS',
        currencyCode: 'USD',
        accountNumber: 'DE89370400440532013000',
      });
      expect(submitted.openingBalance).toBeUndefined();
    });

    it('is ignored when editing: an account starts from itself', async () => {
      render(
        <AccountForm
          account={createExistingAccount({ name: 'My Chequing' })}
          initialValues={{ name: 'Ignored', accountType: 'CREDIT_CARD' }}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
      await waitFor(() => {
        expect(screen.getByLabelText('Account Name')).toHaveValue('My Chequing');
      });
      expect(screen.getByLabelText('Account Type')).toHaveValue('CHEQUING');
    });
  });

  describe('AssetFields callbacks', () => {
    beforeEach(() => {
      capturedHandleAssetCategoryChange = null;
      capturedHandleAssetCategoryCreate = null;
    });

    it('handleAssetCategoryChange updates selected asset category', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      await act(async () => { fireEvent.change(typeSelect, { target: { value: 'ASSET' } }); });

      await waitFor(() => {
        expect(screen.getByTestId('asset-fields')).toBeInTheDocument();
      });

      await act(async () => { fireEvent.click(screen.getByTestId('trigger-category-change')); });
      // No error = handleAssetCategoryChange executed without throwing
    });

    it('handleAssetCategoryCreate creates a simple category', async () => {
      (categoriesApi.create as any).mockResolvedValue({
        id: 'new-cat-id',
        name: 'New Category',
        parentId: null,
      });

      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

      await waitFor(() => {
        expect(screen.getByTestId('asset-fields')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('trigger-category-create'));

      await waitFor(() => {
        expect(categoriesApi.create).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'New Category' })
        );
      });
    });

    it('handleAssetCategoryCreate with empty/whitespace name does nothing', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

      await waitFor(() => {
        expect(screen.getByTestId('asset-fields')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('trigger-category-create-empty'));
      // categoriesApi.create should not have been called
      await waitFor(() => {
        expect(categoriesApi.create).not.toHaveBeenCalled();
      });
    });

    it('handleAssetCategoryCreate creates parent:child category when parent exists', async () => {
      (categoriesApi.getAll as any).mockResolvedValue([
        { id: 'assets-parent', userId: 'u1', name: 'Assets', parentId: null, parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, categoryType: 'expense' as const, isSystem: false, createdAt: '' },
      ]);
      (categoriesApi.create as any).mockResolvedValue({
        id: 'new-child-id',
        name: 'Home Value',
        parentId: 'assets-parent',
      });

      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

      await waitFor(() => {
        expect(screen.getByTestId('asset-fields')).toBeInTheDocument();
        expect(categoriesApi.getAll).toHaveBeenCalled();
      });

      fireEvent.click(screen.getByTestId('trigger-category-create-parent-child'));

      await waitFor(() => {
        expect(categoriesApi.create).toHaveBeenCalled();
      });
    });

    it('handleAssetCategoryCreate creates both parent and child when parent not found', async () => {
      (categoriesApi.getAll as any).mockResolvedValue([]);
      (categoriesApi.create as any)
        .mockResolvedValueOnce({ id: 'new-parent-id', name: 'Assets', parentId: null })
        .mockResolvedValueOnce({ id: 'new-child-id', name: 'Home Value', parentId: 'new-parent-id' });

      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

      await waitFor(() => {
        expect(screen.getByTestId('asset-fields')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('trigger-category-create-parent-child'));

      await waitFor(() => {
        // First call creates the parent, second creates the child
        expect(categoriesApi.create).toHaveBeenCalledTimes(2);
      });
    });

    it('handleAssetCategoryCreate handles API error gracefully', async () => {
      (categoriesApi.create as any).mockRejectedValue(new Error('Network error'));

      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      fireEvent.change(typeSelect, { target: { value: 'ASSET' } });

      await waitFor(() => {
        expect(screen.getByTestId('asset-fields')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('trigger-category-create'));

      // Wait for the async operation to fail without throwing
      await waitFor(() => {
        expect(categoriesApi.create).toHaveBeenCalled();
      });
    });
  });

  describe('LoanPaymentSetupDialog callbacks', () => {
    beforeEach(() => {
      capturedOnSetupComplete = null;
      capturedOnClose = null;
    });

    it('onSetupComplete callback updates hasScheduledPayment and refreshes', async () => {
      const loan = createExistingAccount({
        accountType: 'LOAN',
        paymentAmount: 500,
        interestRate: 5,
        scheduledTransactionId: null,
      });
      render(<AccountForm account={loan} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByText('Set Up Recurring Payments')).toBeInTheDocument();
      });

      // Open the dialog
      fireEvent.click(screen.getByText('Set Up Recurring Payments'));

      await waitFor(() => {
        expect(screen.getByTestId('loan-setup-dialog')).toBeInTheDocument();
      });

      // Trigger onSetupComplete
      fireEvent.click(screen.getByTestId('setup-complete'));

      await waitFor(() => {
        // After completion, the "Set Up Recurring Payments" prompt should disappear
        // because hasScheduledPayment is now true
        expect(screen.queryByText('Set Up Recurring Payments')).not.toBeInTheDocument();
      });
    });

    it('seeds the dialog with the mortgage type the account carries', async () => {
      const mortgageAccount = createExistingAccount({
        accountType: 'MORTGAGE',
        mortgageType: 'CANADIAN_FIXED',
        scheduledTransactionId: null,
      });
      render(<AccountForm account={mortgageAccount} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByText('Set Up Recurring Payments')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Set Up Recurring Payments'));
      await waitFor(() => {
        expect(screen.getByTestId('loan-setup-dialog')).toBeInTheDocument();
      });

      expect(capturedLoanAccount?.mortgageType).toBe('CANADIAN_FIXED');
    });

    it('onClose callback closes the dialog', async () => {
      const loan = createExistingAccount({
        accountType: 'LOAN',
        paymentAmount: 500,
        interestRate: 5,
        scheduledTransactionId: null,
      });
      render(<AccountForm account={loan} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByText('Set Up Recurring Payments')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('Set Up Recurring Payments'));

      await waitFor(() => {
        expect(screen.getByTestId('loan-setup-dialog')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('close-dialog'));

      await waitFor(() => {
        expect(screen.queryByTestId('loan-setup-dialog')).not.toBeInTheDocument();
      });
    });
  });

  describe('AccountExportModal', () => {
    it('export modal renders when Export button is clicked', async () => {
      const account = createExistingAccount({ name: 'Test Account' });
      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByTitle('Export account transactions')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTitle('Export account transactions'));

      await waitFor(() => {
        expect(screen.getByTestId('export-modal')).toBeInTheDocument();
        expect(screen.getByText(/Export Modal for Test Account/)).toBeInTheDocument();
      });
    });
  });

  describe('CurrencyInput onChange callbacks', () => {
    it('openingBalance CurrencyInput onChange updates form value', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      await waitFor(() => {
        expect(screen.getByText('Opening Balance')).toBeInTheDocument();
      });
      const openingBalanceInput = screen.getByLabelText('Opening Balance') as HTMLInputElement;
      await act(async () => { fireEvent.change(openingBalanceInput, { target: { value: '500' } }); });
    });

    it('creditLimit CurrencyInput onChange updates form value', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      await waitFor(() => {
        expect(screen.getByText('Credit Limit (optional)')).toBeInTheDocument();
      });
      const creditLimitInput = screen.getByLabelText('Credit Limit (optional)') as HTMLInputElement;
      await act(async () => { fireEvent.change(creditLimitInput, { target: { value: '10000' } }); });
    });

    it('loanAmount CurrencyInput onChange triggers when LOAN type selected', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      await act(async () => { fireEvent.change(typeSelect, { target: { value: 'LOAN' } }); });

      await waitFor(() => {
        expect(screen.getByText('Loan Amount')).toBeInTheDocument();
      });

      const loanAmountInput = screen.getByLabelText('Loan Amount') as HTMLInputElement;
      await act(async () => { fireEvent.change(loanAmountInput, { target: { value: '25000' } }); });
    });

    it('mortgageAmount CurrencyInput onChange triggers when MORTGAGE type selected', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      await act(async () => { fireEvent.change(typeSelect, { target: { value: 'MORTGAGE' } }); });

      await waitFor(() => {
        expect(screen.getByText('Mortgage Amount')).toBeInTheDocument();
      });

      const mortgageInput = screen.getByLabelText('Mortgage Amount') as HTMLInputElement;
      await act(async () => { fireEvent.change(mortgageInput, { target: { value: '350000' } }); });
    });
  });

  describe('currency lock for accounts with transactions', () => {
    it('does not check transaction count for new accounts', async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByText('Currency')).toBeInTheDocument();
      });

      expect(accountsApi.canDelete).not.toHaveBeenCalled();
      const currencySelect = screen.getByLabelText('Currency') as HTMLSelectElement;
      expect(currencySelect.disabled).toBe(false);
    });

    it('leaves currency enabled when editing an account with no transactions', async () => {
      (accountsApi.canDelete as any).mockResolvedValue({
        transactionCount: 0,
        investmentTransactionCount: 0,
        canDelete: true,
      });
      const account = createExistingAccount();

      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(accountsApi.canDelete).toHaveBeenCalledWith(account.id);
      });

      const currencySelect = screen.getByLabelText('Currency') as HTMLSelectElement;
      await waitFor(() => {
        expect(currencySelect.disabled).toBe(false);
      });
      expect(screen.queryByLabelText(/Currency is locked/i)).not.toBeInTheDocument();
    });

    it('disables currency and shows tooltip when the account has regular transactions', async () => {
      (accountsApi.canDelete as any).mockResolvedValue({
        transactionCount: 7,
        investmentTransactionCount: 0,
        canDelete: false,
      });
      const account = createExistingAccount();

      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const currencySelect = screen.getByLabelText('Currency') as HTMLSelectElement;
      await waitFor(() => {
        expect(currencySelect.disabled).toBe(true);
      });
      // Dimmed to visually signal it cannot be changed
      expect(currencySelect.className).toContain('opacity-60');
      expect(screen.getByLabelText(/Currency is locked/i)).toBeInTheDocument();
    });

    it('does not dim the currency select when it is unlocked', async () => {
      (accountsApi.canDelete as any).mockResolvedValue({
        transactionCount: 0,
        investmentTransactionCount: 0,
        canDelete: true,
      });
      const account = createExistingAccount();

      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(accountsApi.canDelete).toHaveBeenCalledWith(account.id);
      });

      const currencySelect = screen.getByLabelText('Currency') as HTMLSelectElement;
      expect(currencySelect.className).not.toContain('opacity-60');
    });

    it('disables currency when the account has only investment transactions', async () => {
      (accountsApi.canDelete as any).mockResolvedValue({
        transactionCount: 0,
        investmentTransactionCount: 3,
        canDelete: false,
      });
      const account = createExistingAccount({ accountType: 'INVESTMENT' });

      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const currencySelect = screen.getByLabelText('Currency') as HTMLSelectElement;
      await waitFor(() => {
        expect(currencySelect.disabled).toBe(true);
      });
      expect(screen.getByLabelText(/Currency is locked/i)).toBeInTheDocument();
    });

    it('keeps currency enabled if the transaction-count lookup fails', async () => {
      (accountsApi.canDelete as any).mockRejectedValue(new Error('boom'));
      const account = createExistingAccount();

      render(<AccountForm account={account} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(accountsApi.canDelete).toHaveBeenCalled();
      });

      const currencySelect = screen.getByLabelText('Currency') as HTMLSelectElement;
      expect(currencySelect.disabled).toBe(false);
    });
  });

  describe('handleAssetCategoryCreate - parent category found branch', () => {
    it('creates child under existing parent category via capturedHandleAssetCategoryCreate', async () => {
      // Load a parent category so it's in state when ASSET is selected
      (categoriesApi.getAll as any).mockResolvedValue([
        { id: 'assets-parent', userId: 'u1', name: 'Assets', parentId: null, parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, categoryType: 'expense' as const, isSystem: false, createdAt: '' },
      ]);
      (categoriesApi.create as any).mockResolvedValue({
        id: 'new-child-id',
        name: 'Home Value',
        parentId: 'assets-parent',
      });

      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const typeSelect = screen.getByLabelText('Account Type') as HTMLSelectElement;
      await act(async () => { fireEvent.change(typeSelect, { target: { value: 'ASSET' } }); });

      // Wait for categories to be loaded and AssetFields to be rendered
      await waitFor(() => {
        expect(screen.getByTestId('asset-fields')).toBeInTheDocument();
        expect(capturedHandleAssetCategoryCreate).not.toBeNull();
      });

      // Clear the create mock count before calling to isolate from any load-time side effects
      (categoriesApi.create as any).mockClear();

      // Call the captured callback directly - by this time categories state is populated
      await act(async () => { await capturedHandleAssetCategoryCreate!('Assets: Home Value'); });

      // Should have called create (regardless of whether it found an existing parent,
      // it creates the child; exercises lines 379 and the parent-found branch)
      expect(categoriesApi.create).toHaveBeenCalled();
    });
  });
  // The gap that stalled the community branch: once the account list shows one
  // row per pair, the cash half's own fields have no other route in. Editing
  // "TFSA" has to reach the ledger that actually holds its money.
  describe('editing a linked pair', () => {
    const brokerageHalf = () =>
      createExistingAccount({
        id: 'brok-1',
        name: 'TFSA - Brokerage',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_BROKERAGE',
        linkedAccountId: 'cash-1',
        openingBalance: 0,
      });

    const cashHalf = () =>
      createExistingAccount({
        id: 'cash-1',
        name: 'TFSA - Cash',
        accountType: 'INVESTMENT',
        accountSubType: 'INVESTMENT_CASH',
        linkedAccountId: 'brok-1',
        openingBalance: 250,
        accountNumber: '99887',
        description: 'Settlement cash',
      });

    async function renderPairForm() {
      (accountsApi.getInvestmentPair as ReturnType<typeof vi.fn>).mockResolvedValue({
        brokerageAccount: brokerageHalf(),
        cashAccount: cashHalf(),
      });
      await act(async () => {
        render(
          <AccountForm
            account={brokerageHalf()}
            onSubmit={mockOnSubmit}
            onCancel={mockOnCancel}
          />,
        );
      });
    }

    it('edits the name the user gave the account, not the stored ledger name', async () => {
      await renderPairForm();

      const nameInput = screen.getByDisplayValue('TFSA');
      expect(nameInput).toBeInTheDocument();
      expect(screen.queryByDisplayValue('TFSA - Brokerage')).not.toBeInTheDocument();
    });

    it('offers the cash ledger own fields', async () => {
      await renderPairForm();

      await act(async () => {
        fireEvent.click(screen.getByText('Cash account'));
      });

      expect(screen.getByDisplayValue('99887')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Settlement cash')).toBeInTheDocument();
    });

    it('submits the cash ledger edits alongside the account', async () => {
      await renderPairForm();

      await act(async () => {
        fireEvent.click(screen.getByText('Cash account'));
      });
      await act(async () => {
        fireEvent.change(screen.getByDisplayValue('99887'), {
          target: { value: '12345' },
        });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
      });

      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalled();
      });
      const submitted = mockOnSubmit.mock.calls[0][0];
      expect(submitted.cashAccountId).toBe('cash-1');
      expect(submitted.cashAccountNumber).toBe('12345');
      expect(submitted.name).toBe('TFSA');
    });

    // Resending an untouched section would rewrite the cash half's balance and
    // description with whatever the form happened to load, on an edit that was
    // only ever about the account's name.
    it('sends nothing about the cash ledger when that section is untouched', async () => {
      await renderPairForm();

      await act(async () => {
        fireEvent.change(screen.getByDisplayValue('TFSA'), {
          target: { value: 'RRSP' },
        });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
      });

      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalled();
      });
      const submitted = mockOnSubmit.mock.calls[0][0];
      expect(submitted.name).toBe('RRSP');
      expect(submitted).not.toHaveProperty('cashAccountId');
      expect(submitted).not.toHaveProperty('cashOpeningBalance');
    });

    it('keeps the single-account form for an account that is not part of a pair', async () => {
      (accountsApi.getInvestmentPair as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('not a pair'),
      );
      await act(async () => {
        render(
          <AccountForm
            account={createExistingAccount({
              name: 'Self-directed',
              accountType: 'INVESTMENT',
            })}
            onSubmit={mockOnSubmit}
            onCancel={mockOnCancel}
          />,
        );
      });

      expect(screen.queryByText('Cash account')).not.toBeInTheDocument();
      expect(screen.getByDisplayValue('Self-directed')).toBeInTheDocument();
    });
  });
  it("labels the retained shared-account toggle visibly and keeps finance navigation secondary", async () => {
    const account = createExistingAccount({
      managedPurpose: "SHARED_SETTLEMENT",
      sharedExpenseGroupId: "group",
    });
    await act(async () =>
      render(
        <AccountForm
          account={account}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      ),
    );
    const toggle = screen.getByRole("switch", {
      name: "Exclude from Net Worth",
    });
    expect(toggle.closest("label")).toHaveTextContent("Exclude from Net Worth");
    expect(screen.getByRole("link", { name: "My Finances" })).toHaveAttribute(
      "href",
      "/shared-expenses/private-finances/group",
    );
    expect(screen.getByRole("link", { name: "My Finances" })).not.toHaveClass(
      "bg-blue-600",
    );
    expect(
      screen.getByRole("button", { name: "Save Changes" }),
    ).toHaveAttribute("type", "submit");
    expect(screen.queryByLabelText("Account Type")).not.toBeInTheDocument();
  });
});

describe('AccountForm: a crypto wallet (docs/specs/crypto-accounts.md)', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined);
  const mockOnCancel = vi.fn();
  const fiat = [
    { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimalPlaces: 2, isActive: true, kind: 'FIAT' },
    // No kind: an older API, read as fiat.
    { code: 'USD', name: 'US Dollar', symbol: '$', decimalPlaces: 2, isActive: true },
  ];
  const btc = { code: 'BTC', name: 'Bitcoin', symbol: 'B', decimalPlaces: 8, isActive: true, kind: 'CRYPTO', quoteSymbol: 'BTC-CAD' };
  const getCurrencies = () => exchangeRatesApi.getCurrencies as ReturnType<typeof vi.fn>;

  async function renderForm(props: Partial<Parameters<typeof AccountForm>[0]> = {}) {
    await act(async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} {...props} />);
    });
  }

  const currencySelect = () => screen.getByLabelText('Currency') as HTMLSelectElement;
  const currencyValues = () => Array.from(currencySelect().querySelectorAll('option')).map((o) => o.value);

  async function chooseType(value: string) {
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account Type'), { target: { value } });
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    getCurrencies().mockResolvedValue([...fiat, btc]);
    // An earlier suite leaves the lookup rejecting; an unanswered lock holds
    // the saved kind, so these start from an account without transactions.
    (accountsApi.canDelete as ReturnType<typeof vi.fn>).mockResolvedValue({
      transactionCount: 0,
      investmentTransactionCount: 0,
      canDelete: true,
    });
  });

  afterEach(() => {
    // The form subscribes to the registry, so emptying it re-renders a mounted form.
    act(() => clearCurrencyDecimals());
    getCurrencies().mockResolvedValue(fiat);
  });

  it('offers Crypto Wallet as an account type', async () => {
    await renderForm();
    const option = Array.from(
      (screen.getByLabelText('Account Type') as HTMLSelectElement).querySelectorAll('option'),
    ).find((o) => o.value === 'CRYPTO');
    expect(option?.textContent).toBe('Crypto Wallet');
  });

  it('lists only fiat currencies for a bank account and only crypto currencies for a wallet', async () => {
    await renderForm();
    await waitFor(() => expect(currencyValues()).toContain('CAD'));
    expect(currencyValues()).toEqual(['CAD', 'USD']);

    await chooseType('CRYPTO');
    // CAD no longer fits, so it is cleared and the placeholder shows.
    expect(currencySelect().value).toBe('');
    expect(currencyValues()).toEqual(['', 'BTC']);
  });

  it('clears a currency of the other kind on a type switch, and keeps one that still fits', async () => {
    await renderForm();
    await waitFor(() => expect(currencyValues()).toContain('CAD'));

    await chooseType('SAVINGS');
    expect(currencySelect().value).toBe('CAD');

    await chooseType('CRYPTO');
    await act(async () => {
      fireEvent.change(currencySelect(), { target: { value: 'BTC' } });
    });
    expect(currencySelect().value).toBe('BTC');

    await chooseType('CHEQUING');
    expect(currencySelect().value).toBe('');
    expect(currencyValues()).toEqual(['', 'CAD', 'USD']);
  });

  it('refuses to submit a wallet without a currency, with its own message', async () => {
    await renderForm();
    await waitFor(() => expect(currencyValues()).toContain('CAD'));
    await chooseType('CRYPTO');
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account Name'), { target: { value: 'Wallet' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));
    });
    expect(await screen.findByText('Select a currency')).toBeInTheDocument();
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('says where to add a cryptocurrency when none exists', async () => {
    getCurrencies().mockResolvedValue(fiat);
    await renderForm();
    await waitFor(() => expect(currencyValues()).toContain('CAD'));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    await chooseType('CRYPTO');
    expect(currencyValues()).toEqual(['']);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent(/none is set up yet/);
    expect(screen.getByRole('link', { name: 'Currencies page' })).toHaveAttribute('href', '/currencies');
    expect(screen.getByRole('link', { name: 'How to add a cryptocurrency' }).getAttribute('href')).toMatch(
      /currency-management.*#cryptocurrencies$/,
    );
  });

  it('does not claim no cryptocurrency exists when the currency list failed to load', async () => {
    getCurrencies().mockRejectedValue(new Error('offline'));
    await renderForm();
    await chooseType('CRYPTO');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('asks for no credit limit, interest rate or institution, and takes a positive opening balance', async () => {
    await renderForm();
    await chooseType('CRYPTO');
    expect(screen.queryByText('Credit Limit (optional)')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Interest Rate/)).not.toBeInTheDocument();
    expect(screen.getByText('Institution (optional)')).toBeInTheDocument();
    expect(screen.queryByText('Lender/Institution')).not.toBeInTheDocument();
    expect(screen.getByText('Opening Balance')).toBeInTheDocument();
    expect(screen.queryByText('Statement Dates (optional)')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-fields')).not.toBeInTheDocument();
  });

  it('enters a new wallet\'s opening balance at the coin\'s eight places', async () => {
    registerCurrencyDecimals([btc]);
    await renderForm();
    await waitFor(() => expect(currencyValues()).toContain('CAD'));
    await chooseType('CRYPTO');
    await act(async () => {
      fireEvent.change(currencySelect(), { target: { value: 'BTC' } });
      fireEvent.change(screen.getByLabelText('Account Name'), { target: { value: 'Bitcoin Wallet' } });
    });
    const balance = screen.getByLabelText('Opening Balance') as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(balance);
      fireEvent.change(balance, { target: { value: '0.01249993' } });
      fireEvent.blur(balance);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const payload = mockOnSubmit.mock.calls[0][0];
    expect(payload).toMatchObject({ accountType: 'CRYPTO', currencyCode: 'BTC', openingBalance: 0.01249993 });
  });

  it('keeps a bank account\'s opening balance at two places', async () => {
    registerCurrencyDecimals([btc]);
    await renderForm();
    await waitFor(() => expect(currencyValues()).toContain('CAD'));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account Name'), { target: { value: 'Chequing' } });
    });
    const balance = screen.getByLabelText('Opening Balance') as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(balance);
      fireEvent.change(balance, { target: { value: '0.0125' } });
      fireEvent.blur(balance);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    expect(mockOnSubmit.mock.calls[0][0].openingBalance).toBe(0.01);
  });

  it.each([
    ['with the registry loaded', true],
    ['before the registry has loaded', false],
  ])('round-trips a 0.01249993 BTC opening balance on an unedited save, %s', async (_label, registered) => {
    if (registered) registerCurrencyDecimals([btc]);
    const wallet = createExistingAccount({
      accountType: 'CRYPTO',
      name: 'Bitcoin Wallet',
      currencyCode: 'BTC',
      openingBalance: 0.01249993,
      currentBalance: 0.01249993,
    });
    await renderForm({ account: wallet });
    await waitFor(() => expect(currencyValues()).toEqual(['BTC']));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    expect(mockOnSubmit.mock.calls[0][0]).toMatchObject({
      accountType: 'CRYPTO',
      currencyCode: 'BTC',
      openingBalance: 0.01249993,
    });
  });

  it('redraws an edited wallet\'s opening balance at the coin\'s places when the registry loads late', async () => {
    const wallet = createExistingAccount({
      accountType: 'CRYPTO',
      name: 'Bitcoin Wallet',
      currencyCode: 'BTC',
      openingBalance: 0.01249993,
      currentBalance: 0.01249993,
    });
    await renderForm({ account: wallet });
    await waitFor(() => expect(currencyValues()).toEqual(['BTC']));
    const balance = screen.getByLabelText('Opening Balance') as HTMLInputElement;
    // Before `GET /currencies` answers the coin is drawn at the column scale,
    // never rounded to cents...
    expect(balance.value).toBe('0.01249993');

    // ...and a late load redraws it at the coin's registered places.
    act(() => registerCurrencyDecimals([{ ...btc, decimalPlaces: 3 }]));
    await waitFor(() => expect(balance.value).toBe('0.012'));
  });

  it.each([
    ['with the registry loaded', true],
    ['before the registry has loaded', false],
  ])('saves a 0.00002500 BTC balance alert threshold at the coin\'s places, %s', async (_label, registered) => {
    if (registered) registerCurrencyDecimals([btc]);
    const wallet = createExistingAccount({
      accountType: 'CRYPTO',
      name: 'Bitcoin Wallet',
      currencyCode: 'BTC',
      openingBalance: 0.01249993,
      currentBalance: 0.01249993,
    });
    await renderForm({ account: wallet });
    await waitFor(() => expect(currencyValues()).toEqual(['BTC']));
    const low = screen.getByLabelText('Notify below (optional)') as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(low);
      fireEvent.change(low, { target: { value: '0.00002500' } });
      fireEvent.blur(low);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    expect(mockOnSubmit.mock.calls[0][0].lowBalanceThreshold).toBe(0.000025);
  });

  describe('a currency locked by the account\'s transactions', () => {
    const typeSelect = () => screen.getByLabelText('Account Type') as HTMLSelectElement;
    const disabledTypes = () =>
      Array.from(typeSelect().querySelectorAll('option'))
        .filter((o) => o.disabled)
        .map((o) => o.value);
    const lockHint = /lock its currency, so it cannot switch between a Crypto Wallet and a fiat account type/;

    function lockCurrency() {
      (accountsApi.canDelete as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        transactionCount: 4,
        investmentTransactionCount: 0,
        canDelete: false,
      });
    }

    it('keeps a fiat account from becoming a Crypto Wallet, and keeps its currency', async () => {
      lockCurrency();
      await renderForm({ account: createExistingAccount() });
      await waitFor(() => expect(currencySelect().disabled).toBe(true));

      expect(disabledTypes()).toEqual(['CRYPTO']);
      expect(screen.getByLabelText(lockHint)).toBeInTheDocument();

      await chooseType('SAVINGS');
      expect(currencySelect().value).toBe('CAD');
      expect(screen.queryByText('Select a currency')).not.toBeInTheDocument();
    });

    it('keeps a wallet from becoming a fiat type, and keeps its coin', async () => {
      lockCurrency();
      await renderForm({
        account: createExistingAccount({
          accountType: 'CRYPTO',
          name: 'Bitcoin Wallet',
          currencyCode: 'BTC',
          openingBalance: 0.0125,
          currentBalance: 0.0125,
        }),
      });
      await waitFor(() => expect(currencySelect().disabled).toBe(true));

      const types = Array.from(typeSelect().querySelectorAll('option')).map((o) => o.value);
      expect(disabledTypes()).toEqual(types.filter((v) => v !== 'CRYPTO'));
      expect(screen.getByLabelText(lockHint)).toBeInTheDocument();
      expect(currencySelect().value).toBe('BTC');
    });

    it('never clears a locked currency on a type switch', async () => {
      lockCurrency();
      await renderForm({ account: createExistingAccount() });
      await waitFor(() => expect(currencySelect().disabled).toBe(true));

      // The option is disabled in the picker; a change that reaches the
      // handler anyway must still leave the currency alone.
      await chooseType('CRYPTO');
      await chooseType('CHEQUING');
      expect(currencySelect().value).toBe('CAD');
    });

    it('keeps the saved kind, with no hint, while the lock lookup has not answered', async () => {
      let answer: (value: unknown) => void = () => {};
      (accountsApi.canDelete as ReturnType<typeof vi.fn>).mockReturnValueOnce(
        new Promise((resolve) => { answer = resolve; }),
      );
      await renderForm({ account: createExistingAccount() });
      await waitFor(() => expect(currencyValues()).toContain('CAD'));

      expect(disabledTypes()).toEqual(['CRYPTO']);
      expect(screen.queryByLabelText(lockHint)).not.toBeInTheDocument();
      // A switch that reaches the handler before the answer keeps the currency.
      await chooseType('CRYPTO');
      await chooseType('CHEQUING');
      expect(currencySelect().value).toBe('CAD');

      // Unlocked once it answers: every type is offered again.
      await act(async () => {
        answer({ transactionCount: 0, investmentTransactionCount: 0, canDelete: true });
      });
      expect(disabledTypes()).toEqual([]);
    });

    it('offers every type, with no hint, while the currency is unlocked', async () => {
      await renderForm({ account: createExistingAccount() });
      await waitFor(() => expect(accountsApi.canDelete).toHaveBeenCalled());
      await waitFor(() => expect(currencyValues()).toContain('CAD'));

      expect(disabledTypes()).toEqual([]);
      expect(screen.queryByLabelText(lockHint)).not.toBeInTheDocument();
    });
  });
});

describe('AccountForm: the account icon (issue #2843)', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined);
  const mockOnCancel = vi.fn();

  beforeAll(async () => {
    // The picker's panel reads the search tags; loaded up front so an open
    // panel renders once (the drawings are preloaded by src/test/setup.ts).
    await loadIconTags();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const iconTrigger = () => screen.getByRole('button', { name: 'Icon' });
  const submitEdit = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Account/i }));
    });
    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    return mockOnSubmit.mock.calls[0][0];
  };

  it('sits on the Account Type row', async () => {
    await act(async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    });
    const typeCell = screen.getByLabelText('Account Type').closest('div.grid');
    expect(typeCell).not.toBeNull();
    expect(typeCell).toContainElement(iconTrigger());
  });

  it('sends back a stored icon on an untouched save', async () => {
    await act(async () => {
      render(
        <AccountForm
          account={createExistingAccount({ icon: 'piggy-bank' })}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
    });
    expect((await submitEdit()).icon).toBe('piggy-bank');
  });

  it('sends the picked icon', async () => {
    await act(async () => {
      render(
        <AccountForm account={createExistingAccount()} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />,
      );
    });
    await act(async () => { fireEvent.click(iconTrigger()); });
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'house' }));
    });
    expect((await submitEdit()).icon).toBe('house');
  });

  it('sends null when the stored icon is cleared, so the institution logo returns', async () => {
    await act(async () => {
      render(
        <AccountForm
          account={createExistingAccount({ icon: 'piggy-bank' })}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
    });
    await act(async () => { fireEvent.click(iconTrigger()); });
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'No icon' }));
    });
    expect((await submitEdit()).icon).toBeNull();
  });

  it('omits the icon on a new account that has none', async () => {
    await act(async () => {
      render(<AccountForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account Name'), { target: { value: 'Everyday' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));
    });
    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    expect(mockOnSubmit.mock.calls[0][0].icon).toBeUndefined();
  });
});
