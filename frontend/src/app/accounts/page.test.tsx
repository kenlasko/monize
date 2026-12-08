import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@/test/render';
import AccountsPage from './page';
import { notifyUndoRedo } from '@/lib/undoRedoSignal';
import { useRouter } from 'next/navigation';

// Module-level state for controlling form modal in tests
const formModalState = {
  showForm: false,
  editingItem: null as any,
  isEditing: false,
};

// Captured onSubmit from AccountForm for testing
let capturedOnSubmit: ((data: any) => Promise<void>) | null = null;

// Mock next/image
vi.mock('next/image', () => ({
  default: ({ priority, fill, ...props }: any) => <img alt="" {...props} />,
}));

// Mock next/dynamic - expose onSubmit/onCancel for form testing
vi.mock('next/dynamic', () => ({
  default: () => (props: any) => {
    // The Account Balances chart: its bars, each a button that clicks through.
    if (props.onAccountClick !== undefined) {
      return (
        <div data-testid="chart-account-balances" data-currency={props.currencyCode}>
          {props.data.map((b: any) => (
            <button key={b.accountId} data-testid={`bar-${b.accountId}`} onClick={() => props.onAccountClick(b.accountId)}>
              {b.accountName}:{b.balance}
            </button>
          ))}
          <button onClick={props.onCollapse}>Hide chart</button>
        </div>
      );
    }
    capturedOnSubmit = props.onSubmit ?? null;
    return (
      <div data-testid="account-form">
        <button
          data-testid="submit-form"
          onClick={() => props.onSubmit && props.onSubmit({})}
        >
          Submit
        </button>
      </div>
    );
  },
}));

// Mock logger
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

// Mock errors
vi.mock('@/lib/errors', () => ({
  getErrorMessage: vi.fn((_e: any, fallback: string) => fallback),
  showErrorToast: vi.fn(),
}));

// Mock auth store
vi.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector?: any) => {
      const state = {
        user: {
          id: 'test-user-id',
          email: 'test@example.com',
          firstName: 'Test',
          lastName: 'User',
          role: 'user',
          hasPassword: true,
        },
        isAuthenticated: true,
        isLoading: false,
        _hasHydrated: true,
        logout: vi.fn(),
      };
      return selector ? selector(state) : state;
    },
    {
      getState: vi.fn(() => ({
        user: { id: 'test-user-id', email: 'test@example.com', firstName: 'Test', lastName: 'User', role: 'user', hasPassword: true },
        isAuthenticated: true,
        isLoading: false,
        _hasHydrated: true,
      })),
    },
  ),
}));

// Mock preferences store
vi.mock('@/store/preferencesStore', () => ({
  usePreferencesStore: (selector?: any) => {
    const state = {
      preferences: { twoFactorEnabled: true, theme: 'system', defaultCurrency: 'USD' },
      isLoaded: true,
      _hasHydrated: true,
    };
    return selector ? selector(state) : state;
  },
}));

// Mock auth API
vi.mock('@/lib/auth', () => ({
  authApi: {
    getAuthMethods: vi.fn().mockResolvedValue({
      local: true, oidc: false, registration: true, smtp: false, force2fa: false, demo: false,
    }),
  },
}));

// Mock accounts API
const mockGetAll = vi.fn().mockResolvedValue([]);
const mockGetAllFresh = vi.fn().mockResolvedValue([]);
const mockCreate = vi.fn();
const mockUpdate = vi.fn();

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: any[]) => mockGetAll(...args),
    getAllFresh: (...args: any[]) => mockGetAllFresh(...args),
    create: (...args: any[]) => mockCreate(...args),
    update: (...args: any[]) => mockUpdate(...args),
  },
}));

const mockGetInstitutions = vi.fn().mockResolvedValue([]);
vi.mock('@/lib/institutions', () => ({
  institutionsApi: { getAll: (...args: any[]) => mockGetInstitutions(...args) },
}));

// Mock investments API
const mockGetPortfolioSummary = vi.fn().mockResolvedValue(null);

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getPortfolioSummary: (...args: any[]) => mockGetPortfolioSummary(...args),
  },
}));

// Mock child components
vi.mock('@/components/accounts/AccountList', () => ({
  AccountList: ({ accounts, onEdit, incompleteHoldingAccountIds }: any) => (
    <div data-testid="account-list" data-incomplete={[...(incompleteHoldingAccountIds ?? [])].join(',')}>
      {accounts.map((a: any) => (
        <div key={a.id} data-testid={`account-${a.id}`}>
          {a.name}
          <button data-testid={`edit-${a.id}`} onClick={() => onEdit(a)}>Edit</button>
        </div>
      ))}
    </div>
  ),
}));

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ children, isOpen }: any) => isOpen ? <div data-testid="modal">{children}</div> : null,
}));

vi.mock('@/components/ui/UnsavedChangesDialog', () => ({
  UnsavedChangesDialog: () => null,
}));

vi.mock('@/components/ui/LoadingSpinner', () => ({
  LoadingSpinner: ({ text }: { text?: string }) => <div data-testid="loading-spinner">{text}</div>,
}));

