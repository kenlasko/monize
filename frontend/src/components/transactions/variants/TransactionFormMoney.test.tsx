/**
 * Microsoft Money's transaction form (`layout="money"`), drawn over the same
 * model as the standard form. The setup is TransactionForm.test.tsx's own
 * mocks, so each case here exercises the model's real save, and the
 * assertions are on what reaches transactionsApi.
 * docs/specs/money-transaction-entry.md, section 7, stage 2.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@/test/render';
import { nativeSelectOf } from '@/test/icon-select';
import { TransactionForm } from '../TransactionForm';
import { useAuthStore } from '@/store/authStore';
import { TransactionStatus } from '@/types/transaction';
import { LAST_TRANSACTION_CURRENCY_KEY } from '@/lib/lastTransactionCurrency';

// ---- Mock data ----

const mockAccounts = [
  {
    id: 'acc-1',
    userId: 'user-1',
    name: 'Chequing',
    currencyCode: 'CAD',
    isClosed: false,
    accountType: 'CHEQUING',
    accountSubType: null,
    linkedAccountId: null,
    description: null,
    accountNumber: null,
    institution: null, institutionId: null,
    openingBalance: 0,
    currentBalance: 1000,
    creditLimit: null,
    interestRate: null,
    closedDate: null,
    isFavourite: false,
    paymentAmount: null,
    paymentFrequency: null,
    paymentStartDate: null,
    sourceAccountId: null,
    principalCategoryId: null,
    interestCategoryId: null,
    scheduledTransactionId: null,
    assetCategoryId: null,
    dateAcquired: null,
    mortgageType: 'ANNUITY',
    termMonths: null,
    termEndDate: null,
    amortizationMonths: null,
    originalPrincipal: null,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  },
  {
    id: 'acc-2',
    userId: 'user-1',
    name: 'Savings',
    currencyCode: 'CAD',
    isClosed: false,
    accountType: 'SAVINGS',
    accountSubType: null,
    linkedAccountId: null,
    description: null,
    accountNumber: null,
    institution: null,
    openingBalance: 0,
    currentBalance: 5000,
    creditLimit: null,
    interestRate: null,
    closedDate: null,
    isFavourite: false,
    paymentAmount: null,
    paymentFrequency: null,
    paymentStartDate: null,
    sourceAccountId: null,
    principalCategoryId: null,
    interestCategoryId: null,
    scheduledTransactionId: null,
    assetCategoryId: null,
    dateAcquired: null,
    mortgageType: 'ANNUITY',
    termMonths: null,
    termEndDate: null,
    amortizationMonths: null,
    originalPrincipal: null,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  },
  {
    id: 'acc-3',
    userId: 'user-1',
    name: 'USD Account',
    currencyCode: 'USD',
    isClosed: false,
    accountType: 'SAVINGS',
    accountSubType: null,
    linkedAccountId: null,
    description: null,
    accountNumber: null,
    institution: null,
    openingBalance: 0,
    currentBalance: 2000,
    creditLimit: null,
    interestRate: null,
    closedDate: null,
    isFavourite: false,
    paymentAmount: null,
    paymentFrequency: null,
    paymentStartDate: null,
    sourceAccountId: null,
    principalCategoryId: null,
    interestCategoryId: null,
    scheduledTransactionId: null,
    assetCategoryId: null,
    dateAcquired: null,
    mortgageType: 'ANNUITY',
    termMonths: null,
    termEndDate: null,
    amortizationMonths: null,
    originalPrincipal: null,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  },
];

const mockCategories = [
  {
    id: 'cat-1',
    userId: 'user-1',
    parentId: null,
    parent: null,
    children: [],
    name: 'Groceries',
    description: null,
    icon: null,
    color: null,
    effectiveColor: null, effectiveIcon: null, autoSign: null, effectiveAutoSign: true,
    categoryType: 'expense' as const,
    isSystem: false,
    createdAt: '2024-01-01T00:00:00Z',
  },
  {
    id: 'cat-2',
    userId: 'user-1',
    parentId: null,
    parent: null,
    children: [],
    name: 'Salary',
    description: null,
    icon: null,
    color: null,
    effectiveColor: null, effectiveIcon: null, autoSign: null, effectiveAutoSign: true,
    categoryType: 'income' as const,
    isSystem: false,
    createdAt: '2024-01-01T00:00:00Z',
  },
];

const mockPayees = [
  {
    id: 'payee-1',
    userId: 'user-1',
    name: 'Grocery Store',
    defaultCategoryId: 'cat-1',
    defaultCategory: { id: 'cat-1', name: 'Groceries', userId: 'user-1', parentId: null, parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, effectiveIcon: null, autoSign: null, effectiveAutoSign: true, categoryType: 'expense' as const, isSystem: false, createdAt: '2024-01-01T00:00:00Z' },
    notes: null,
    createdAt: '2024-01-01T00:00:00Z',
  },
  {
    id: 'payee-2',
    userId: 'user-1',
    name: 'Employer Inc',
    defaultCategoryId: null,
    defaultCategory: null,
    notes: null,
    createdAt: '2024-01-01T00:00:00Z',
  },
];

// ---- Mocks ----

const mockCreate = vi.fn().mockResolvedValue({});
const mockUpdate = vi.fn().mockResolvedValue({});
const mockCreateTransfer = vi.fn().mockResolvedValue({});
const mockUpdateTransfer = vi.fn().mockResolvedValue({});
const mockConvertToTransfer = vi.fn().mockResolvedValue({});
const mockConvertToTransaction = vi.fn().mockResolvedValue({});
const mockGetRecent = vi.fn().mockResolvedValue([]);

const mockAttachmentUpload = vi.fn().mockResolvedValue({});
// Spread the original: AttachmentsSection also imports `attachmentDownloadUrl`
// from here, and a bare factory would blank it for the whole module graph.
vi.mock('@/lib/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/attachments')>()),
  attachmentsApi: {
    list: vi.fn().mockResolvedValue([]),
    upload: (...args: any[]) => mockAttachmentUpload(...args),
    delete: vi.fn().mockResolvedValue(undefined),
  },
}));

// The delivery section has its own suite; here it only matters where it renders.
vi.mock('@/components/deliveries/DeliveryProgress', () => ({
  DeliveryProgress: ({ transactionId }: { transactionId: string }) => (
    <section data-testid="delivery-progress-stub" data-transaction={transactionId} />
  ),
}));

// The Shared expense section has its own suite; here it only matters where it renders.
vi.mock('@/components/shared-expenses/SharedExpenseSection', () => ({
  SharedExpenseSection: ({
    transaction,
    onClose,
  }: {
    transaction: { id: string };
    onClose?: () => void;
  }) => (
    <section data-testid="shared-expense-stub" data-transaction={transaction.id}>
      <button type="button" onClick={onClose}>
        shared-expense-close
      </button>
    </section>
  ),
}));

// The Warranties line has its own suite; here it only matters where it renders.
vi.mock('../TransactionWarrantiesLine', () => ({
  TransactionWarrantiesLine: ({
    transaction,
    onAddWarranty,
    isAdding,
    canLink,
    onLinked,
  }: {
    transaction?: { id: string };
    onAddWarranty?: () => void;
    isAdding?: boolean;
    canLink?: boolean;
    onLinked?: () => void;
  }) => (
    <div
      data-testid="warranties-line"
      data-adding={String(Boolean(isAdding))}
      data-can-link={String(Boolean(canLink))}
    >
      {onLinked && (
        <button type="button" onClick={onLinked}>
          Linked stub
        </button>
      )}
      {transaction?.id ?? 'new'}
      {onAddWarranty && (
        <button type="button" onClick={onAddWarranty}>
          Add warranty
        </button>
      )}
    </div>
  ),
}));

vi.mock('@/lib/transactions', () => ({
  transactionsApi: {
    create: (...args: any[]) => mockCreate(...args),
    update: (...args: any[]) => mockUpdate(...args),
    createTransfer: (...args: any[]) => mockCreateTransfer(...args),
    updateTransfer: (...args: any[]) => mockUpdateTransfer(...args),
    convertToTransfer: (...args: any[]) => mockConvertToTransfer(...args),
    convertToTransaction: (...args: any[]) => mockConvertToTransaction(...args),
    getRecent: (...args: any[]) => mockGetRecent(...args),
  },
}));

const mockPayeesGetAll = vi.fn().mockResolvedValue(mockPayees);
const mockPayeeCreate = vi.fn();

const mockFindInactiveByName = vi.fn().mockResolvedValue(null);

const mockGetAllAliases = vi.fn().mockResolvedValue([]);
const mockReactivatePayee = vi.fn();
const mockPayeesGetById = vi.fn();
const mockGetLastUsedCategory = vi.fn();

const mockLookupContactForPayee = vi.fn().mockResolvedValue({
  reason: 'none',
  suggestions: [],
});
const mockPayeeUpdate = vi.fn();

vi.mock('@/lib/payees', () => ({
  payeesApi: {
    getAll: (...args: any[]) => mockPayeesGetAll(...args),
    create: (...args: any[]) => mockPayeeCreate(...args),
    findInactiveByName: (...args: any[]) => mockFindInactiveByName(...args),
    getAllAliases: (...args: any[]) => mockGetAllAliases(...args),
    reactivatePayee: (...args: any[]) => mockReactivatePayee(...args),
    getById: (...args: any[]) => mockPayeesGetById(...args),
    getLastUsedCategory: (...args: any[]) => mockGetLastUsedCategory(...args),
    lookupContactForPayee: (...args: any[]) => mockLookupContactForPayee(...args),
    update: (...args: any[]) => mockPayeeUpdate(...args),
  },
}));

// Whether a payee created here gets its contact details looked up turns on two
// facts the form cannot control: the opt-in preference and whether ANY lookup
// source exists -- Google Places or an AI provider. Both are mocked so each
// test says which world it is in; both default to off, which is what an
// untouched account has.
let mockLookupAvailable = false;

vi.mock('@/hooks/useContactLookupAvailable', () => ({
  useContactLookupAvailable: () => ({
    available: mockLookupAvailable,
    resolved: true,
    source: mockLookupAvailable ? 'ai' : null,
  }),
}));

const mockCategoriesGetAll = vi.fn().mockResolvedValue(mockCategories);
const mockCategoryCreate = vi.fn();

vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: (...args: any[]) => mockCategoriesGetAll(...args),
    create: (...args: any[]) => mockCategoryCreate(...args),
  },
}));

const mockGetJointReferenceData = vi.fn();
const mockCreateJointCategory = vi.fn();

vi.mock('@/lib/delegation', () => ({
  delegationApi: {
    getJointReferenceData: (...args: any[]) => mockGetJointReferenceData(...args),
    createJointCategory: (...args: any[]) => mockCreateJointCategory(...args),
  },
}));

const mockAccountsGetAll = vi.fn();

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: any[]) => mockAccountsGetAll(...args),
    getTransferCandidates: () => Promise.resolve([]),
  },
}));

const mockTagsGetAll = vi.fn().mockResolvedValue([]);
const mockTagsGetUsage = vi.fn().mockResolvedValue({});
const mockTagCreate = vi.fn();

vi.mock('@/lib/tags', () => ({
  tagsApi: {
    getAll: (...args: any[]) => mockTagsGetAll(...args),
    getUsage: (...args: any[]) => mockTagsGetUsage(...args),
    create: (...args: any[]) => mockTagCreate(...args),
  },
}));

const mockGetRateForDate = vi.fn();
const mockGetCurrencies = vi.fn();
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getRateForDate: (...args: any[]) => mockGetRateForDate(...args),
    getCurrencies: (...args: any[]) => mockGetCurrencies(...args),
    createCurrency: vi.fn(),
  },
  CurrencyInfo: {},
  CreateCurrencyData: {},
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      defaultCurrency: 'CAD',
      formatCurrency: (amount: number, currency: string) =>
        `${currency} ${(Math.round(amount * 100) / 100).toFixed(2)}`,
      formatNumber: (value: number, decimals: number = 2) => value.toFixed(decimals),
      numberLocale: 'en-US',
      numberSeparators: { decimal: '.', group: ',' },
    }),
  };
});
vi.mock('@/lib/format', async (importOriginal) => {
  // The real registry, so a case that registers a coin rounds at its places.
  const { decimalPlacesForCurrency } = await import('@/lib/currency-decimals');
  return {
  ...(await importOriginal<typeof import('@/lib/format')>()),
  FX_RATE_DISPLAY_DECIMALS: 6,
  getCurrencySymbol: () => '$',
  getDecimalPlacesForCurrency: () => 2,
  roundToCents: (v: number) => Math.round(v * 100) / 100,
  roundToEntryPlaces: (v: number, code?: string) => {
    const f = Math.pow(10, decimalPlacesForCurrency(code) ?? 2);
    return Math.round(v * f) / f;
  },
  roundMoney: (v: number, d = 4) => { const f = Math.pow(10, d); return Math.round(v * f) / f; },
  roundToDecimals: (v: number, d: number) => { const f = Math.pow(10, d); return Math.round(v * f) / f; },
  formatAmount: (v: number | undefined | null) => (v === undefined || v === null || isNaN(v)) ? '' : (Math.round(v * 100) / 100).toFixed(2),
  formatAmountWithCommas: (v: number | undefined | null) => (v === undefined || v === null || isNaN(v)) ? '' : (Math.round(v * 100) / 100).toFixed(2),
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
}));

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d, dateFormat: 'browser', datePattern: 'YYYY-MM-DD' }),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

vi.mock('@hookform/resolvers/zod', () => ({
  zodResolver: () => async (values: any) => {
    return { values, errors: {} };
  },
}));

const mockToCreateSplitDataOptions = vi.fn();
const mockToSplitRowsOptions = vi.fn();
vi.mock('../SplitEditor', () => ({
  SplitEditor: ({ categories, onCreateCategory, crossCurrencyTransfers, investmentCharges }: any) => (
    <div
      data-testid="split-editor"
      data-cross-currency-transfers={String(!!crossCurrencyTransfers)}
      data-investment-charges={String(!!investmentCharges)}
    >
      Split Editor
      <span data-testid="split-editor-categories">
        {(categories || []).map((c: any) => c.name).join(',')}
      </span>
      <span data-testid="split-editor-can-create">
        {onCreateCategory ? 'yes' : 'no'}
      </span>
      {onCreateCategory && (
        <button
          data-testid="split-editor-create"
          onClick={() => onCreateCategory('New Item')}
        >
          Create
        </button>
      )}
    </div>
  ),
  createEmptySplits: () => [
    { id: 'split-1', splitType: 'category', amount: 0, categoryId: undefined, memo: '' },
    { id: 'split-2', splitType: 'category', amount: 0, categoryId: undefined, memo: '' },
  ],
  toSplitRows: (splits: any[], options?: unknown) => {
    mockToSplitRowsOptions(options);
    return splits.map((s: any, i: number) => ({
      id: `split-${i}`,
      splitType: 'category',
      amount: s.amount,
      categoryId: s.categoryId,
      memo: s.memo || '',
    }));
  },
  toCreateSplitData: (rows: any[], options?: unknown) => {
    mockToCreateSplitDataOptions(options);
    return rows.map((r: any) => ({
    categoryId: r.categoryId,
    amount: r.amount,
    memo: r.memo,
    }));
  },
}));

vi.mock('@/components/ui/Combobox', () => ({
  Combobox: ({ label: fieldLabel, 'aria-label': ariaLabel, placeholder, options, value, onChange, onCreateNew, allowCustomValue }: any) => {
    // The inline line names its pickers by aria-label, the forms by label.
    const label = fieldLabel ?? ariaLabel;
    return (
    <div
      data-testid={`combobox-${label}`}
      data-options={options?.map((o: any) => o.label).join('\n')}
    >
      {label && <label>{label}</label>}
      <span data-testid={`combobox-value-${label}`}>{value ?? ''}</span>
      <input
        placeholder={placeholder}
        data-testid={`combobox-input-${label}`}
        onChange={(e: any) => {
          const matched = options?.find((o: any) => o.label === e.target.value);
          if (matched) {
            onChange?.(matched.value, matched.label);
          } else if (allowCustomValue) {
            onChange?.('', e.target.value);
          }
        }}
      />
      {onCreateNew && (
        <button
          data-testid={`combobox-create-${label}`}
          onClick={() => onCreateNew('New Item')}
        >
          Create
        </button>
      )}
    </div>
    );
  },
}));

// ---- Helpers ----

/**
 * Waits until the category picker lists `label`. Categories load after the
 * picker renders, and a pick made before they arrive selects nothing.
 */
