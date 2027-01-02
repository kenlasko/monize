import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@/test/render';
import ImportPage from './page';

// Mock next/image
vi.mock('next/image', () => ({
  default: ({ priority, fill, ...props }: any) => <img alt="" {...props} />,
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

// Mock auth store
vi.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector?: any) => {
      const state = {
        user: { id: 'test-user-id', email: 'test@example.com', firstName: 'Test', lastName: 'User', role: 'user', hasPassword: true },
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

// Mock API libs
const mockGetAllAccounts = vi.fn().mockResolvedValue([]);
const mockGetAllCategories = vi.fn().mockResolvedValue([]);
const mockGetSecurities = vi.fn().mockResolvedValue([]);
const mockGetCurrencies = vi.fn().mockResolvedValue([]);
const mockParseQif = vi.fn();
const mockImportQif = vi.fn();
// No file has a possible duplicate unless a test says so.
const mockFindDuplicates = vi.fn(async (..._args: unknown[]) => ({
  accountId: 'a',
  currencyCode: 'CAD',
  rows: [] as unknown[],
  scheduledMatches: [],
  scheduledBlocked: [],
}));

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: any[]) => mockGetAllAccounts(...args),
    create: vi.fn(),
    createInvestmentPair: vi.fn(),
  },
}));

vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: (...args: any[]) => mockGetAllCategories(...args),
  },
}));

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getSecurities: (...args: any[]) => mockGetSecurities(...args),
    lookupSecurity: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getCurrencies: (...args: any[]) => mockGetCurrencies(...args),
  },
}));