vi.mock('@/components/ui/SummaryCard', () => ({
  SummaryCard: ({ label, value }: any) => <div data-testid={`summary-${label}`}>{value}</div>,
  SummaryIcons: { accounts: null, money: null, checkmark: null, cross: null },
}));

vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="page-layout">{children}</div>,
}));

vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title, subtitle, actions, primaryAction }: { title: string; subtitle?: string; actions?: React.ReactNode; primaryAction?: React.ReactNode }) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
      {actions}
      {primaryAction}
    </div>
  ),
}));

vi.mock('@/hooks/useFormModal', () => ({
  useFormModal: () => ({
    showForm: formModalState.showForm,
    editingItem: formModalState.editingItem,
    openCreate: vi.fn(),
    openEdit: vi.fn(),
    close: vi.fn(),
    isEditing: formModalState.isEditing,
    modalProps: { pushHistory: true, onBeforeClose: vi.fn() },
    setFormDirty: vi.fn(),
    unsavedChangesDialog: { isOpen: false, onSave: vi.fn(), onDiscard: vi.fn(), onCancel: vi.fn() },
    formSubmitRef: { current: null },
  }),
}));

// `convertToDefault` returns null for a pair it has no rate for. The mock has to
// do the same, or the missing-rate assertions below would pass over a hook that
// still fabricates a figure.
let mockRates: Record<string, number> = { USD: 1 };
vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({
    convertToDefault: (val: number, from: string) => {
      const rate = mockRates[from];
      return rate === undefined ? null : val * rate;
    },
    defaultCurrency: 'USD',
  }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (val: number) => `$${val.toFixed(2)}`,
      formatNumber: (val: number) => val.toString(),
    }),
  };
});
const mockAccounts = [
  { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 5000, isClosed: false, canDelete: true },
  { id: 'acc-2', name: 'Savings', accountType: 'SAVINGS', accountSubType: null, currencyCode: 'USD', currentBalance: 10000, isClosed: false, canDelete: true },
  { id: 'acc-3', name: 'Credit Card', accountType: 'CREDIT_CARD', accountSubType: null, currencyCode: 'USD', currentBalance: -2000, isClosed: false, canDelete: false },
  { id: 'acc-4', name: 'Old Account', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 0, isClosed: true, canDelete: true },
  { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
];

describe('AccountsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAll.mockResolvedValue([]);
    mockGetPortfolioSummary.mockResolvedValue(null);
    mockGetInstitutions.mockResolvedValue([]);
    mockRates = { USD: 1 };
    // Reset form modal state
    formModalState.showForm = false;
    formModalState.editingItem = null;
    formModalState.isEditing = false;
    capturedOnSubmit = null;
  });

  it('renders the page header with title', async () => {
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByText('Accounts')).toBeInTheDocument();
    });
  });

  it('renders the page subtitle', async () => {
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Manage your bank accounts/i)).toBeInTheDocument();
    });
  });

  it('renders within page layout', async () => {
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('page-layout')).toBeInTheDocument();
    });
  });

  it('renders summary cards', async () => {
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('summary-Total Active Accounts')).toBeInTheDocument();
    });
  });

  it('shows loading spinner while data is loading', async () => {
    mockGetAll.mockReturnValue(new Promise(() => {}));
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });
  });

  describe('returning to the page', () => {
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    }

    it('draws the last list at once and refreshes it underneath', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      const first = await act(async () => render(<AccountsPage />));
      await waitFor(() => expect(screen.getByTestId('account-acc-1')).toBeInTheDocument());
      first.unmount();

      const fresh = deferred<typeof mockAccounts>();
      mockGetAll.mockReturnValue(fresh.promise);
      await act(async () => render(<AccountsPage />));
      // No spinner: the previous answer is on screen, marked busy.
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
      expect(screen.getByTestId('account-acc-1')).toBeInTheDocument();
      expect(screen.getByTestId('account-list').parentElement).toHaveAttribute('aria-busy', 'true');

      await act(async () => fresh.resolve([{ ...mockAccounts[0], name: 'Renamed' }]));
      await waitFor(() => expect(screen.getByTestId('account-acc-1')).toHaveTextContent('Renamed'));
      expect(screen.queryByTestId('account-acc-2')).not.toBeInTheDocument();
      expect(screen.getByTestId('account-list').parentElement).toHaveAttribute('aria-busy', 'false');
    });

    it('keeps nothing from a failed load, so the next visit waits for a real answer', async () => {
      mockGetAll.mockRejectedValue(new Error('down'));
      const first = await act(async () => render(<AccountsPage />));
      await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());
      first.unmount();

      mockGetAll.mockReturnValue(new Promise(() => {}));
      await act(async () => render(<AccountsPage />));
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });

    it('keeps nothing when the institutions failed, so their logos are not lost for good', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      mockGetInstitutions.mockRejectedValue(new Error('down'));
      const first = await act(async () => render(<AccountsPage />));
      await waitFor(() => expect(screen.getByTestId('account-acc-1')).toBeInTheDocument());
      first.unmount();

      mockGetAll.mockReturnValue(new Promise(() => {}));
      await act(async () => render(<AccountsPage />));
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });

    it('drops the older snapshot when a later load could not keep its own', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      const first = await act(async () => render(<AccountsPage />));
      await waitFor(() => expect(screen.getByTestId('account-acc-2')).toBeInTheDocument());

      // A write's reload draws new rows, but the institutions fail beside it.
      mockGetAll.mockResolvedValue([mockAccounts[0]]);
      mockGetInstitutions.mockRejectedValue(new Error('down'));
      await act(async () => notifyUndoRedo());
      await waitFor(() => expect(screen.queryByTestId('account-acc-2')).not.toBeInTheDocument());
      first.unmount();

      mockGetAll.mockReturnValue(new Promise(() => {}));
      await act(async () => render(<AccountsPage />));
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });

    it('keeps the list on screen through a reload after a write', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      await act(async () => render(<AccountsPage />));
      await waitFor(() => expect(screen.getByTestId('account-acc-2')).toBeInTheDocument());
      const fresh = deferred<typeof mockAccounts>();
      mockGetAll.mockReturnValue(fresh.promise);

      await act(async () => notifyUndoRedo());
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
      expect(screen.getByTestId('account-acc-2')).toBeInTheDocument();

      await act(async () => fresh.resolve([mockAccounts[0]]));
      await waitFor(() => expect(screen.queryByTestId('account-acc-2')).not.toBeInTheDocument());
    });
  });

  it('renders + New Account button', async () => {
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByText('+ New Account')).toBeInTheDocument();
    });
  });

  it('folds the summary cards and remembers the fold in this browser', async () => {
    localStorage.removeItem('accounts.summary.collapsed');
    const { unmount } = await act(async () => render(<AccountsPage />));
    expect(screen.getByTestId('summary-Total Active Accounts')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Hide summary/ }));
    expect(screen.queryByTestId('summary-Total Active Accounts')).not.toBeInTheDocument();
    expect(screen.queryByTestId('summary-Total Assets')).not.toBeInTheDocument();
    expect(localStorage.getItem('accounts.summary.collapsed')).toBe('true');

    unmount();
    await act(async () => render(<AccountsPage />));
    const toggle = screen.getByRole('button', { name: /Show summary/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('summary-Total Active Accounts')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByTestId('summary-Total Active Accounts')).toBeInTheDocument();
    localStorage.removeItem('accounts.summary.collapsed');
  });

  describe('the Account Balances chart', () => {
    beforeEach(() => localStorage.removeItem('accounts.chart.collapsed'));

    it('draws a bar per open account with a balance, largest first, in the reporting currency', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      mockGetPortfolioSummary.mockResolvedValue({
        holdingsByAccount: [{ accountId: 'acc-5', totalMarketValue: 7000 }],
      });
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('bar-acc-5')).toBeInTheDocument();
      });
      const chart = screen.getByTestId('chart-account-balances');
      expect(chart).toHaveAttribute('data-currency', 'USD');
      expect(Array.from(chart.querySelectorAll('[data-testid^="bar-"]')).map((b) => b.textContent)).toEqual([
        'Savings:10000',
        'Brokerage:7000',
        'Checking:5000',
        'Credit Card:-2000',
      ]);
      // A closed account is not drawn.
      expect(screen.queryByTestId('bar-acc-4')).not.toBeInTheDocument();
    });

    it('opens an account from its bar the way its row does', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('bar-acc-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('bar-acc-1'));
      expect(useRouter().push).toHaveBeenCalledWith('/transactions?accountId=acc-1');
    });

    it('folds the chart and remembers the fold in this browser', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      const { unmount } = render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Hide chart' }));
      expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
      expect(localStorage.getItem('accounts.chart.collapsed')).toBe('true');

      unmount();
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('chart-collapsed-strip')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('chart-collapsed-strip'));
      expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
    });

    it('draws no chart when no open account holds a balance', async () => {
      mockGetAll.mockResolvedValue([mockAccounts[3]]);
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('account-list')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
    });
  });

  it('renders account list after data loads', async () => {
    mockGetAll.mockResolvedValue(mockAccounts);
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('account-list')).toBeInTheDocument();
    });
  });

  it('displays all accounts in the account list', async () => {
    mockGetAll.mockResolvedValue(mockAccounts);
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByText('Checking')).toBeInTheDocument();
      expect(screen.getByText('Savings')).toBeInTheDocument();
      expect(screen.getByText('Credit Card')).toBeInTheDocument();
    });
  });

  describe('live refresh', () => {
    // Reconcile figures and balances move on writes this tab never saw, so the
    // list is re-read past its cache when the page is shown again.
    const withCount = (count: number) => [{ ...mockAccounts[0], unreconciledCount: count }];

    it('re-reads the list, past its cache, when the page regains focus', async () => {
      mockGetAll.mockResolvedValue(withCount(5));
      render(<AccountsPage />);
      await waitFor(() => expect(screen.getByText('Checking')).toBeInTheDocument());

      mockGetAllFresh.mockResolvedValue([{ ...mockAccounts[0], name: 'Checking (fresh)' }]);
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      await waitFor(() => expect(screen.getByText('Checking (fresh)')).toBeInTheDocument());
      expect(mockGetAllFresh).toHaveBeenCalledWith(true);
      expect(mockGetAllFresh).toHaveBeenCalledTimes(1);
    });

    it('collapses the focus and visibility events of one return into one re-read', async () => {
      render(<AccountsPage />);
      await waitFor(() => expect(mockGetAll).toHaveBeenCalled());

      let resolve: (value: unknown[]) => void = () => {};
      mockGetAllFresh.mockReturnValue(new Promise((r) => { resolve = r; }));
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });
      expect(mockGetAllFresh).toHaveBeenCalledTimes(1);
      await act(async () => {
        resolve([]);
      });
    });

    it('keeps the list on screen when a re-read fails', async () => {
      mockGetAll.mockResolvedValue(mockAccounts);
      render(<AccountsPage />);
      await waitFor(() => expect(screen.getByText('Checking')).toBeInTheDocument());

      mockGetAllFresh.mockRejectedValue(new Error('offline'));
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      expect(screen.getByText('Checking')).toBeInTheDocument();
    });
  });

  it('calls getAll with true to include closed accounts', async () => {
    render(<AccountsPage />);
    await waitFor(() => {
      expect(mockGetAll).toHaveBeenCalledWith(true);
    });
  });

  it('fetches portfolio summary on mount', async () => {
    render(<AccountsPage />);
    await waitFor(() => {
      expect(mockGetPortfolioSummary).toHaveBeenCalled();
    });
  });

  it('shows correct account count for active accounts', async () => {
    mockGetAll.mockResolvedValue(mockAccounts);
    render(<AccountsPage />);
    await waitFor(() => {
      // 4 active accounts (excluding the closed one)
      expect(screen.getByTestId('summary-Total Active Accounts')).toHaveTextContent('4');
    });
  });

  it('calculates net worth correctly (assets minus liabilities)', async () => {
    mockGetAll.mockResolvedValue(mockAccounts);
    render(<AccountsPage />);
    await waitFor(() => {
      // Assets: 5000 + 10000 + 0 (brokerage) = 15000
      // Liabilities: 2000 (credit card abs)
      // Net worth: 15000 - 2000 = 13000
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$13000.00');
    });
  });

  it('calculates total assets correctly', async () => {
    mockGetAll.mockResolvedValue(mockAccounts);
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$15000.00');
    });
  });

  /**
   * A closed account left holding a balance still counts in the money cards,
   * as it does in the server's net worth; it is not an active account, so the
   * count leaves it out. A closed account at zero (acc-4) adds nothing.
   */
  it('counts a closed account that still holds a balance in the money cards, not the count', async () => {
    mockGetAll.mockResolvedValue([
      ...mockAccounts,
      { id: 'acc-6', name: 'Old Savings', accountType: 'SAVINGS', accountSubType: null, currencyCode: 'USD', currentBalance: 250, isClosed: true, canDelete: true },
      { id: 'acc-7', name: 'Old Card', accountType: 'CREDIT_CARD', accountSubType: null, currencyCode: 'USD', currentBalance: -100, isClosed: true, canDelete: true },
    ]);
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$15250.00');
    });
    expect(screen.getByTestId('summary-Total Liabilities')).toHaveTextContent('$2100.00');
    expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$13150.00');
    expect(screen.getByTestId('summary-Total Active Accounts')).toHaveTextContent('4');
  });

  it('leaves a closed account with a balance out when it is excluded from net worth', async () => {
    mockGetAll.mockResolvedValue([
      ...mockAccounts,
      { id: 'acc-6', name: 'Old Savings', accountType: 'SAVINGS', accountSubType: null, currencyCode: 'USD', currentBalance: 250, isClosed: true, canDelete: true, excludeFromNetWorth: true },
    ]);
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$13000.00');
    });
  });

  it('calculates total liabilities correctly', async () => {
    mockGetAll.mockResolvedValue(mockAccounts);
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('summary-Total Liabilities')).toHaveTextContent('$2000.00');
    });
  });

  /**
   * An account flagged out of net worth was rendered into all three money
   * cards, so the Accounts page reported a net worth that disagreed with every
   * other surface (the server's net-worth series filters on
   * `exclude_from_net_worth = false`). The flag governs the three money totals
   * and not the account count.
   */
  describe('an account excluded from net worth', () => {
    const excludedFixture = [
      { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 5000, isClosed: false, canDelete: true, excludeFromNetWorth: false },
      { id: 'acc-2', name: 'Vacation Fund', accountType: 'SAVINGS', accountSubType: null, currencyCode: 'USD', currentBalance: 10000, isClosed: false, canDelete: true, excludeFromNetWorth: true },
      { id: 'acc-3', name: 'Credit Card', accountType: 'CREDIT_CARD', accountSubType: null, currencyCode: 'USD', currentBalance: -2000, isClosed: false, canDelete: true, excludeFromNetWorth: false },
      { id: 'acc-4', name: 'Store Card', accountType: 'CREDIT_CARD', accountSubType: null, currencyCode: 'USD', currentBalance: -700, isClosed: false, canDelete: true, excludeFromNetWorth: true },
    ];

    it('leaves an excluded asset out of Net Worth and Total Assets', async () => {
      mockGetAll.mockResolvedValue(excludedFixture);
      render(<AccountsPage />);
      await waitFor(() => {
        // 5000 only -- the 10000 savings account is excluded.
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$5000.00');
      });
      // 5000 - 2000; neither excluded account contributes.
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$3000.00');
    });

    it('leaves an excluded liability out of Net Worth and Total Liabilities', async () => {
      mockGetAll.mockResolvedValue(excludedFixture);
      render(<AccountsPage />);
      await waitFor(() => {
        // 2000 only -- the 700 store card is excluded.
        expect(screen.getByTestId('summary-Total Liabilities')).toHaveTextContent('$2000.00');
      });
    });

    it('still counts an excluded account in Total Active Accounts', async () => {
      mockGetAll.mockResolvedValue(excludedFixture);
      render(<AccountsPage />);
      await waitFor(() => {
        // The flag is about money, not about how many accounts the user has.
        expect(screen.getByTestId('summary-Total Active Accounts')).toHaveTextContent('4');
      });
    });

    it('leaves an excluded brokerage account out of the totals', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 5000, isClosed: false, canDelete: true, excludeFromNetWorth: false },
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false, excludeFromNetWorth: true },
      ]);
      mockGetPortfolioSummary.mockResolvedValue({
        holdingsByAccount: [
          { accountId: 'acc-5', totalMarketValue: 50000, cashBalance: 0, unpricedHoldingsCount: 0 },
        ],
      });
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$5000.00');
      });
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$5000.00');
    });

    it('does not mark the totals partial merely because an account is excluded', async () => {
      mockGetAll.mockResolvedValue(excludedFixture);
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$3000.00');
      });
      // An account the user chose to leave out is not an unknown value: the
      // remaining total is complete, so it keeps its measured presentation.
      expect(screen.getByTestId('summary-Net Worth')).not.toHaveTextContent('partial total');
    });
  });

  it('handles API error gracefully', async () => {
    const { showErrorToast } = await import('@/lib/errors');
    mockGetAll.mockRejectedValueOnce(new Error('Network error'));
    render(<AccountsPage />);
    await waitFor(() => {
      expect(showErrorToast).toHaveBeenCalledWith(expect.any(Error), 'Failed to load accounts');
    });
  });

  it('uses brokerage market values from portfolio summary (holdings only, cash in linked account)', async () => {
    mockGetAll.mockResolvedValue([
      { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
    ]);
    mockGetPortfolioSummary.mockResolvedValue({
      holdingsByAccount: [
        { accountId: 'acc-5', totalMarketValue: 50000, cashBalance: 5000 },
      ],
    });
    render(<AccountsPage />);
    await waitFor(() => {
      // Brokerage value: 50000 (holdings only; cash balance is in the linked INVESTMENT_CASH account)
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$50000.00');
    });
  });

  it('counts linked brokerage/cash pair as a single account in the Total Active Accounts widget', async () => {
    mockGetAll.mockResolvedValue([
      { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 5000, isClosed: false, canDelete: true, linkedAccountId: null },
      { id: 'acc-brokerage', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false, linkedAccountId: 'acc-cash' },
      { id: 'acc-cash', name: 'Brokerage Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', currencyCode: 'USD', currentBalance: 5000, isClosed: false, canDelete: false, linkedAccountId: 'acc-brokerage' },
    ]);
    render(<AccountsPage />);
    await waitFor(() => {
      // 1 chequing + 1 linked brokerage/cash pair = 2, not 3.
      expect(screen.getByTestId('summary-Total Active Accounts')).toHaveTextContent('2');
    });
  });

  it('does not double-count investment cash in brokerage and linked cash account', async () => {
    mockGetAll.mockResolvedValue([
      { id: 'acc-brokerage', name: 'My Investments - Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false, linkedAccountId: 'acc-cash' },
      { id: 'acc-cash', name: 'My Investments - Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', currencyCode: 'USD', currentBalance: 5000, isClosed: false, canDelete: false, linkedAccountId: 'acc-brokerage' },
    ]);
    mockGetPortfolioSummary.mockResolvedValue({
      holdingsByAccount: [
        { accountId: 'acc-brokerage', totalMarketValue: 50000, cashBalance: 5000 },
      ],
    });
    render(<AccountsPage />);
    await waitFor(() => {
      // Total should be 50000 (holdings) + 5000 (cash account) = 55000
      // NOT 55000 (holdings+cash in brokerage) + 5000 (cash account) = 60000 (double-counted)
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$55000.00');
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$55000.00');
    });
  });

  it('handles portfolio summary fetch failure gracefully', async () => {
    mockGetAll.mockResolvedValue(mockAccounts);
    mockGetPortfolioSummary.mockRejectedValue(new Error('API error'));
    render(<AccountsPage />);
    // Page should still render without crashing
    await waitFor(() => {
      expect(screen.getByTestId('account-list')).toBeInTheDocument();
    });
  });

  /**
   * The two ways this page used to turn an unknown into a measured figure.
   *
   * A failed portfolio request became `null` and each brokerage account's market
   * value `?? 0`, so 100,000 of holdings dropped silently out of Assets and Net
   * Worth. And a missing exchange rate returned the amount unconverted, so a
   * 100.00 EUR balance was summed into a USD total as 100.00 and labelled USD.
   */
  describe('an unknown value is not a measured zero', () => {
    it('marks the totals partial when the portfolio request fails', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 20000, isClosed: false, canDelete: true },
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
      ]);
      mockGetPortfolioSummary.mockRejectedValue(new Error('API error'));
      render(<AccountsPage />);

      await waitFor(() => {
        // The 20,000 that is known still shows, but it is flagged rather than
        // presented as the whole of Assets.
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$20000.00');
      });
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('partial total');
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('partial total');
    });

    it('marks a total that includes an estimated amount, beside its partial marker', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 20000, isClosed: false, canDelete: true, provisionalCount: 1 },
        { id: 'acc-2', name: 'Visa', accountType: 'CREDIT_CARD', accountSubType: null, currencyCode: 'USD', currentBalance: -500, isClosed: false, canDelete: true, provisionalCount: 0 },
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
      ]);
      mockGetPortfolioSummary.mockRejectedValue(new Error('API error'));
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$20000.00');
      });
      // Assets is both partial (the unknown brokerage) and provisional.
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('partial total');
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('includes estimated amounts');
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('includes estimated amounts');
      // The liability side holds no estimate (a count of 0), so no mark.
      expect(screen.getByTestId('summary-Total Liabilities')).not.toHaveTextContent('includes estimated amounts');
    });

    // valuationComplete covers a missing rate with every price present, which
    // unpricedHoldingsCount (zero here) cannot see.
    it('marks the totals partial when a brokerage is FX-incomplete with every price present', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
      ]);
      mockGetPortfolioSummary.mockResolvedValue({
        holdingsByAccount: [{
          accountId: 'acc-5', totalMarketValue: 50000, cashBalance: 0,
          unpricedHoldingsCount: 0, fxComplete: false, missingRatePairs: ['USD->CAD'],
          pricesComplete: true, valuationComplete: false,
        }],
      });
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('partial total');
      });
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('partial total');
      // The brokerage is left out of the subtotal rather than added as if complete.
      expect(screen.getByTestId('summary-Total Assets')).not.toHaveTextContent('$50000.00');
    });

    it('hands the list the accounts whose valuation is incomplete', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
      ]);
      mockGetPortfolioSummary.mockResolvedValue({
        holdingsByAccount: [{
          accountId: 'acc-5', totalMarketValue: 50000, cashBalance: 0,
          unpricedHoldingsCount: 0, valuationComplete: false,
        }],
      });
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('account-list')).toHaveAttribute('data-incomplete', 'acc-5');
      });
    });

    it('reads an absent valuationComplete as no information', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
      ]);
      mockGetPortfolioSummary.mockResolvedValue({
        holdingsByAccount: [{ accountId: 'acc-5', totalMarketValue: 50000, cashBalance: 0, unpricedHoldingsCount: 0 }],
      });
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$50000.00');
      });
      expect(screen.getByTestId('summary-Total Assets')).not.toHaveTextContent('partial total');
    });

    it('leaves the totals complete when the portfolio request succeeds', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
      ]);
      mockGetPortfolioSummary.mockResolvedValue({
        holdingsByAccount: [{ accountId: 'acc-5', totalMarketValue: 50000, cashBalance: 0 }],
      });
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$50000.00');
      });
      expect(screen.getByTestId('summary-Total Assets')).not.toHaveTextContent('partial total');
    });

    // A brokerage account absent from a *successful* summary holds no positions.
    // That is a real zero and must not be flagged.
    it('treats an empty brokerage in a successful summary as zero', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-5', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 0, isClosed: false, canDelete: false },
      ]);
      mockGetPortfolioSummary.mockResolvedValue({ holdingsByAccount: [] });
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$0.00');
      });
      expect(screen.getByTestId('summary-Total Assets')).not.toHaveTextContent('partial total');
    });

    it('excludes an account with no exchange rate and marks the total partial', async () => {
      mockRates = { USD: 1 };
      mockGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 20000, isClosed: false, canDelete: true },
        { id: 'acc-eur', name: 'Euro', accountType: 'SAVINGS', accountSubType: null, currencyCode: 'EUR', currentBalance: 100, isClosed: false, canDelete: true },
      ]);
      render(<AccountsPage />);

      await waitFor(() => {
        // Not 20,100: the euro balance is unknown in USD, not equal to it.
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$20000.00');
      });
      expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('partial total');
    });

    it('converts an account whose rate is known', async () => {
      mockRates = { USD: 1, EUR: 1.1 };
      mockGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 20000, isClosed: false, canDelete: true },
        { id: 'acc-eur', name: 'Euro', accountType: 'SAVINGS', accountSubType: null, currencyCode: 'EUR', currentBalance: 100, isClosed: false, canDelete: true },
      ]);
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$20110.00');
      });
      expect(screen.getByTestId('summary-Total Assets')).not.toHaveTextContent('partial total');
    });

    // Each side was read at four places and then shown at two: assets of
    // 0.12495 read 0.1250 and printed $0.13, and the net of the two readings
    // printed $0.13 too, where the assets are $0.12 and the net, 0.12491, is
    // $0.12 (issue #2413).
    it('nets the two sides before rounding, once at the places shown', async () => {
      mockRates = { USD: 1, EUR: 0.5, GBP: 0.4 };
      mockGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 0.1249, isClosed: false, canDelete: true },
        { id: 'acc-eur', name: 'Euro', accountType: 'SAVINGS', accountSubType: null, currencyCode: 'EUR', currentBalance: 0.0001, isClosed: false, canDelete: true },
        { id: 'acc-gbp', name: 'Sterling card', accountType: 'CREDIT_CARD', accountSubType: null, currencyCode: 'GBP', currentBalance: -0.0001, isClosed: false, canDelete: true },
      ]);
      render(<AccountsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$0.12');
      });
      expect(screen.getByTestId('summary-Total Liabilities')).toHaveTextContent('$0.00');
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('$0.12');
    });

    // Net worth is assets minus liabilities, so a hole in the liability side
    // makes the difference partial too.
    it('propagates incompleteness from liabilities into net worth', async () => {
      mockRates = { USD: 1 };
      mockGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 20000, isClosed: false, canDelete: true },
        { id: 'acc-cc', name: 'Euro card', accountType: 'CREDIT_CARD', accountSubType: null, currencyCode: 'EUR', currentBalance: -500, isClosed: false, canDelete: true },
      ]);
      render(<AccountsPage />);

      // Wait for the loaded state, not merely for the card to exist: before the
      // accounts arrive every total is a complete zero.
      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$20000.00');
      });
      expect(screen.getByTestId('summary-Total Assets')).not.toHaveTextContent('partial total');
      expect(screen.getByTestId('summary-Total Liabilities')).toHaveTextContent('partial total');
      expect(screen.getByTestId('summary-Net Worth')).toHaveTextContent('partial total');
    });
  });

  it('renders account form modal when showForm is true', async () => {
    formModalState.showForm = true;
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('account-form')).toBeInTheDocument();
    });
  });

  it('shows New Account heading in modal when creating', async () => {
    formModalState.showForm = true;
    formModalState.isEditing = false;
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByText('New Account')).toBeInTheDocument();
    });
  });

  it('shows Edit Account heading in modal when editing', async () => {
    formModalState.showForm = true;
    formModalState.editingItem = mockAccounts[0];
    formModalState.isEditing = true;
    render(<AccountsPage />);
    await waitFor(() => {
      expect(screen.getByText('Edit Account')).toBeInTheDocument();
    });
  });

  describe('handleFormSubmit - create account', () => {
    beforeEach(() => {
      formModalState.showForm = true;
      formModalState.editingItem = null;
      formModalState.isEditing = false;
    });

    it('calls accountsApi.create when creating a new account', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc', name: 'Test' });
      mockGetAll.mockResolvedValue([]);
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ name: 'Test Account', accountType: 'CHECKING' });
      });
      expect(mockCreate).toHaveBeenCalled();
    });

    it('calls accountsApi.create with cleaned data (strips undefined fields)', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({
          name: 'Test',
          accountType: 'CHECKING',
          openingBalance: '',
          creditLimit: undefined,
          interestRate: NaN,
        });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg).not.toHaveProperty('interestRate');
    });

    it('passes opening balance as-is for CREDIT_CARD when creating', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CREDIT_CARD', openingBalance: -1000 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(-1000);
    });

    it('passes opening balance as-is for LINE_OF_CREDIT when creating', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'LINE_OF_CREDIT', openingBalance: -500 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(-500);
    });

    it('preserves positive opening balance for CREDIT_CARD when creating (no auto-negation)', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CREDIT_CARD', openingBalance: 250 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(250);
    });

    it('preserves positive opening balance for LINE_OF_CREDIT when creating', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'LINE_OF_CREDIT', openingBalance: 750 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(750);
    });

    it('preserves negative opening balance for CHEQUING (overdrawn account)', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CHEQUING', openingBalance: -150 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(-150);
    });

    it('does NOT negate opening balance for LOAN/MORTGAGE (backend handles it)', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'LOAN', openingBalance: 10000 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(10000);
    });

    it('passes zero opening balance as-is for CREDIT_CARD', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CREDIT_CARD', openingBalance: 0 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(0);
    });

    it('preserves openingBalance when it is explicitly 0', async () => {
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CHECKING', openingBalance: 0 });
      });
      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.openingBalance).toBe(0);
    });

    it('shows success toast after creating account', async () => {
      const toast = await import('react-hot-toast');
      mockCreate.mockResolvedValue({ id: 'new-acc' });
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CHECKING' });
      });
      expect(toast.default.success).toHaveBeenCalledWith('Account created successfully');
    });

    it('shows error toast and rethrows on create failure', async () => {
      const { showErrorToast } = await import('@/lib/errors');
      mockCreate.mockRejectedValue(new Error('Create failed'));
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await expect(
        act(async () => { await capturedOnSubmit!({ accountType: 'CHECKING' }); })
      ).rejects.toThrow();
      expect(showErrorToast).toHaveBeenCalled();
    });
  });

  describe('handleFormSubmit - update account', () => {
    beforeEach(() => {
      formModalState.showForm = true;
      formModalState.editingItem = mockAccounts[0];
      formModalState.isEditing = true;
    });

    it('calls accountsApi.update when editing an existing account', async () => {
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ name: 'Updated Name', accountType: 'CHECKING' });
      });
      expect(mockUpdate).toHaveBeenCalledWith(mockAccounts[0].id, expect.any(Object));
    });

    it('shows success toast after updating account', async () => {
      const toast = await import('react-hot-toast');
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ name: 'Updated', accountType: 'CHECKING' });
      });
      expect(toast.default.success).toHaveBeenCalledWith('Account updated successfully');
    });

    it('passes opening balance as-is for CREDIT_CARD on update', async () => {
      formModalState.editingItem = { ...mockAccounts[2], id: 'cc-1' };
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CREDIT_CARD', openingBalance: -2000 });
      });
      const callArg = mockUpdate.mock.calls[0][1];
      expect(callArg.openingBalance).toBe(-2000);
    });

    it('negates positive opening balance for LOAN on update', async () => {
      formModalState.editingItem = { id: 'loan-1', accountType: 'LOAN' };
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'LOAN', openingBalance: 50000 });
      });
      const callArg = mockUpdate.mock.calls[0][1];
      expect(callArg.openingBalance).toBe(-50000);
    });

    it('negates positive opening balance for MORTGAGE on update', async () => {
      formModalState.editingItem = { id: 'mort-1', accountType: 'MORTGAGE' };
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'MORTGAGE', openingBalance: 250000 });
      });
      const callArg = mockUpdate.mock.calls[0][1];
      expect(callArg.openingBalance).toBe(-250000);
    });

    it('passes opening balance as-is for LINE_OF_CREDIT on update', async () => {
      formModalState.editingItem = { id: 'loc-1', accountType: 'LINE_OF_CREDIT' };
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'LINE_OF_CREDIT', openingBalance: -3000 });
      });
      const callArg = mockUpdate.mock.calls[0][1];
      expect(callArg.openingBalance).toBe(-3000);
    });

    it('preserves positive opening balance for CREDIT_CARD on update', async () => {
      formModalState.editingItem = { id: 'cc-2', accountType: 'CREDIT_CARD' };
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CREDIT_CARD', openingBalance: 100 });
      });
      const callArg = mockUpdate.mock.calls[0][1];
      expect(callArg.openingBalance).toBe(100);
    });

    it('preserves creditLimit value when provided', async () => {
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CREDIT_CARD', creditLimit: 5000 });
      });
      const callArg = mockUpdate.mock.calls[0][1];
      expect(callArg.creditLimit).toBe(5000);
    });

    it('preserves creditLimit when it is 0', async () => {
      mockUpdate.mockResolvedValue({});
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await act(async () => {
        await capturedOnSubmit!({ accountType: 'CREDIT_CARD', creditLimit: 0 });
      });
      const callArg = mockUpdate.mock.calls[0][1];
      expect(callArg.creditLimit).toBe(0);
    });

    it('shows error toast and rethrows on update failure', async () => {
      const { showErrorToast } = await import('@/lib/errors');
      mockUpdate.mockRejectedValue(new Error('Update failed'));
      render(<AccountsPage />);
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      await expect(
        act(async () => { await capturedOnSubmit!({ accountType: 'CHECKING' }); })
      ).rejects.toThrow();
      expect(showErrorToast).toHaveBeenCalled();
    });
  });

  describe('calculateSummary - edge cases', () => {
    it('uses futureTransactionsSum when present', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-x', name: 'Checking', accountType: 'CHECKING', accountSubType: null, currencyCode: 'USD', currentBalance: 1000, futureTransactionsSum: 500, isClosed: false },
      ]);
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$1500.00');
      });
    });

    it('handles MORTGAGE as a liability type', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-m', name: 'Mortgage', accountType: 'MORTGAGE', accountSubType: null, currencyCode: 'USD', currentBalance: -200000, isClosed: false },
      ]);
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Liabilities')).toHaveTextContent('$200000.00');
      });
    });

    it('handles LOAN as a liability type', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-l', name: 'Car Loan', accountType: 'LOAN', accountSubType: null, currencyCode: 'USD', currentBalance: -15000, isClosed: false },
      ]);
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Liabilities')).toHaveTextContent('$15000.00');
      });
    });

    it('handles brokerage with no portfolio summary (falls back to 0)', async () => {
      mockGetAll.mockResolvedValue([
        { id: 'acc-b', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD', currentBalance: 9999, isClosed: false },
      ]);
      mockGetPortfolioSummary.mockResolvedValue(null);
      render(<AccountsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('summary-Total Assets')).toHaveTextContent('$0.00');
      });
    });
  });
});