async function categoryOffered(label: string) {
  await waitFor(() =>
    expect(screen.getByTestId('combobox-Category').dataset.options?.split('\n')).toContain(label),
  );
}

function createExistingTransaction(overrides = {}) {
  return {
    id: '123e4567-e89b-12d3-a456-426614174000',
    userId: 'user-1',
    accountId: 'acc-1',
    account: null,
    transactionDate: '2024-01-15',
    payeeId: 'payee-1',
    payeeName: 'Grocery Store',
    payee: null,
    categoryId: 'cat-1',
    category: { id: 'cat-1', name: 'Groceries', userId: 'user-1', parentId: null, parent: null, children: [], description: null, icon: null, color: null, effectiveColor: null, effectiveIcon: null, autoSign: null, effectiveAutoSign: true, categoryType: 'expense' as const, isSystem: false, createdAt: '2024-01-01T00:00:00Z' },
    amount: -50.0,
    currencyCode: 'CAD',
    exchangeRate: 1,
    originalAmount: null,
    originalCurrencyCode: null,
    description: 'Weekly groceries',
    referenceNumber: 'REF-001',
    status: TransactionStatus.UNRECONCILED,
    isCleared: false,
    isReconciled: false,
    isVoid: false,
    reconciledDate: null,
    isSplit: false,
    parentTransactionId: null,
    isTransfer: false,
    linkedTransactionId: null,
    createdAt: '2024-01-15T00:00:00Z',
    updatedAt: '2024-01-15T00:00:00Z',
    ...overrides,
  };
}