const mockParseQifMulti = vi.fn();
const mockStartQifMulti = vi.fn();
vi.mock('@/lib/import', () => ({
  QIF_ALREADY_IMPORTED: 'qifAlreadyImported',
  DATE_FORMAT_OPTIONS: [{ value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' }],
  importApi: {
    parseQifMultiAccount: (...args: any[]) => mockParseQifMulti(...args),
    startQifMultiAccountImport: (...args: any[]) => mockStartQifMulti(...args),
    getQifImportJob: vi.fn().mockRejectedValue(new Error('no answer')),
    parseQif: (...args: any[]) => mockParseQif(...args),
    importQif: (...args: any[]) => mockImportQif(...args),
    parseOfx: (...args: any[]) => mockParseQif(...args),
    importOfx: (...args: any[]) => mockImportQif(...args),
    parseCsvHeaders: vi.fn().mockResolvedValue({ headers: [], sampleRows: [], rowCount: 0, columnDateFormats: [] }),
    parseCsv: (...args: any[]) => mockParseQif(...args),
    importCsv: (...args: any[]) => mockImportQif(...args),
    findQifDuplicates: (...args: any[]) => mockFindDuplicates(...args),
    findOfxDuplicates: (...args: any[]) => mockFindDuplicates(...args),
    findCsvDuplicates: (...args: any[]) => mockFindDuplicates(...args),
    getColumnMappings: vi.fn().mockResolvedValue([]),
    createColumnMapping: vi.fn().mockResolvedValue({}),
    updateColumnMapping: vi.fn().mockResolvedValue({}),
    deleteColumnMapping: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/lib/categoryUtils', () => ({
  // The holder-aware builders, as the real ones shape them: "Parent: Child"
  // labels, Transfer categories only where a transfer holds the category.
  buildCategoryPickerOptions: (cats: any[], holder: string, toOption: (c: any, label: string) => unknown) =>
    (cats || [])
      .filter((c: any) => holder === 'transfer' || c.categoryType !== 'transfer')
      .map((c: any) => {
        const p = (cats || []).find((x: any) => x.id === c.parentId);
        return toOption(c, p ? `${p.name}: ${c.name}` : c.name);
      }),
  getCategorySelectOptionsFor: (cats: any[], holder: string) =>
    (cats || [])
      .filter((c: any) => holder === 'transfer' || c.categoryType !== 'transfer')
      .map((c: any) => ({ value: c.id, label: c.name })),
  buildCategoryTree: vi.fn().mockReturnValue([]),
}));

vi.mock('@/lib/errors', () => ({
  getErrorMessage: (error: any, fallback: string) => error?.serverMessage ?? fallback,
  getErrorCode: (error: any) => error?.errorCode,
}));

const mockKmyParse = vi.fn();
const mockKmyStart = vi.fn();
vi.mock('@/lib/import-kmy', () => ({
  kmyImportApi: {
    parse: (...args: any[]) => mockKmyParse(...args),
    start: (...args: any[]) => mockKmyStart(...args),
    getJob: vi.fn(),
    discardStagedFile: vi.fn(),
  },
}));

// Mock child components with data-testid markers
vi.mock('@/components/import/UploadStep', () => ({
  UploadStep: ({ isLoading, isPreparing, loadFailed, onRetryLoad, onFileSelect, onFilesDrop }: any) => (
    <div data-testid="upload-step" data-preparing={String(isPreparing)}>
      {loadFailed && <button type="button" onClick={onRetryLoad}>Retry load</button>}
      <span>{isLoading ? 'Processing...' : 'Upload QIF Files'}</span>
      <input
        data-testid="file-input"
        type="file"
        onChange={onFileSelect}
      />
      <button
        type="button"
        data-testid="drop-files"
        onClick={() => {
          const file = new File(['!Type:Bank\n^'], 'dropped.qif');
          file.text = () => Promise.resolve('!Type:Bank\n^');
          onFilesDrop([file]);
        }}
      />
    </div>
  ),
}));

vi.mock('@/components/import/CsvColumnMappingStep', () => ({
  CsvColumnMappingStep: ({ setStep, onNext }: any) => (
    <div data-testid="csv-column-mapping-step">
      <span>CSV Column Mapping</span>
      <button data-testid="csv-mapping-next" onClick={onNext}>Next</button>
      <button data-testid="csv-mapping-back" onClick={() => setStep('upload')}>Back</button>
    </div>
  ),
}));

vi.mock('@/components/import/SelectAccountStep', () => ({
  SelectAccountStep: ({ setStep }: any) => (
    <div data-testid="select-account-step">
      <span>Select Account</span>
      <button
        data-testid="next-to-map-categories"
        onClick={() => setStep('mapCategories')}
      >
        Next to Map Categories
      </button>
      <button
        data-testid="next-to-map-securities"
        onClick={() => setStep('mapSecurities')}
      >
        Next to Map Securities
      </button>
      <button
        data-testid="next-to-map-accounts"
        onClick={() => setStep('mapAccounts')}
      >
        Next to Map Accounts
      </button>
      <button
        data-testid="next-to-review"
        onClick={() => setStep('review')}
      >
        Next to Review
      </button>
      <button
        data-testid="back-to-upload"
        onClick={() => setStep('upload')}
      >
        Back to Upload
      </button>
    </div>
  ),
}));

vi.mock('@/components/import/MapCategoriesStep', () => ({
  MapCategoriesStep: ({ setStep }: any) => (
    <div data-testid="map-categories-step">
      <span>Map Categories</span>
      <button
        data-testid="back-to-select-account"
        onClick={() => setStep('selectAccount')}
      >
        Back
      </button>
      <button
        data-testid="next-from-categories"
        onClick={() => setStep('mapSecurities')}
      >
        Next
      </button>
    </div>
  ),
}));

vi.mock('@/components/import/MapSecuritiesStep', () => ({
  MapSecuritiesStep: ({ setStep }: any) => (
    <div data-testid="map-securities-step">
      <span>Map Securities</span>
      <button
        data-testid="back-from-securities"
        onClick={() => setStep('mapCategories')}
      >
        Back
      </button>
      <button
        data-testid="next-from-securities"
        onClick={() => setStep('mapAccounts')}
      >
        Next
      </button>
    </div>
  ),
}));

vi.mock('@/components/import/MapAccountsStep', () => ({
  MapAccountsStep: ({ setStep }: any) => (
    <div data-testid="map-accounts-step">
      <span>Map Accounts</span>
      <button
        data-testid="back-from-accounts"
        onClick={() => setStep('mapSecurities')}
      >
        Back
      </button>
      <button
        data-testid="next-from-accounts"
        onClick={() => setStep('review')}
      >
        Next
      </button>
    </div>
  ),
}));

vi.mock('@/components/import/ReviewStep', () => ({
  ReviewStep: ({ setStep, handleImport, isLoading }: any) => (
    <div data-testid="review-step">
      <span>Review Import</span>
      <button
        data-testid="back-from-review"
        onClick={() => setStep('mapAccounts')}
      >
        Back
      </button>
      <button
        data-testid="import-button"
        onClick={handleImport}
        disabled={isLoading}
      >
        {isLoading ? 'Importing...' : 'Import'}
      </button>
    </div>
  ),
}));

vi.mock('@/components/import/CompleteStep', () => ({
  CompleteStep: ({ onImportMore }: any) => (
    <div data-testid="complete-step">
      <span>Import Complete</span>
      <button data-testid="import-more" onClick={onImportMore}>
        Import More
      </button>
    </div>
  ),
}));

vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="page-layout">{children}</div>,
}));

vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </div>
  ),
}));

const mockParsedData = {
  accountType: 'CHEQUING',
  transactionCount: 5,
  categories: ['Groceries', 'Utilities'],
  transferAccounts: ['Savings'],
  securities: [],
  dateRange: { start: '2025-01-01', end: '2025-01-31' },
  detectedDateFormat: 'MM/DD/YYYY' as const,
  sampleDates: ['01/15/2025'],
};

const mockAccounts = [
  {
    id: 'acc-1',
    name: 'Chequing',
    accountType: 'CHEQUING',
    currencyCode: 'USD',
    openingBalance: 0,
    currentBalance: 1000,
    accountSubType: null,
    linkedAccountId: null,
    canDelete: true,
  },
  {
    id: 'acc-2',
    name: 'Savings',
    accountType: 'SAVINGS',
    currencyCode: 'USD',
    openingBalance: 0,
    currentBalance: 5000,
    accountSubType: null,
    linkedAccountId: null,
    canDelete: true,
  },
];

const mockCategories = [
  { id: 'cat-1', name: 'Groceries', parentId: null, type: 'EXPENSE' },
  { id: 'cat-2', name: 'Utilities', parentId: null, type: 'EXPENSE' },
];

const mockCurrencies = [
  { code: 'USD', name: 'US Dollar', symbol: '$', decimalPlaces: 2, isActive: true, createdAt: '2025-01-01' },
  { code: 'CAD', name: 'Canadian Dollar', symbol: '$', decimalPlaces: 2, isActive: true, createdAt: '2025-01-01' },
];

/**
 * Creates a File object with a polyfilled .text() method.
 * jsdom's File implementation does not support .text(), but the source code
 * calls file.text() to read file contents. This helper ensures the File
 * works correctly in tests.
 */
function createTestFile(content: string, name: string, type = 'application/qif'): File {
  const file = new File([content], name, { type });
  file.text = () => Promise.resolve(content);
  return file;
}

/**
 * Helper to simulate a file upload via the mock UploadStep input.
 * Sets up the file on the input and fires the change event.
 * Waits for data loading to complete before triggering the upload.
 */
async function uploadFile(fileContent: string, fileName: string) {
  // Wait for initial data load to finish so handleFileSelect has current accounts
  await waitFor(() => {
    expect(mockGetAllAccounts).toHaveBeenCalled();
  });

  const fileInput = screen.getByTestId('file-input');
  const file = createTestFile(fileContent, fileName);
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
  fireEvent.change(fileInput);
}