function createSplitTransaction() {
  return createExistingTransaction({
    isSplit: true,
    categoryId: null,
    category: null,
    splits: [
      { id: 'sp-1', transactionId: '123e4567-e89b-12d3-a456-426614174000', categoryId: 'cat-1', category: null, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -30, memo: 'Food', createdAt: '2024-01-15T00:00:00Z' },
      { id: 'sp-2', transactionId: '123e4567-e89b-12d3-a456-426614174000', categoryId: 'cat-2', category: null, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -20, memo: 'Other', createdAt: '2024-01-15T00:00:00Z' },
    ],
  });
}

describe('TransactionForm, Money layout', () => {
  const mockOnSuccess = vi.fn();
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockAccountsGetAll.mockResolvedValue(mockAccounts);
    mockGetJointReferenceData.mockResolvedValue({
      categories: [],
      payees: [],
      payeesCanCreate: false,
      categoriesCanCreate: false,
    });
    mockPayeesGetAll.mockResolvedValue(mockPayees);
    mockGetLastUsedCategory.mockResolvedValue({ categoryId: null });
    mockCategoriesGetAll.mockResolvedValue(mockCategories);
    mockGetRecent.mockResolvedValue([]);
    mockGetRateForDate.mockResolvedValue(1.5);
    mockGetCurrencies.mockResolvedValue([
      { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimalPlaces: 2, isActive: true },
    ]);
  });

  afterEach(() => {
    cleanup();
  });

  async function renderMoney(props: Partial<Parameters<typeof TransactionForm>[0]> = {}) {
    await act(async () => {
      render(
        <TransactionForm
          layout="money"
          defaultAccountId="acc-1"
          onSuccess={mockOnSuccess}
          onCancel={mockOnCancel}
          {...props}
        />,
      );
    });
  }

  const tabGroup = () => screen.getByRole('group', { name: 'Transaction type' });
  const tab = (name: string) => within(tabGroup()).getByRole('button', { name });
  const enter = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    });
  };
  const typeAmount = async (value: string) => {
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Amount'), { target: { value } });
    });
  };

  it('draws Microsoft Money tabs and fields in place of the standard form', async () => {
    await renderMoney();

    expect(tab('Withdrawal')).toHaveAttribute('aria-pressed', 'true');
    expect(tab('Deposit')).toHaveAttribute('aria-pressed', 'false');
    expect(tab('Transfer')).toHaveAttribute('aria-pressed', 'false');
    // A new entry has no heading and no New button over it.
    expect(screen.queryByText('New Transaction')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
    expect(screen.getByText('Pay to')).toBeInTheDocument();
    expect(screen.getByLabelText('Memo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split' })).toBeInTheDocument();
    // The standard form's mode group is not drawn.
    expect(screen.queryByRole('group', { name: 'Transaction mode' })).not.toBeInTheDocument();
  });

  it('offers no transfer for a shared expense, and says why', async () => {
    await act(async () => {
      render(
        <TransactionForm
          layout="money"
          draft={{ mode: 'normal', originalAmount: -120, originalCurrencyCode: 'CAD', sharedEntryId: 'entry-1' }}
        />,
      );
    });
    const transfer = screen.getByRole('button', { name: 'Transfer' });
    expect(transfer).toBeDisabled();
    expect(transfer).toHaveAttribute('title', 'A transfer cannot be linked to a shared expense.');
  });

  it('gives each key:value tag key a field beside Tags (issue #3300)', async () => {
    mockTagsGetAll.mockResolvedValueOnce([
      { id: 't-family', name: 'Cost Centre:Family' },
      { id: 't-japan', name: 'Project:Holiday Japan' },
      { id: 't-reimb', name: 'Reimbursable' },
    ]);
    mockTagsGetUsage.mockResolvedValueOnce({
      't-family': { lastUsed: '2026-10-01', count: 1 },
      't-japan': { lastUsed: '2026-10-01', count: 1 },
    });
    await renderMoney();

    for (const [key, value] of [['Cost Centre', 'Family'], ['Project', 'Holiday Japan']]) {
      const field = screen.getByRole('group', { name: key });
      fireEvent.click(within(field).getByRole('button'));
      fireEvent.click(screen.getByRole('checkbox', { name: value }));
      expect(within(field).getByRole('button')).toHaveTextContent(value);
    }
    expect(screen.getByText('Select tags...')).toBeInTheDocument();
  });

  it("hides the reader's tag key fields when the entry moves to a joint account", async () => {
    mockTagsGetAll.mockResolvedValueOnce([{ id: 't-japan', name: 'Project:Holiday Japan' }]);
    mockTagsGetUsage.mockResolvedValueOnce({ 't-japan': { lastUsed: '2026-10-01', count: 1 } });
    mockAccountsGetAll.mockResolvedValue([...mockAccounts, { ...mockAccounts[0], id: 'acc-j', name: 'Joint', isJoint: true }]);
    await renderMoney();
    expect(screen.getByRole('group', { name: 'Project' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(nativeSelectOf(screen.getByLabelText('Account')), { target: { value: 'acc-j' } });
    });
    await waitFor(() => expect(mockGetJointReferenceData).toHaveBeenCalledWith('acc-j'));
    expect(screen.queryByRole('group', { name: 'Project' })).not.toBeInTheDocument();
    expect(screen.queryByText('Tags')).not.toBeInTheDocument();
  });

  it('posts a Withdrawal as a negative amount', async () => {
    await renderMoney();
    await typeAmount('25');
    await enter();

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(
      expect.objectContaining({ accountId: 'acc-1', amount: -25 }),
    );
  });

  it('posts a Deposit as a positive amount, and names the payee From', async () => {
    await renderMoney();
    fireEvent.click(tab('Deposit'));
    expect(screen.getByText('From')).toBeInTheDocument();
    await typeAmount('25');
    await enter();

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ amount: 25 }));
  });

  it('flips an amount already typed when the other tab is chosen', async () => {
    await renderMoney();
    await typeAmount('40');
    expect(tab('Withdrawal')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(tab('Deposit'));
    expect(tab('Deposit')).toHaveAttribute('aria-pressed', 'true');
    await enter();

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ amount: 40 }));
  });

  it('follows an income category to Deposit, as the model signs the amount by it', async () => {
    await renderMoney();
    await typeAmount('60');
    await categoryOffered('Salary');
    await act(async () => {
      fireEvent.change(screen.getByTestId('combobox-input-Category'), { target: { value: 'Salary' } });
    });

    expect(tab('Deposit')).toHaveAttribute('aria-pressed', 'true');
    await enter();
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(
      expect.objectContaining({ amount: 60, categoryId: 'cat-2' }),
    );
  });

  it('creates a transfer from the Transfer tab through createTransfer', async () => {
    await renderMoney();
    fireEvent.click(tab('Transfer'));
    await waitFor(() => expect(screen.getByText('To Account')).toBeInTheDocument());

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '125' } });
    });
    const toAccount = Array.from(document.querySelectorAll('select')).find(
      (s) => Array.from(s.options).some((o) => o.value === 'acc-2') && s.name !== 'accountId',
    );
    await act(async () => {
      fireEvent.change(toAccount!, { target: { value: 'acc-2' } });
    });
    await enter();

    await waitFor(() => expect(mockCreateTransfer).toHaveBeenCalledTimes(1));
    expect(mockCreateTransfer.mock.calls[0][0]).toEqual(
      expect.objectContaining({ fromAccountId: 'acc-1', toAccountId: 'acc-2', amount: 125 }),
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('converts an existing expense in place when it is entered as a transfer', async () => {
    await renderMoney({ transaction: createExistingTransaction() as any });
    expect(screen.getByText('Edit Transaction')).toBeInTheDocument();
    fireEvent.click(tab('Transfer'));
    await waitFor(() => expect(screen.getByText('To Account')).toBeInTheDocument());
    const toAccount = Array.from(document.querySelectorAll('select')).find(
      (s) => Array.from(s.options).some((o) => o.value === 'acc-2') && s.name !== 'accountId',
    );
    await act(async () => {
      fireEvent.change(toAccount!, { target: { value: 'acc-2' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Convert to Transfer/i }));
    });

    await waitFor(() => expect(mockConvertToTransfer).toHaveBeenCalledTimes(1));
    expect(mockCreateTransfer).not.toHaveBeenCalled();
  });

  // The standard form's own round-trip case, run through the Money layout: an
  // unedited save of a transfer opened from its receiving leg sends what was
  // loaded (docs/frontend/forms-and-formatting.md, "Form Patterns").
  it('re-sends the source amount of a cross-currency transfer opened from its receiving leg', async () => {
    const incoming = createExistingTransaction({
      accountId: 'acc-1',
      amount: 135,
      currencyCode: 'CAD',
      isTransfer: true,
      linkedTransactionId: 'linked-usd',
      linkedTransaction: {
        ...createExistingTransaction({
          id: 'linked-usd',
          accountId: 'acc-3',
          amount: -100,
          currencyCode: 'USD',
          isTransfer: true,
          linkedTransactionId: '123e4567-e89b-12d3-a456-426614174000',
          payeeId: null,
          payeeName: null,
          categoryId: null,
          category: null,
        }),
        account: { id: 'acc-3', name: 'USD Account' },
      },
      payeeId: null,
      payeeName: null,
      categoryId: null,
      category: null,
    });
    await renderMoney({ transaction: incoming as any });
    await waitFor(() => expect(screen.getByLabelText('Transfer Amount (USD)')).toBeInTheDocument());
    expect(tab('Transfer')).toHaveAttribute('aria-pressed', 'true');
    await enter();

    await waitFor(() => expect(mockUpdateTransfer).toHaveBeenCalledTimes(1));
    expect(mockUpdateTransfer.mock.calls[0][1]).toEqual(
      expect.objectContaining({ fromAccountId: 'acc-3', toAccountId: 'acc-1', amount: 100, toAmount: 135 }),
    );
  });

  it('names an open row Edit Transaction, with no New button', async () => {
    await renderMoney({ transaction: createExistingTransaction() as any });
    expect(screen.getByText('Edit Transaction')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
  });

  it('draws the shared expense section for a saved row, and not for a new one', async () => {
    const saved = render(
      <TransactionForm
        layout="money"
        transaction={createExistingTransaction() as any}
        onSuccess={mockOnSuccess}
        onCancel={mockOnCancel}
      />,
    );
    expect(await screen.findByTestId('shared-expense-stub')).toHaveAttribute(
      'data-transaction',
      createExistingTransaction().id,
    );
    // A host that takes over no link gets its form closed by the section.
    mockOnCancel.mockClear();
    fireEvent.click(screen.getByText('shared-expense-close'));
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
    saved.unmount();
    await renderMoney();
    expect(screen.queryByTestId('shared-expense-stub')).not.toBeInTheDocument();
  });

  it('draws no shared expense section for a delegate or on a joint account', async () => {
    useAuthStore.setState({ actingAsUserId: 'owner-1' });
    try {
      const delegated = render(
        <TransactionForm
          layout="money"
          transaction={createExistingTransaction() as any}
          onSuccess={mockOnSuccess}
          onCancel={mockOnCancel}
        />,
      );
      await act(async () => {});
      expect(screen.queryByTestId('shared-expense-stub')).not.toBeInTheDocument();
      delegated.unmount();
    } finally {
      act(() => useAuthStore.setState({ actingAsUserId: null }));
    }

    mockAccountsGetAll.mockResolvedValue([...mockAccounts, { ...mockAccounts[0], id: 'acc-j', name: 'Joint', isJoint: true }]);
    render(
      <TransactionForm
        layout="money"
        transaction={createExistingTransaction({ accountId: 'acc-j' }) as any}
        onSuccess={mockOnSuccess}
        onCancel={mockOnCancel}
      />,
    );
    await waitFor(() => expect(mockGetJointReferenceData).toHaveBeenCalledWith('acc-j'));
    expect(screen.queryByTestId('shared-expense-stub')).not.toBeInTheDocument();
  });

  it('draws the shared expense section last, under Warranties', async () => {
    render(
      <TransactionForm
        layout="money"
        transaction={createExistingTransaction({ warrantyCount: 1 }) as any}
        onSuccess={mockOnSuccess}
        onCancel={mockOnCancel}
      />,
    );
    const shared = await screen.findByTestId('shared-expense-stub');
    const warranties = await screen.findByTestId('warranties-line');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(warranties.compareDocumentPosition(shared) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(shared.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe('the split dialog', () => {
    it('opens the split lines in a dialog, and OK keeps them', async () => {
      await renderMoney();
      await typeAmount('50');
      fireEvent.click(screen.getByRole('button', { name: 'Split' }));

      const dialog = await screen.findByRole('dialog', { name: 'Split Transaction' });
      expect(within(dialog).getByTestId('split-editor')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Split Transaction' })).not.toBeInTheDocument(),
      );
      // The Category field now says the row is split, and opens the lines again.
      fireEvent.click(screen.getByRole('button', { name: 'Split (2 lines)' }));
      expect(await screen.findByRole('dialog', { name: 'Split Transaction' })).toBeInTheDocument();
    });

    it('puts back the single category on Cancel', async () => {
      await renderMoney();
      await typeAmount('50');
      fireEvent.click(screen.getByRole('button', { name: 'Split' }));
      const dialog = await screen.findByRole('dialog', { name: 'Split Transaction' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Split Transaction' })).not.toBeInTheDocument(),
      );
      expect(screen.queryByRole('button', { name: /^Split \(/ })).not.toBeInTheDocument();
      expect(screen.getByTestId('combobox-Category')).toBeInTheDocument();
      await enter();
      await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
      expect(mockCreate.mock.calls[0][0].splits).toBeUndefined();
      expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ amount: -50 }));
    });

    it('shows a split row as split, with its lines a click away', async () => {
      await renderMoney({ transaction: createSplitTransaction() as any });
      fireEvent.click(await screen.findByRole('button', { name: 'Split (2 lines)' }));
      expect(await screen.findByRole('dialog', { name: 'Split Transaction' })).toBeInTheDocument();
    });
  });
});

describe('TransactionForm, Money inline line', () => {
  const mockOnSuccess = vi.fn();
  const mockOnCancel = vi.fn();
  const columns = {
    selectionMode: false,
    showAccount: false,
    showNum: true,
    showStatus: true,
    showRunningBalance: true,
    widths: [] as number[],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockAccountsGetAll.mockResolvedValue(mockAccounts);
    mockPayeesGetAll.mockResolvedValue(mockPayees);
    mockGetLastUsedCategory.mockResolvedValue({ categoryId: null });
    mockCategoriesGetAll.mockResolvedValue(mockCategories);
    mockGetRecent.mockResolvedValue([]);
    mockGetRateForDate.mockResolvedValue(1.5);
    mockGetCurrencies.mockResolvedValue([
      { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimalPlaces: 2, isActive: true },
    ]);
  });

  afterEach(() => {
    cleanup();
  });

  async function renderLine(props: Partial<Parameters<typeof TransactionForm>[0]> = {}) {
    await act(async () => {
      render(
        <TransactionForm
          layout="money-inline"
          inlineColumns={columns}
          defaultAccountId="acc-1"
          onSuccess={mockOnSuccess}
          onCancel={mockOnCancel}
          {...props}
        />,
      );
    });
  }

  const line = () => screen.getByRole('group', { name: /Transaction$/ });
  const type = async (field: 'Payment' | 'Deposit', value: string) => {
    await act(async () => {
      fireEvent.change(within(line()).getByLabelText(field), { target: { value } });
    });
  };
  const enter = async () => {
    await act(async () => {
      fireEvent.click(within(line()).getByRole('button', { name: 'Enter' }));
    });
  };
  const pickCategory = async (label: string) => {
    await categoryOffered(label);
    await act(async () => {
      fireEvent.change(screen.getByTestId('combobox-input-Category'), { target: { value: label } });
    });
  };

  it("draws Money's entry line: the register's fields, then Category, Tags and Memo, then its buttons", async () => {
    await renderLine({ onMore: vi.fn() });

    const block = line();
    expect(block).toHaveAttribute('data-inline-entry', 'new');
    expect(within(block).getByLabelText('Number')).toBeInTheDocument();
    expect(within(block).getByLabelText('Payment')).toBeInTheDocument();
    expect(within(block).getByLabelText('Deposit')).toBeInTheDocument();
    expect(within(block).getByTestId('combobox-Payee')).toBeInTheDocument();
    expect(within(block).getByTestId('combobox-Category')).toBeInTheDocument();
    expect(within(block).getByLabelText('Memo')).toBeInTheDocument();
    for (const name of ['Enter', 'Split', 'Cancel', 'More']) {
      expect(within(block).getByRole('button', { name })).toBeInTheDocument();
    }
    // Neither form's chrome: no tabs, no mode group.
    expect(screen.queryByRole('group', { name: 'Transaction type' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Transaction mode' })).not.toBeInTheDocument();
  });

  it('gives each key:value tag key a field beside Tags (issue #3300)', async () => {
    mockTagsGetAll.mockResolvedValueOnce([
      { id: 't-family', name: 'Cost Centre:Family' },
      { id: 't-japan', name: 'Project:Holiday Japan' },
      { id: 't-reimb', name: 'Reimbursable' },
    ]);
    mockTagsGetUsage.mockResolvedValueOnce({
      't-family': { lastUsed: '2026-10-01', count: 1 },
      't-japan': { lastUsed: '2026-10-01', count: 1 },
    });
    await renderLine();

    for (const [key, value] of [['Cost Centre', 'Family'], ['Project', 'Holiday Japan']]) {
      const field = screen.getByRole('group', { name: key });
      fireEvent.click(within(field).getByRole('button'));
      fireEvent.click(screen.getByRole('checkbox', { name: value }));
      expect(within(field).getByRole('button')).toHaveTextContent(value);
    }
    expect(within(line()).getByRole('button', { name: /^Tags:/ })).toHaveTextContent('Select tags...');
  });

  it("hides the reader's tag key fields on a joint account's line", async () => {
    mockTagsGetAll.mockResolvedValueOnce([{ id: 't-japan', name: 'Project:Holiday Japan' }]);
    mockTagsGetUsage.mockResolvedValueOnce({ 't-japan': { lastUsed: '2026-10-01', count: 1 } });
    // Accounts and tags answer after usage, so the model has key fields by the
    // time the account turns out to be a joint one.
    let answer!: (accounts: unknown[]) => void;
    mockAccountsGetAll.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await renderLine({ defaultAccountId: 'acc-j' });
    await act(async () => answer([...mockAccounts, { ...mockAccounts[0], id: 'acc-j', name: 'Joint', isJoint: true }]));
    await waitFor(() => expect(mockGetJointReferenceData).toHaveBeenCalledWith('acc-j'));
    expect(within(line()).queryByRole('group', { name: 'Project' })).not.toBeInTheDocument();
    expect(within(line()).queryByText('Tags')).not.toBeInTheDocument();
  });

  it('posts a Payment as a negative amount and a Deposit as a positive one', async () => {
    await renderLine();
    await type('Payment', '25');
    await enter();
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ accountId: 'acc-1', amount: -25 }));

    cleanup();
    vi.clearAllMocks();
    await renderLine();
    await type('Deposit', '40');
    await enter();
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ amount: 40 }));
  });

  it('moves the amount to Deposit when one is typed there, and leaves it when Payment is emptied', async () => {
    await renderLine();
    await type('Payment', '25');
    await type('Deposit', '30');
    expect(within(line()).getByLabelText('Payment')).toHaveValue('');
    await enter();
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ amount: 30 }));
  });

  it('saves on Enter in a field and cancels on Escape', async () => {
    await renderLine();
    await type('Payment', '12');
    await act(async () => {
      fireEvent.keyDown(within(line()).getByLabelText('Memo'), { key: 'Enter' });
    });
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(within(line()).getByLabelText('Number'), { key: 'Escape' });
    expect(mockOnCancel).toHaveBeenCalledOnce();
  });

  it('makes the line a transfer to the account chosen in Category, from a Payment', async () => {
    await renderLine();
    await type('Payment', '125');
    await pickCategory('Transfer : Savings');
    await enter();

    await waitFor(() => expect(mockCreateTransfer).toHaveBeenCalledTimes(1));
    expect(mockCreateTransfer.mock.calls[0][0]).toEqual(
      expect.objectContaining({ fromAccountId: 'acc-1', toAccountId: 'acc-2', amount: 125 }),
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('keeps the payee typed, and drops a category picked before, when the line becomes a transfer', async () => {
    await renderLine();
    await act(async () => {
      fireEvent.change(screen.getByTestId('combobox-input-Payee'), { target: { value: 'Corner Store' } });
    });
    await type('Payment', '30');
    await pickCategory('Groceries');
    await pickCategory('Transfer : Savings');
    await enter();

    await waitFor(() => expect(mockCreateTransfer).toHaveBeenCalledTimes(1));
    expect(mockCreateTransfer.mock.calls[0][0]).toEqual(
      expect.objectContaining({ payeeName: 'Corner Store', categoryId: null, amount: 30 }),
    );
  });

  it('makes the line a transfer from the account chosen in Category, into a Deposit', async () => {
    await renderLine();
    await type('Deposit', '80');
    await pickCategory('Transfer : Savings');
    expect(within(line()).getByLabelText('Deposit')).toHaveValue('80.00');
    await enter();

    await waitFor(() => expect(mockCreateTransfer).toHaveBeenCalledTimes(1));
    expect(mockCreateTransfer.mock.calls[0][0]).toEqual(
      expect.objectContaining({ fromAccountId: 'acc-2', toAccountId: 'acc-1', amount: 80 }),
    );
  });

  it('keeps a figure typed in another currency through a transfer and back', async () => {
    sessionStorage.setItem(LAST_TRANSACTION_CURRENCY_KEY, JSON.stringify({ value: 'USD', savedAt: Date.now() }));
    try {
      await renderLine();
      await waitFor(() => expect(mockGetRateForDate).toHaveBeenCalledWith('USD', 'CAD', expect.any(String)));
      await act(async () => {});
      await type('Deposit', '100');
      await pickCategory('Transfer : Savings');
      await pickCategory('Groceries');
      await enter();
      await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
      const sent = mockCreate.mock.calls[0][0];
      expect(Math.abs(sent.originalAmount)).toBe(100);
      expect(sent.originalCurrencyCode).toBe('USD');
    } finally {
      sessionStorage.removeItem(LAST_TRANSACTION_CURRENCY_KEY);
    }
  });

  it('offers only accounts in the line\'s own currency as transfers', async () => {
    await renderLine();
    await categoryOffered('Transfer : Savings');
    const offered = screen.getByTestId('combobox-Category').dataset.options?.split('\n') ?? [];
    expect(offered).not.toContain('Transfer : Chequing');
    expect(offered.some((option) => option.includes('USD Account'))).toBe(false);
  });

  it('becomes a transaction again when its account moves to another currency than the transfer\'s', async () => {
    await renderLine({ inlineColumns: { ...columns, showAccount: true } });
    await type('Payment', '50');
    await pickCategory('Transfer : Savings');
    const accountSelect = Array.from(line().querySelectorAll('select')).find((select) =>
      Array.from(select.options).some((option) => option.value === 'acc-3'),
    );
    await act(async () => {
      fireEvent.change(accountSelect!, { target: { value: 'acc-3' } });
    });
    await enter();

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ accountId: 'acc-3', amount: -50 }));
    expect(mockCreateTransfer).not.toHaveBeenCalled();
  });

  it('converts an existing expense in place when an account is chosen in Category', async () => {
    await renderLine({ transaction: createExistingTransaction() as any });
    expect(line()).toHaveAttribute('data-inline-entry', '123e4567-e89b-12d3-a456-426614174000');
    await pickCategory('Transfer : Savings');
    await enter();

    await waitFor(() => expect(mockConvertToTransfer).toHaveBeenCalledTimes(1));
    expect(mockCreateTransfer).not.toHaveBeenCalled();
  });

  it('hands a new entry to the full form from More, with what was typed', async () => {
    const onMore = vi.fn();
    await renderLine({ onMore });
    await type('Payment', '25');
    fireEvent.click(within(line()).getByRole('button', { name: 'More' }));
    expect(onMore).toHaveBeenCalledWith(expect.objectContaining({ mode: 'normal', accountId: 'acc-1', amount: -25 }));

    cleanup();
    await renderLine({ onMore, transaction: createExistingTransaction() as any });
    fireEvent.click(within(line()).getByRole('button', { name: 'More' }));
    expect(onMore).toHaveBeenLastCalledWith(undefined);
  });

  // An incoming transfer: the row in Chequing, the money from Savings.
  const incomingTransfer = (overrides = {}) =>
    createExistingTransaction({
      id: 'tx-in',
      amount: 80,
      payeeId: null,
      payeeName: 'Transfer',
      categoryId: null,
      category: null,
      isTransfer: true,
      linkedTransactionId: 'tx-out',
      linkedTransaction: { id: 'tx-out', accountId: 'acc-2', amount: -80, currencyCode: 'CAD', isSplit: false },
      ...overrides,
    });

  it("keeps a duplicated incoming transfer's direction: the amount under Deposit, from the other account", async () => {
    await renderLine({ duplicateFrom: incomingTransfer() as any });
    expect(within(line()).getByLabelText('Deposit')).toHaveValue('80.00');
    expect(within(line()).getByLabelText('Payment')).toHaveValue('');
    await enter();

    await waitFor(() => expect(mockCreateTransfer).toHaveBeenCalledTimes(1));
    expect(mockCreateTransfer.mock.calls[0][0]).toEqual(
      expect.objectContaining({ fromAccountId: 'acc-2', toAccountId: 'acc-1', amount: 80 }),
    );
  });

  it("re-transfers a stored transfer from the line's own account once it is a Payment", async () => {
    await renderLine({ transaction: incomingTransfer() as any });
    // Out of the transfer, into a payment, then back to a transfer to Savings:
    // the stored pair (Savings to Chequing) must not come back with it.
    await pickCategory('Groceries');
    await type('Payment', '80');
    await pickCategory('Transfer : Savings');
    expect(within(line()).getByLabelText('Payment')).toHaveValue('80.00');
    await enter();

    await waitFor(() => expect(mockUpdateTransfer).toHaveBeenCalledTimes(1));
    expect(mockUpdateTransfer.mock.calls[0][1]).toEqual(
      expect.objectContaining({ fromAccountId: 'acc-1', toAccountId: 'acc-2' }),
    );
  });

  it('hands More its number, tags and split lines, and a line seeded from them holds them again', async () => {
    const onMore = vi.fn();
    await renderLine({ onMore });
    await act(async () => {
      fireEvent.change(within(line()).getByLabelText('Number'), { target: { value: 'CHK-9' } });
    });
    await type('Payment', '50');
    fireEvent.click(within(line()).getByRole('button', { name: 'Split' }));
    const dialog = await screen.findByRole('dialog', { name: 'Split Transaction' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(within(line()).getByRole('button', { name: 'Split (2 lines)' })).toBeInTheDocument());
    fireEvent.click(within(line()).getByRole('button', { name: 'More' }));

    const draft = onMore.mock.calls[0][0];
    expect(draft).toEqual(expect.objectContaining({ mode: 'normal', referenceNumber: 'CHK-9', amount: -50, categoryId: undefined }));
    expect(draft.splits).toHaveLength(2);

    cleanup();
    await renderLine({ onMore, draft: { ...draft, tagIds: ['tag-1'] } });
    expect(within(line()).getByLabelText('Number')).toHaveValue('CHK-9');
    expect(within(line()).getByRole('button', { name: 'Split (2 lines)' })).toBeInTheDocument();
    fireEvent.click(within(line()).getByRole('button', { name: 'More' }));
    expect(onMore.mock.calls[1][0]).toEqual(expect.objectContaining({ referenceNumber: 'CHK-9', tagIds: ['tag-1'] }));
    expect(onMore.mock.calls[1][0].splits).toHaveLength(2);
  });

  it('hands More a figure typed in another currency as that currency and figure', async () => {
    sessionStorage.setItem(LAST_TRANSACTION_CURRENCY_KEY, JSON.stringify({ value: 'USD', savedAt: Date.now() }));
    try {
      const onMore = vi.fn();
      await renderLine({ onMore });
      await type('Payment', '20');
      fireEvent.click(within(line()).getByRole('button', { name: 'More' }));
      expect(onMore).toHaveBeenCalledWith(
        expect.objectContaining({ originalCurrencyCode: 'USD', originalAmount: -20, amount: undefined }),
      );
    } finally {
      sessionStorage.removeItem(LAST_TRANSACTION_CURRENCY_KEY);
    }
  });

  it('offers no Split in a joint account, as the other forms do not', async () => {
    mockAccountsGetAll.mockResolvedValue([...mockAccounts, { ...mockAccounts[0], id: 'acc-j', name: 'Joint', isJoint: true }]);
    await renderLine({ defaultAccountId: 'acc-j' });
    await waitFor(() => expect(within(line()).getByRole('button', { name: 'Split' })).toBeDisabled());
  });

  it('leaves the line on Escape through onDismiss, which asks first, and Cancel still cancels', async () => {
    const onDismiss = vi.fn();
    await renderLine({ onDismiss });
    fireEvent.keyDown(within(line()).getByLabelText('Number'), { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(mockOnCancel).not.toHaveBeenCalled();
  });

  it("leaves an Escape that closes something the line opened to that, not the line", async () => {
    await renderLine();
    // The date's calendar.
    await act(async () => {
      fireEvent.click(within(line()).getByRole('button', { name: 'Open date picker' }));
    });
    expect(within(line()).getByRole('button', { name: 'Open date picker' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(within(line()).getByLabelText('Number'), { key: 'Escape' });
    expect(mockOnCancel).not.toHaveBeenCalled();

    // A dialog, portaled out of the line: its keys still bubble through React.
    await type('Payment', '50');
    fireEvent.click(within(line()).getByRole('button', { name: 'Split' }));
    const dialog = await screen.findByRole('dialog', { name: 'Split Transaction' });
    await act(async () => {
      fireEvent.keyDown(within(dialog).getByRole('button', { name: 'OK' }), { key: 'Escape' });
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Split Transaction' })).not.toBeInTheDocument(),
    );
    expect(mockOnCancel).not.toHaveBeenCalled();
    expect(line()).toBeInTheDocument();
  });

  it('opens the split lines in the split dialog', async () => {
    await renderLine();
    await type('Payment', '50');
    fireEvent.click(within(line()).getByRole('button', { name: 'Split' }));
    const dialog = await screen.findByRole('dialog', { name: 'Split Transaction' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Split Transaction' })).not.toBeInTheDocument(),
    );
    expect(within(line()).getByRole('button', { name: 'Split (2 lines)' })).toBeInTheDocument();
  });
});