describe('ImportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetSecurities.mockResolvedValue([]);
    mockGetCurrencies.mockResolvedValue([]);
  });

  describe('initial render', () => {
    it('renders the page header with "Import Transactions" title', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(screen.getByText('Import Transactions')).toBeInTheDocument();
      });
    });

    it('renders the subtitle', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(screen.getByText(/Import transactions from QIF\/QMTF, OFX\/QFX, or CSV files/)).toBeInTheDocument();
      });
    });

    // The wizard grew a whole Microsoft Money path -- its own review step,
    // progress screen and verification report -- while this subtitle went on
    // listing three formats. Somebody arriving with a .mny had no reason from
    // this page to think it would be read.
    it('says a Microsoft Money file can be imported too', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(
          screen.getByText(/Microsoft Money \(\.mny\)/),
        ).toBeInTheDocument();
      });
    });

    it('renders within page layout', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(screen.getByTestId('page-layout')).toBeInTheDocument();
      });
    });

    it('shows the upload step initially', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });
    });

    it('does not show other steps initially', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('select-account-step')).not.toBeInTheDocument();
      expect(screen.queryByTestId('map-categories-step')).not.toBeInTheDocument();
      expect(screen.queryByTestId('map-securities-step')).not.toBeInTheDocument();
      expect(screen.queryByTestId('map-accounts-step')).not.toBeInTheDocument();
      expect(screen.queryByTestId('review-step')).not.toBeInTheDocument();
      expect(screen.queryByTestId('complete-step')).not.toBeInTheDocument();
    });
  });

  describe('step indicator', () => {
    it('renders the step progress indicator', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        // The step indicator renders circles with step numbers
        // On the upload step, step 1 should be shown as active
        const stepIndicators = screen.getByTestId('page-layout').querySelectorAll('.rounded-full');
        expect(stepIndicators.length).toBeGreaterThan(0);
      });
    });
  });

  describe('data loading', () => {
    it('loads accounts on mount', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(mockGetAllAccounts).toHaveBeenCalled();
      });
    });

    it('loads categories on mount', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(mockGetAllCategories).toHaveBeenCalled();
      });
    });

    it('loads securities on mount', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(mockGetSecurities).toHaveBeenCalledWith(true);
      });
    });

    it('loads currencies on mount', async () => {
      render(<ImportPage />);
      await waitFor(() => {
        expect(mockGetCurrencies).toHaveBeenCalled();
      });
    });

    it('loads all data in parallel via Promise.all', async () => {
      // All four API calls should be made on mount
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await waitFor(() => {
        expect(mockGetAllAccounts).toHaveBeenCalledTimes(1);
        expect(mockGetAllCategories).toHaveBeenCalledTimes(1);
        expect(mockGetSecurities).toHaveBeenCalledTimes(1);
        expect(mockGetCurrencies).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('error states', () => {
    it('shows error toast when data loading fails', async () => {
      const toast = (await import('react-hot-toast')).default;
      mockGetAllAccounts.mockRejectedValue(new Error('Network error'));

      render(<ImportPage />);

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to load data');
      });
    });

    it('shows error toast when file parsing fails', async () => {
      const toast = (await import('react-hot-toast')).default;
      mockParseQif.mockRejectedValue(new Error('Invalid file'));

      render(<ImportPage />);

      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });

      // Simulate file selection that triggers parse failure
      await uploadFile('invalid content', 'test.qif');

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to parse file(s)');
      });
    });
  });

  describe('step progression', () => {
    it('transitions from upload to selectAccount after file upload', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });

      // Simulate file selection
      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('upload-step')).not.toBeInTheDocument();
    });

    it('transitions from upload to selectAccount after files are dropped', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await waitFor(() => {
        expect(mockGetAllAccounts).toHaveBeenCalled();
      });

      fireEvent.click(screen.getByTestId('drop-files'));

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });
      expect(mockParseQif).toHaveBeenCalledWith('!Type:Bank\n^');
    });

    it('navigates from selectAccount to mapCategories', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      // First go to selectAccount via file upload
      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      // Navigate to mapCategories
      fireEvent.click(screen.getByTestId('next-to-map-categories'));

      await waitFor(() => {
        expect(screen.getByTestId('map-categories-step')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('select-account-step')).not.toBeInTheDocument();
    });

    it('navigates from selectAccount directly to review', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-to-review'));

      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });
    });

    it('navigates from mapCategories to mapSecurities', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      // Upload a file to progress
      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-to-map-categories'));

      await waitFor(() => {
        expect(screen.getByTestId('map-categories-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-from-categories'));

      await waitFor(() => {
        expect(screen.getByTestId('map-securities-step')).toBeInTheDocument();
      });
    });

    it('navigates from mapSecurities to mapAccounts', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-to-map-securities'));

      await waitFor(() => {
        expect(screen.getByTestId('map-securities-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-from-securities'));

      await waitFor(() => {
        expect(screen.getByTestId('map-accounts-step')).toBeInTheDocument();
      });
    });

    it('navigates from mapAccounts to review', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-to-map-accounts'));

      await waitFor(() => {
        expect(screen.getByTestId('map-accounts-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-from-accounts'));

      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });
    });
  });

  describe('back navigation', () => {
    it('navigates back from selectAccount to upload', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('back-to-upload'));

      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });
    });

    it('navigates back from mapCategories to selectAccount', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-to-map-categories'));

      await waitFor(() => {
        expect(screen.getByTestId('map-categories-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('back-to-select-account'));

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });
    });

    it('navigates back from review to mapAccounts', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-to-map-accounts'));

      await waitFor(() => {
        expect(screen.getByTestId('map-accounts-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-from-accounts'));

      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('back-from-review'));

      await waitFor(() => {
        expect(screen.getByTestId('map-accounts-step')).toBeInTheDocument();
      });
    });
  });

  describe('import execution', () => {
    it('transitions to complete step after successful import', async () => {
      mockParseQif.mockResolvedValue({
        ...mockParsedData,
        categories: [],
        transferAccounts: [],
        securities: [],
      });
      mockImportQif.mockResolvedValue({
        imported: 5,
        skipped: 0,
        errors: 0,
        errorMessages: [],
        categoriesCreated: 0,
        accountsCreated: 0,
        payeesCreated: 0,
        securitiesCreated: 0,
      });
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue([]);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      // Upload file
      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      // Go to review
      fireEvent.click(screen.getByTestId('next-to-review'));

      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });

      // Execute import
      fireEvent.click(screen.getByTestId('import-button'));

      await waitFor(() => {
        expect(screen.getByTestId('complete-step')).toBeInTheDocument();
      });
    });

    it('shows error toast when import fails', async () => {
      const toast = (await import('react-hot-toast')).default;
      mockParseQif.mockResolvedValue({
        ...mockParsedData,
        categories: [],
        transferAccounts: [],
        securities: [],
      });
      mockImportQif.mockRejectedValue(new Error('Import failed'));
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue([]);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      // Upload file
      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      // Go to review
      fireEvent.click(screen.getByTestId('next-to-review'));

      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });

      // Execute import
      fireEvent.click(screen.getByTestId('import-button'));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Import failed');
      });
    });
  });

  describe('import more (reset)', () => {
    it('resets to upload step when import more is clicked', async () => {
      mockParseQif.mockResolvedValue({
        ...mockParsedData,
        categories: [],
        transferAccounts: [],
        securities: [],
      });
      mockImportQif.mockResolvedValue({
        imported: 5,
        skipped: 0,
        errors: 0,
        errorMessages: [],
        categoriesCreated: 0,
        accountsCreated: 0,
        payeesCreated: 0,
        securitiesCreated: 0,
      });
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue([]);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      // Upload file
      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-to-review'));

      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('import-button'));

      await waitFor(() => {
        expect(screen.getByTestId('complete-step')).toBeInTheDocument();
      });

      // Click import more to reset
      fireEvent.click(screen.getByTestId('import-more'));

      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });
    });
  });

  describe('loading states', () => {
    it('holds the upload step until the accounts are loaded, and loads them again on request', async () => {
      let fail: (error: Error) => void = () => undefined;
      mockGetAllAccounts.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
      render(<ImportPage />);
      const step = await screen.findByTestId('upload-step');
      expect(step).toHaveAttribute('data-preparing', 'true');

      fail(new Error('offline'));
      const retry = await screen.findByRole('button', { name: 'Retry load' });
      expect(step).toHaveAttribute('data-preparing', 'true');

      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      fireEvent.click(retry);
      await waitFor(() => expect(step).toHaveAttribute('data-preparing', 'false'));
    });

    it('passes isLoading to upload step during file processing', async () => {
      // Create a deferred promise to control when parseQif resolves
      let resolveParseQif: (value: any) => void;
      mockParseQif.mockReturnValue(new Promise((resolve) => {
        resolveParseQif = resolve;
      }));
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });

      // The upload step should initially show 'Upload QIF Files' (not loading)
      expect(screen.getByText('Upload QIF Files')).toBeInTheDocument();

      // Simulate file selection which triggers loading
      // Wait for data to be loaded first
      await waitFor(() => {
        expect(mockGetAllAccounts).toHaveBeenCalled();
      });

      const fileInput = screen.getByTestId('file-input');
      const file = createTestFile('!Type:Bank\n^', 'test.qif');
      Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
      fireEvent.change(fileInput);

      // During parse, isLoading should be true and the component should show Processing
      await waitFor(() => {
        expect(screen.getByText('Processing...')).toBeInTheDocument();
      });

      // Resolve to complete the flow
      resolveParseQif!(mockParsedData);

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });
    });
  });

  describe('conditional step visibility', () => {
    it('skips map categories step indicator when no categories in parsed data', async () => {
      const parsedWithNoCategories = {
        ...mockParsedData,
        categories: [],
        transferAccounts: [],
        securities: [],
      };
      mockParseQif.mockResolvedValue(parsedWithNoCategories);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue([]);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      // Upload file - no categories means category mapping step is unnecessary
      await uploadFile('!Type:Bank\n^', 'test.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      // Navigate directly to review (skipping categories/securities/accounts)
      fireEvent.click(screen.getByTestId('next-to-review'));

      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });
    });

    it('handles parsed data with securities', async () => {
      const parsedWithSecurities = {
        ...mockParsedData,
        accountType: 'INVESTMENT',
        categories: [],
        transferAccounts: [],
        securities: ['AAPL', 'GOOGL'],
      };
      mockParseQif.mockResolvedValue(parsedWithSecurities);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue([]);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      await uploadFile('!Type:Invst\n^', 'investments.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      // Navigate to map securities step
      fireEvent.click(screen.getByTestId('next-to-map-securities'));

      await waitFor(() => {
        expect(screen.getByTestId('map-securities-step')).toBeInTheDocument();
      });
    });
  });

  describe('file upload with empty file list', () => {
    it('does not change step when no files are selected', async () => {
      render(<ImportPage />);

      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });

      // Simulate file input change with no files
      const fileInput = screen.getByTestId('file-input');
      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fireEvent.change(fileInput);

      // Should remain on upload step
      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });
      expect(mockParseQif).not.toHaveBeenCalled();
    });
  });

  describe('multi-step navigation round trip', () => {
    it('supports full forward and backward navigation through wizard', async () => {
      mockParseQif.mockResolvedValue(mockParsedData);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetSecurities.mockResolvedValue([]);
      mockGetCurrencies.mockResolvedValue(mockCurrencies);

      render(<ImportPage />);

      // Step 1: Upload
      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });

      // Upload file -> Step 2: Select Account
      await uploadFile('!Type:Bank\n^', 'chequing.qif');

      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      // Step 2 -> Step 3: Map Categories
      fireEvent.click(screen.getByTestId('next-to-map-categories'));
      await waitFor(() => {
        expect(screen.getByTestId('map-categories-step')).toBeInTheDocument();
      });

      // Step 3 -> Step 4: Map Securities
      fireEvent.click(screen.getByTestId('next-from-categories'));
      await waitFor(() => {
        expect(screen.getByTestId('map-securities-step')).toBeInTheDocument();
      });

      // Step 4 -> Step 5: Map Accounts
      fireEvent.click(screen.getByTestId('next-from-securities'));
      await waitFor(() => {
        expect(screen.getByTestId('map-accounts-step')).toBeInTheDocument();
      });

      // Step 5 -> Step 6: Review
      fireEvent.click(screen.getByTestId('next-from-accounts'));
      await waitFor(() => {
        expect(screen.getByTestId('review-step')).toBeInTheDocument();
      });

      // Now navigate back: Review -> Map Accounts
      fireEvent.click(screen.getByTestId('back-from-review'));
      await waitFor(() => {
        expect(screen.getByTestId('map-accounts-step')).toBeInTheDocument();
      });

      // Map Accounts -> Map Securities
      fireEvent.click(screen.getByTestId('back-from-accounts'));
      await waitFor(() => {
        expect(screen.getByTestId('map-securities-step')).toBeInTheDocument();
      });

      // Map Securities -> Map Categories
      fireEvent.click(screen.getByTestId('back-from-securities'));
      await waitFor(() => {
        expect(screen.getByTestId('map-categories-step')).toBeInTheDocument();
      });

      // Map Categories -> Select Account
      fireEvent.click(screen.getByTestId('back-to-select-account'));
      await waitFor(() => {
        expect(screen.getByTestId('select-account-step')).toBeInTheDocument();
      });

      // Select Account -> Upload
      fireEvent.click(screen.getByTestId('back-to-upload'));
      await waitFor(() => {
        expect(screen.getByTestId('upload-step')).toBeInTheDocument();
      });
    });
  });

  describe('KMyMoney files', () => {
    const kmyPreview = {
      stagedFileId: 'staged-kmy',
      filename: 'budget.kmy',
      sizeBytes: 10,
      era: 'unknown',
      passwordProtected: false,
      baseCurrency: 'USD',
      accounts: [],
      bills: [],
      counts: { tagsInFile: 0, billsDetected: 0, billsSkipped: 0 },
      fileCounts: { bills: 0 },
      missingTables: [],
      missingFields: [],
      warnings: [],
      options: {
        wipeExistingData: false,
        referencedOnlyPayees: true,
        referencedOnlyCategories: true,
        importClosedAccounts: true,
        importPrices: true,
        importExchangeRates: true,
        accounts: [],
        bills: [],
      },
      sourceFormat: 'kmy',
      kmyFile: { container: 'gzip', fixVersion: 12, appVersion: null, lastModified: null, asOf: '2026-06-01' },
    };

    it('opens the KMyMoney review step, with no password dialog', async () => {
      mockKmyParse.mockResolvedValue(kmyPreview);
      render(<ImportPage />);

      await act(async () => {
        await uploadFile('bytes', 'budget.kmy');
      });

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { name: 'Review your KMyMoney file' }),
        ).toBeInTheDocument();
      });
      expect(screen.getByText(/KMyMoney file, format version 12/)).toBeInTheDocument();
      expect(screen.queryByText(/password/i)).not.toBeInTheDocument();
    });

    it('shows the KMyMoney failure panel text when the file is refused', async () => {
      mockKmyParse.mockRejectedValue(
        Object.assign(new Error('refused'), { response: { data: { errorCode: 'kmyEncryptedFile', message: 'encrypted' } } }),
      );
      render(<ImportPage />);

      await act(async () => {
        await uploadFile('bytes', 'budget.kmy');
      });

      await waitFor(() => expect(mockKmyParse).toHaveBeenCalled());
      expect(screen.getByTestId('upload-step')).toBeInTheDocument();
    });

    describe('the progress and report steps follow the format of the file', () => {
      const job = (overrides: Record<string, unknown>) => ({
        id: 'job-k',
        status: 'running',
        progress: null,
        result: null,
        errorKey: null,
        retryable: false,
        startedAt: null,
        completedAt: null,
        ...overrides,
      });
      const importResult = {
        accountsCreated: 1, payeesCreated: 0, categoriesCreated: 0, tagsCreated: 0, tagLinksApplied: 0,
        transactionsCreated: 1, splitsCreated: 0, transfersLinked: 0, securitiesCreated: 0,
        investmentTransactionsCreated: 0, pricesImported: 0, exchangeRatesImported: 0, billsCreated: 0,
        skipped: { accounts: 0, payees: 0, categories: 0, tags: 0, transactions: 0, bills: 0 },
        existingDataRemoved: false, holdings: [], warnings: [{ code: 'payeeMatchKeyOverlap', count: 1, samples: [] }],
        verification: [{
          accountName: 'Checking', accountType: 'CHEQUING', accountId: 'a', expectedBalance: 5,
          importedBalance: 5, delta: 0, transactionCount: 1, matches: true, mappedBalance: 5,
        }],
      };

      async function reviewKmy() {
        mockKmyParse.mockResolvedValue({
          ...kmyPreview,
          accounts: [{
            key: 'a1', handle: 1, name: 'Checking', moneyName: 'Checking', accountType: 'CHEQUING',
            accountSubType: null, currencyCode: 'USD', transactionCount: 1, investmentCount: 0,
            openingBalance: 0, finalBalance: 5, closed: false, favourite: false,
          }],
        });
        render(<ImportPage />);
        await act(async () => {
          await uploadFile('bytes', 'budget.kmy');
        });
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Review your KMyMoney file' })).toBeInTheDocument());
      }

      it('says "Importing your KMyMoney file" while the job runs', async () => {
        mockKmyStart.mockResolvedValue(job({ status: 'running' }));
        await reviewKmy();

        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Start import' }));
        });

        await waitFor(() => expect(screen.getByText('Importing your KMyMoney file')).toBeInTheDocument());
        expect(screen.queryByText(/Importing your Money file/)).not.toBeInTheDocument();
      });

      it('reports against the KMyMoney file, with a sentence for a KMyMoney-only warning', async () => {
        mockKmyStart.mockResolvedValue(job({ status: 'completed', result: importResult }));
        await reviewKmy();

        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Start import' }));
        });

        await waitFor(() => expect(screen.getByText('From KMyMoney file')).toBeInTheDocument());
        expect(screen.queryByText('From Money file')).not.toBeInTheDocument();
        expect(screen.getByText(/payee alias can match the same payee name/)).toBeInTheDocument();
      });

      it('numbers the steps of the KMyMoney import and marks the current one', async () => {
        mockKmyStart.mockResolvedValue(job({ status: 'running' }));
        await reviewKmy();

        const steps = screen.getAllByRole('listitem');
        expect(steps).toHaveLength(3);
        expect(steps[1]).toHaveAttribute('aria-current', 'step');
        expect(steps[0]).toHaveAttribute('aria-label', 'Step 1 of 3');

        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Start import' }));
        });
        await waitFor(() => expect(screen.getAllByRole('listitem')[2]).toHaveAttribute('aria-current', 'step'));
      });
    });
  });

  describe('full-file QIF import', () => {
    const review = async () => {
      mockParseQifMulti.mockResolvedValue({
        isMultiAccount: true,
        categoryDefs: [],
        tagDefs: [],
        accounts: [
          { accountName: 'Cash', accountType: 'CASH', transactionCount: 2, dateRange: { start: '2025-01-01', end: '2025-01-31' } },
        ],
        totalTransactionCount: 2,
        securities: [],
        detectedDateFormat: 'MM/DD/YYYY',
        sampleDates: [],
      });
      render(<ImportPage />);
      await uploadFile('!Account\nNCash\n^\n!Account\nNBank\n^', 'all.qif');
      return screen.findByRole('button', { name: 'Import All' });
    };

    it('warns that the file was imported before, and imports it again only when told to', async () => {
      mockStartQifMulti.mockRejectedValueOnce({
        errorCode: 'qifAlreadyImported',
        serverMessage: 'This file was already imported on 2027-01-02.',
      });
      const importButton = await review();
      await act(async () => {
        fireEvent.click(importButton);
      });

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('This file was already imported on 2027-01-02.');
      expect(mockStartQifMulti).toHaveBeenCalledTimes(1);

      mockStartQifMulti.mockResolvedValue({
        id: '7f8e2a4c-1b3d-4e5f-9a6b-0c1d2e3f4a5b',
        status: 'running',
        progress: { phase: 'transactions', processed: 1, total: 2 },
        result: null,
        errorKey: null,
        errorMessage: null,
        dataCommitted: false,
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Import anyway' }));
      });

      expect(mockStartQifMulti).toHaveBeenLastCalledWith(expect.objectContaining({ importAgain: true }));
      expect(await screen.findByText('Importing your QIF file')).toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
    });
  });
});
