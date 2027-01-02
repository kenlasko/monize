import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@/test/render';

import toast from 'react-hot-toast';
import { useImportWizard } from './useImportWizard';
import { AxiosError } from 'axios';
import { BINARY_IMPORT_RESUME_KEY } from '@/lib/binary-import-resume';

// --- Mocks ---
const mockParseQif = vi.fn();
const mockImportQif = vi.fn();
const answerOf = (over: { rows?: unknown[]; scheduledMatches?: unknown[]; scheduledBlocked?: unknown[] } = {}) => ({
  accountId: 'acc-1',
  currencyCode: 'CAD',
  rows: [] as unknown[],
  scheduledMatches: [] as unknown[],
  scheduledBlocked: [] as unknown[],
  ...over,
});
const noDuplicates = async (..._args: unknown[]) => answerOf();
// No file has a possible duplicate unless a test says so.
const mockFindQifDuplicates = vi.fn(noDuplicates);
const mockFindOfxDuplicates = vi.fn(noDuplicates);
const mockFindCsvDuplicates = vi.fn(noDuplicates);
const mockParseOfx = vi.fn();
const mockImportOfx = vi.fn();
const mockForgetSourceAccount = vi.fn();
const mockParseQifMulti = vi.fn();
const mockImportQifMulti = vi.fn();
const mockGetQifJob = vi.fn();
/** A full-file import's job that had already completed when it was first read. */
const completedQifJob = (result: unknown) => ({
  id: '7f8e2a4c-1b3d-4e5f-9a6b-0c1d2e3f4a5b',
  status: 'completed',
  progress: null,
  result,
  errorKey: null,
  errorMessage: null,
  dataCommitted: true,
});
const mockParseCsvHeaders = vi.fn();
const mockParseCsv = vi.fn();
const mockImportCsv = vi.fn();
const mockGetColumnMappings = vi.fn();
const mockCreateColumnMapping = vi.fn();
const mockDeleteColumnMapping = vi.fn();
const mockAutoMatchCsvColumns = vi.fn();
const mockAutoMatchInvestmentColumns = vi.fn();
const mockLooksLikeInvestmentCsv = vi.fn();

vi.mock('@/lib/import', async (importOriginal) => ({
  remapCsvMappingByHeaders: (await importOriginal<typeof import('@/lib/import')>()).remapCsvMappingByHeaders,
  QIF_ALREADY_IMPORTED: 'qifAlreadyImported',
  importApi: {
    parseQif: (...args: any[]) => mockParseQif(...args),
    importQif: (...args: any[]) => mockImportQif(...args),
    parseOfx: (...args: any[]) => mockParseOfx(...args),
    importOfx: (...args: any[]) => mockImportOfx(...args),
    forgetSourceAccount: (...args: any[]) => mockForgetSourceAccount(...args),
    parseQifMultiAccount: (...args: any[]) => mockParseQifMulti(...args),
    startQifMultiAccountImport: (...args: any[]) => mockImportQifMulti(...args),
    getQifImportJob: (...args: any[]) => mockGetQifJob(...args),
    parseCsvHeaders: (...args: any[]) => mockParseCsvHeaders(...args),
    parseCsv: (...args: any[]) => mockParseCsv(...args),
    importCsv: (...args: any[]) => mockImportCsv(...args),
    findQifDuplicates: (...args: any[]) => mockFindQifDuplicates(...args),
    findOfxDuplicates: (...args: any[]) => mockFindOfxDuplicates(...args),
    findCsvDuplicates: (...args: any[]) => mockFindCsvDuplicates(...args),
    getColumnMappings: (...args: any[]) => mockGetColumnMappings(...args),
    createColumnMapping: (...args: any[]) => mockCreateColumnMapping(...args),
    deleteColumnMapping: (...args: any[]) => mockDeleteColumnMapping(...args),
  },
  autoMatchCsvColumns: (headers: string[]) => mockAutoMatchCsvColumns(headers),
  autoMatchInvestmentColumns: (headers: string[]) => mockAutoMatchInvestmentColumns(headers),
  looksLikeInvestmentCsv: (headers: string[]) => mockLooksLikeInvestmentCsv(headers),
}));

const mockGetAllAccounts = vi.fn();
const mockCreateAccount = vi.fn();
const mockCreateInvestmentPair = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: any[]) => mockGetAllAccounts(...args),
    create: (...args: any[]) => mockCreateAccount(...args),
    createInvestmentPair: (...args: any[]) => mockCreateInvestmentPair(...args),
  },
}));

const mockGetCategories = vi.fn();
vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: (...args: any[]) => mockGetCategories(...args),
  },
}));

const mockGetSecurities = vi.fn();
const mockLookupSecurity = vi.fn();
const mockLookupCandidates = vi.fn();
vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getSecurities: (...args: any[]) => mockGetSecurities(...args),
    lookupSecurity: (...args: any[]) => mockLookupSecurity(...args),
    lookupSecurityCandidates: (...args: any[]) => mockLookupCandidates(...args),
  },
}));

const mockGetCurrencies = vi.fn();
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getCurrencies: (...args: any[]) => mockGetCurrencies(...args),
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
  buildCategoryTree: (cats: any[]) => cats.map((c: any) => ({ category: c, children: [] })),
}));

vi.mock('@/lib/errors', () => ({
  getErrorMessage: (_error: any, fallback: string) => fallback,
  getErrorCode: () => undefined,
}));

const mockMnyParse = vi.fn();
const mockMnyStart = vi.fn();
const mockMnyDiscard = vi.fn().mockResolvedValue(undefined);
const mockMnyGetJob = vi.fn();
vi.mock('@/lib/import-mny', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/import-mny')>()),
  mnyImportApi: {
    parse: (...args: any[]) => mockMnyParse(...args),
    start: (...args: any[]) => mockMnyStart(...args),
    getJob: (...args: any[]) => mockMnyGetJob(...args),
    discardStagedFile: (...args: any[]) => mockMnyDiscard(...args),
  },
}));

const mockKmyParse = vi.fn();
const mockKmyStart = vi.fn();
const mockKmyDiscard = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/import-kmy', () => ({
  kmyImportApi: {
    parse: (...args: any[]) => mockKmyParse(...args),
    start: (...args: any[]) => mockKmyStart(...args),
    getJob: vi.fn(),
    discardStagedFile: (...args: any[]) => mockKmyDiscard(...args),
  },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

let mockSearchParamsGet: (key: string) => string | null = () => null;
vi.mock('next/navigation', () => ({
  useSearchParams: () => ({ get: (key: string) => mockSearchParamsGet(key) }),
}));

let mockPrefDefaultCurrency: string | undefined = 'USD';
let mockPrefExchanges: string[] | undefined = [];
vi.mock('@/store/preferencesStore', () => ({
  usePreferencesStore: (selector: any) => {
    const state = {
      preferences: {
        defaultCurrency: mockPrefDefaultCurrency,
        preferredExchanges: mockPrefExchanges,
      },
    };
    return selector(state);
  },
}));

// --- Test fixtures ---
const baseAccount = (overrides: any = {}) => ({
  id: 'acc-1',
  userId: 'u1',
  name: 'Chequing',
  accountType: 'CHEQUING',
  accountSubType: null,
  linkedAccountId: null,
  currencyCode: 'USD',
  currentBalance: 1000,
  openingBalance: 1000,
  isFavourite: false,
  excludeFromNetWorth: false,
  ...overrides,
});

const baseCategory = (overrides: any = {}) => ({
  id: 'cat-1',
  userId: 'u1',
  name: 'Food',
  parentId: null,
  isIncome: false,
  ...overrides,
});

const baseSecurity = (overrides: any = {}) => ({
  id: 'sec-1',
  userId: 'u1',
  symbol: 'AAPL',
  name: 'Apple',
  securityType: 'STOCK',
  ...overrides,
});

const baseParsedQif = (overrides: any = {}) => ({
  accountType: 'CHEQUING',
  transactionCount: 10,
  categories: ['Food', 'Gas'],
  transferAccounts: [],
  securities: [],
  dateRange: { start: '2024-01-01', end: '2024-12-31' },
  detectedDateFormat: 'MM/DD/YYYY',
  sampleDates: [],
  ...overrides,
});

/** What the server answers for an OFX file: by default one identified statement. */
const parsedOfx = (statements: any[] = [{}], overrides: any = {}) => ({
  ...baseParsedQif({ categories: [] }),
  statements: statements.map((statement, statementIndex) => ({
    ...baseParsedQif({ categories: [] }),
    statementIndex,
    institution: 'First Bank',
    accountMasked: '**** 1111',
    sourceKey: 'key-1',
    currencyCode: 'CAD',
    ...statement,
  })),
  investmentStatements: 0,
  rememberedSources: [],
  ...overrides,
});

const importResult = (overrides: any = {}) => ({
  imported: 5,
  skipped: 0,
  errors: 0,
  errorMessages: [],
  categoriesCreated: 0,
  accountsCreated: 0,
  payeesCreated: 0,
  securitiesCreated: 0,
  ...overrides,
});

// File helper that supports .text()
function makeFile(name: string, content: string): File {
  const f = new File([content], name, { type: 'text/plain' });
  // Provide text() if not already present
  if (typeof (f as any).text !== 'function') {
    Object.defineProperty(f, 'text', { value: () => Promise.resolve(content) });
  } else {
    Object.defineProperty(f, 'text', { value: () => Promise.resolve(content) });
  }
  return f;
}

function fileEvent(files: File[]): React.ChangeEvent<HTMLInputElement> {
  return { target: { files: files as unknown as FileList } } as React.ChangeEvent<HTMLInputElement>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSearchParamsGet = () => null;
  mockPrefDefaultCurrency = 'USD';
  mockPrefExchanges = [];
  mockGetAllAccounts.mockResolvedValue([]);
  mockGetCategories.mockResolvedValue([]);
  mockGetSecurities.mockResolvedValue([]);
  mockGetCurrencies.mockResolvedValue([
    { code: 'USD', name: 'US Dollar', symbol: '$', decimalPlaces: 2, isActive: true },
    { code: 'CAD', name: 'CA Dollar', symbol: 'CA$', decimalPlaces: 2, isActive: true },
  ]);
  mockGetColumnMappings.mockResolvedValue([]);
  mockAutoMatchCsvColumns.mockReturnValue({ date: 0, amount: 1 });
  mockAutoMatchInvestmentColumns.mockReturnValue({});
  mockLooksLikeInvestmentCsv.mockReturnValue(false);
});

describe('useImportWizard - initial load', () => {
  it('loads accounts, categories, securities, currencies, and column mappings on mount', async () => {
    const account = baseAccount();
    mockGetAllAccounts.mockResolvedValue([account]);
    mockGetCategories.mockResolvedValue([baseCategory()]);
    mockGetSecurities.mockResolvedValue([baseSecurity()]);

    const { result } = renderHook(() => useImportWizard());

    await waitFor(() => {
      expect(result.current.accounts).toHaveLength(1);
      expect(result.current.categories).toHaveLength(1);
      expect(result.current.securities).toHaveLength(1);
    });

    expect(result.current.step).toBe('upload');
    expect(result.current.fileType).toBe('qif');
  });

  it('says a failed load is one, and loads again when asked', async () => {
    mockGetAllAccounts.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.dataLoadFailed).toBe(true));
    expect(result.current.dataLoaded).toBe(false);

    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    act(() => result.current.retryDataLoad());
    await waitFor(() => expect(result.current.dataLoaded).toBe(true));
    expect(result.current.dataLoadFailed).toBe(false);
    expect(result.current.accounts).toHaveLength(1);
  });

  it('handles getColumnMappings rejection without breaking load', async () => {
    mockGetColumnMappings.mockRejectedValueOnce(new Error('nope'));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => {
      expect(result.current.savedColumnMappings).toEqual([]);
    });
  });

  it('honors preselected accountId from URL when account exists', async () => {
    mockSearchParamsGet = (key) => (key === 'accountId' ? 'acc-1' : null);
    const account = baseAccount({ id: 'acc-1' });
    mockGetAllAccounts.mockResolvedValue([account]);

    const { result } = renderHook(() => useImportWizard());

    await waitFor(() => {
      expect(result.current.preselectedAccount?.id).toBe('acc-1');
    });
  });

  it('does not preselect when accountId param does not match an account', async () => {
    mockSearchParamsGet = (key) => (key === 'accountId' ? 'unknown' : null);
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => {
      expect(result.current.accounts).toHaveLength(1);
    });
    expect(result.current.selectedAccountId).toBe('');
  });
});

describe('useImportWizard - QIF file upload', () => {
  it('parses single QIF file and goes to selectAccount step', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif());

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('test.qif', 'data')]));
    });

    expect(mockParseQif).toHaveBeenCalled();
    expect(result.current.step).toBe('selectAccount');
    expect(result.current.fileType).toBe('qif');
    expect(result.current.importFiles).toHaveLength(1);
  });

  it("never maps a file's category onto a Transfer category, nor offers one as a parent (INV-CATEGORY-001)", async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockGetCategories.mockResolvedValue([
      { id: 'cat-food', name: 'Food', parentId: null, categoryType: 'expense' },
      { id: 'cat-save', name: 'Savings', parentId: null, categoryType: 'transfer' },
    ]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: ['Food', 'Savings', 'Savings:Monthly'] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('test.qif', 'data')]));
    });

    const byName = new Map(result.current.categoryMappings.map((m) => [m.originalName, m]));
    expect(byName.get('Food')?.categoryId).toBe('cat-food');
    expect(byName.get('Savings')?.categoryId).toBeUndefined();
    expect(byName.get('Savings:Monthly')?.parentCategoryId).toBeUndefined();
    expect(result.current.parentCategoryOptions.map((o) => o.value)).not.toContain('cat-save');
  });

  it('skips selectAccount step when single file with preselected account', async () => {
    mockSearchParamsGet = (key) => (key === 'accountId' ? 'acc-1' : null);
    mockGetAllAccounts.mockResolvedValue([baseAccount({ id: 'acc-1' })]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: ['Food'] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('test.qif', 'data')]));
    });

    // Has categories so goes to mapCategories
    expect(result.current.step).toBe('mapCategories');
  });

  it('parses OFX file (.ofx detected by extension)', async () => {
    mockParseOfx.mockResolvedValue(parsedOfx());
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('bank.ofx', 'OFX')]));
    });

    expect(mockParseOfx).toHaveBeenCalled();
    expect(result.current.fileType).toBe('ofx');
  });

  it('rejects when files of mixed types are uploaded', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(
        fileEvent([makeFile('a.qif', 'q'), makeFile('b.csv', 'c')]),
      );
    });

    expect(mockParseQif).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
  });

  it('handles empty file selection (no-op)', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([]));
    });
    expect(mockParseQif).not.toHaveBeenCalled();
  });

  it('parses bulk QIF files', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(
        fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2')]),
      );
    });

    expect(result.current.isBulkImport).toBe(true);
    expect(result.current.importFiles).toHaveLength(2);
  });

  it('reads a Quicken for Mac .qmtf file as QIF, alongside .qif files', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(
        fileEvent([makeFile('Export.QMTF', '1'), makeFile('b.qif', '2')]),
      );
    });

    expect(result.current.fileType).toBe('qif');
    expect(mockParseQif).toHaveBeenCalledTimes(2);
    expect(result.current.importFiles).toHaveLength(2);
  });

  it('handles QIF parse error', async () => {
    mockParseQif.mockRejectedValue(new Error('bad'));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    expect(result.current.isLoading).toBe(false);
  });

  it('detects multi-account QIF and goes to multiAccountReview', async () => {
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true,
      categoryDefs: [],
      tagDefs: [],
      accounts: [{ accountName: 'A', accountType: 'CHEQUING', transactionCount: 5, dateRange: { start: '2024-01-01', end: '2024-12-31' } }],
      totalTransactionCount: 5,
      securities: ['AAPL'],
      detectedDateFormat: 'MM/DD/YYYY',
      sampleDates: [],
    });
    mockGetSecurities.mockResolvedValue([]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    const content = '!Account\nNAcct1\n^\n!Account\nNAcct2\n^\n!Type:Cat\nNFood\n^';
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('multi.qif', content)]));
    });

    expect(result.current.step).toBe('multiAccountReview');
    expect(result.current.multiAccountData?.accounts).toHaveLength(1);
    expect(result.current.securityMappings).toHaveLength(1);
  });

  it('falls back to standard QIF parse when multi-account is not detected', async () => {
    mockParseQifMulti.mockResolvedValue({ isMultiAccount: false, categoryDefs: [], tagDefs: [], accounts: [], totalTransactionCount: 0, securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [] });
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    const content = '!Account\nNAcct1\n^\n!Account\nNAcct2\n^';
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('multi.qif', content)]));
    });

    expect(result.current.step).toBe('selectAccount');
  });
});

describe('useImportWizard - CSV upload', () => {
  it('parses CSV headers and goes to csvColumnMapping step', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date', 'Amount', 'Memo'], sampleRows: [['1/1/24', '10', 'x']], rowCount: 1, columnDateFormats: ['MM/DD/YYYY', null, null] });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'Date,Amount,Memo')]));
    });

    expect(result.current.step).toBe('csvColumnMapping');
    expect(result.current.fileType).toBe('csv');
    expect(result.current.csvHeaders).toEqual(['Date', 'Amount', 'Memo']);
    expect(result.current.csvColumnDateFormats).toEqual(['MM/DD/YYYY', null, null]);
  });

  it('handles bulk CSV upload', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date', 'Amount'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.csv', 'd,a'),
        makeFile('b.csv', 'd,a'),
      ]));
    });

    expect(result.current.importFiles).toHaveLength(2);
    expect(result.current.isBulkImport).toBe(true);
  });

  it('CSV column mapping change updates state', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    act(() => {
      result.current.handleCsvColumnMappingChange({ ...result.current.csvColumnMapping, payee: 2 });
    });
    expect(result.current.csvColumnMapping.payee).toBe(2);
  });

  it('CSV transfer rules change updates state', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    act(() => {
      result.current.handleCsvTransferRulesChange([{ type: 'payee', pattern: 'foo', accountName: 'Acct' }]);
    });
    expect(result.current.csvTransferRules).toHaveLength(1);
  });

  it('CSV delimiter change re-parses headers', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['A', 'B'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'A,B')]));
    });

    mockParseCsvHeaders.mockResolvedValue({ headers: ['X', 'Y'], sampleRows: [['15.03.2026', '1']], rowCount: 1, columnDateFormats: ['DD/MM/YYYY', null] });
    await act(async () => {
      await result.current.handleCsvDelimiterChange(';');
    });

    expect(result.current.csvColumnMapping.delimiter).toBe(';');
    expect(result.current.csvColumnDateFormats).toEqual(['DD/MM/YYYY', null]);
  });

  it('CSV delimiter change with no files is a no-op', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleCsvDelimiterChange(';');
    });
    expect(mockParseCsvHeaders).not.toHaveBeenCalled();
  });

  it('CSV delimiter change handles parse error', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['A'], sampleRows: [], rowCount: 0, columnDateFormats: [null] });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'A')]));
    });

    mockParseCsvHeaders.mockRejectedValueOnce(new Error('bad'));
    await act(async () => {
      await result.current.handleCsvDelimiterChange(';');
    });
    expect(result.current.isLoading).toBe(false);
  });

  it('CSV hasHeader change re-parses headers', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['A'], sampleRows: [], rowCount: 0, columnDateFormats: [null] });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'A')]));
    });

    await act(async () => {
      await result.current.handleCsvHasHeaderChange(false);
    });
    expect(result.current.csvColumnMapping.hasHeader).toBe(false);
  });

  it('CSV hasHeader change with no files is a no-op', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleCsvHasHeaderChange(false);
    });
    expect(mockParseCsvHeaders).not.toHaveBeenCalled();
  });

  it('CSV mapping complete parses files and advances step', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date', 'Amount'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    mockParseCsv.mockResolvedValue(baseParsedQif({ categories: [], transferAccounts: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'data')]));
    });

    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });

    expect(mockParseCsv).toHaveBeenCalled();
    expect(result.current.step).toBe('selectAccount');
  });

  it('CSV mapping complete handles bulk files with header check', async () => {
    mockParseCsvHeaders
      .mockResolvedValueOnce({ headers: ['D', 'A'], sampleRows: [], rowCount: 0 })
      .mockResolvedValueOnce({ headers: ['D', 'A'], sampleRows: [], rowCount: 0 })
      .mockResolvedValueOnce({ headers: ['Different'], sampleRows: [], rowCount: 0 });
    mockParseCsv.mockResolvedValue(baseParsedQif({ categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.csv', 'D,A'),
        makeFile('b.csv', 'D,A'),
      ]));
    });

    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });

    expect(result.current.step).toBe('selectAccount');
  });

  describe('bulk CSV with differing headers (#2708 M-18)', () => {
    const headersByContent: Record<string, string[]> = {
      first: ['Date', 'Amount', 'Description', 'Balance'],
      reordered: ['Date', 'Description', 'Balance', 'Amount'],
      unmappable: ['Date', 'Description', 'Balance'],
    };

    async function selectTwo(secondContent: string) {
      mockParseCsvHeaders.mockReset(); // drop once-values an earlier test left queued
      mockParseCsvHeaders.mockImplementation(async (content: string) => ({
        headers: headersByContent[content], sampleRows: [], rowCount: 0, columnDateFormats: [],
      }));
      mockAutoMatchCsvColumns.mockReturnValue({ date: 0, amount: 1, payee: 2, hasHeader: true });
      mockParseCsv.mockResolvedValue(baseParsedQif({ categories: [] }));
      const hook = renderHook(() => useImportWizard());
      await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());
      await act(async () => {
        await hook.result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'first'), makeFile('b.csv', secondContent)]));
      });
      return hook;
    }

    it('parses and imports the second file with indexes remapped by header name', async () => {
      const { result } = await selectTwo('reordered');
      await act(async () => { await result.current.handleCsvMappingComplete(); });

      expect(mockParseCsv.mock.calls[0][1]).toMatchObject({ date: 0, amount: 1, payee: 2 });
      expect(mockParseCsv.mock.calls[1][1]).toMatchObject({ date: 0, amount: 3, payee: 1 });
      expect(result.current.importFiles[0].columnMapping).toBeUndefined();
      expect(result.current.importFiles[1].columnMapping).toMatchObject({ amount: 3, payee: 1 });
    });

    it('stops with an error naming the file when its headers cannot be matched', async () => {
      const { result } = await selectTwo('unmappable');
      await act(async () => { await result.current.handleCsvMappingComplete(); });

      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('b.csv'));
      expect(mockParseCsv).toHaveBeenCalledTimes(1);
      expect(result.current.step).toBe('csvColumnMapping');
      expect(result.current.isLoading).toBe(false);
    });
  });

  it('CSV mapping complete with no files is a no-op', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });
    expect(mockParseCsv).not.toHaveBeenCalled();
  });

  it('CSV mapping complete handles parse error', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['A'], sampleRows: [], rowCount: 0, columnDateFormats: [null] });
    mockParseCsv.mockRejectedValue(new Error('bad'));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'A')]));
    });

    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });
    expect(result.current.isLoading).toBe(false);
  });

  it('CSV save column mapping creates and stores it', async () => {
    mockCreateColumnMapping.mockResolvedValue({
      id: 'm1', name: 'Test', columnMappings: {}, transferRules: [], createdAt: '', updatedAt: '',
    });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleSaveColumnMapping('Test');
    });
    expect(result.current.savedColumnMappings).toHaveLength(1);
  });

  it('CSV save column mapping updates existing mapping with same id', async () => {
    mockCreateColumnMapping
      .mockResolvedValueOnce({ id: 'm1', name: 'A', columnMappings: {}, transferRules: [], createdAt: '', updatedAt: '' })
      .mockResolvedValueOnce({ id: 'm1', name: 'A', columnMappings: {}, transferRules: [], createdAt: '', updatedAt: '' });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => { await result.current.handleSaveColumnMapping('A'); });
    await act(async () => { await result.current.handleSaveColumnMapping('A'); });

    expect(result.current.savedColumnMappings).toHaveLength(1);
  });

  it('CSV save column mapping handles error', async () => {
    mockCreateColumnMapping.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleSaveColumnMapping('Test');
    });
    expect(result.current.savedColumnMappings).toHaveLength(0);
  });

  it('CSV load column mapping restores config and rules', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    act(() => {
      result.current.handleLoadColumnMapping({
        id: 'm1', name: 'Test',
        columnMappings: { date: 5, amount: 6, dateFormat: 'YYYY-MM-DD', hasHeader: false, delimiter: '\t' },
        transferRules: [{ type: 'payee', pattern: 'p', accountName: 'a' }],
        createdAt: '', updatedAt: '',
      } as any);
    });

    expect(result.current.csvColumnMapping.delimiter).toBe('\t');
    expect(result.current.csvTransferRules).toHaveLength(1);
  });

  it('CSV load column mapping with no transfer rules defaults to empty', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    act(() => {
      result.current.handleLoadColumnMapping({
        id: 'm', name: 'X',
        columnMappings: { date: 0, dateFormat: 'MM/DD/YYYY', hasHeader: true, delimiter: ',' },
        transferRules: undefined,
        createdAt: '', updatedAt: '',
      } as any);
    });
    expect(result.current.csvTransferRules).toEqual([]);
  });

  it('CSV delete column mapping removes from list', async () => {
    mockCreateColumnMapping.mockResolvedValue({
      id: 'm1', name: 'X', columnMappings: {}, transferRules: [], createdAt: '', updatedAt: '',
    });
    mockDeleteColumnMapping.mockResolvedValue(undefined);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => { await result.current.handleSaveColumnMapping('X'); });
    expect(result.current.savedColumnMappings).toHaveLength(1);

    await act(async () => { await result.current.handleDeleteColumnMapping('m1'); });
    expect(result.current.savedColumnMappings).toHaveLength(0);
  });

  it('CSV delete column mapping handles error', async () => {
    mockDeleteColumnMapping.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => { await result.current.handleDeleteColumnMapping('m1'); });
    expect(mockDeleteColumnMapping).toHaveBeenCalled();
  });
});

describe('useImportWizard - CSV investment mode', () => {
  const investmentHeaders = ['Trade Date', 'Action', 'Symbol', 'Quantity', 'Price', 'Commission', 'Amount'];
  const investmentSummary = {
    actionCounts: { buy: 3, dividend: 1 },
    cashFallbackValues: ['Journal'],
    uncostedShareRows: 0,
    rejectedRows: [],
  };

  async function uploadCsv(result: any, fileName = 'trades.csv') {
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile(fileName, 'data')]));
    });
  }

  it('pre-enables investment mode when headers look like a brokerage export', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: investmentHeaders, sampleRows: [], rowCount: 0, columnDateFormats: investmentHeaders.map(() => null) });
    mockLooksLikeInvestmentCsv.mockReturnValue(true);
    mockAutoMatchInvestmentColumns.mockReturnValue({ actionColumn: 1, securityColumn: 2, quantityColumn: 3 });

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await uploadCsv(result);

    expect(mockLooksLikeInvestmentCsv).toHaveBeenCalledWith(investmentHeaders);
    expect(result.current.step).toBe('csvColumnMapping');
    expect(result.current.csvColumnMapping.investmentMode).toBe(true);
    expect(result.current.csvColumnMapping.actionColumn).toBe(1);
    expect(result.current.csvColumnMapping.securityColumn).toBe(2);
    expect(result.current.csvColumnMapping.quantityColumn).toBe(3);
  });

  it('does not pre-enable investment mode for a bank-looking CSV', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date', 'Amount'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    mockLooksLikeInvestmentCsv.mockReturnValue(false);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await uploadCsv(result, 'bank.csv');

    expect(result.current.csvColumnMapping.investmentMode).toBeUndefined();
    expect(result.current.csvColumnMapping.actionColumn).toBeUndefined();
  });

  it('enabling investment mode clears sign/type-column fields and transfer rules', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: investmentHeaders, sampleRows: [], rowCount: 0, columnDateFormats: investmentHeaders.map(() => null) });
    mockAutoMatchInvestmentColumns.mockReturnValue({ actionColumn: 1, securityColumn: 2 });

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await uploadCsv(result);

    act(() => {
      result.current.handleCsvColumnMappingChange({
        ...result.current.csvColumnMapping,
        amountTypeColumn: 2,
        incomeValues: ['Income'],
        expenseValues: ['Expense'],
        transferOutValues: ['Out'],
        transferInValues: ['In'],
        transferAccountColumn: 3,
      });
      result.current.handleCsvTransferRulesChange([{ type: 'payee', pattern: 'x', accountName: 'A' }]);
    });

    act(() => {
      result.current.handleCsvInvestmentModeChange(true);
    });

    const mapping = result.current.csvColumnMapping;
    expect(mapping.investmentMode).toBe(true);
    expect(mapping.actionColumn).toBe(1);
    expect(mapping.securityColumn).toBe(2);
    expect(mapping.amountTypeColumn).toBeUndefined();
    expect(mapping.incomeValues).toBeUndefined();
    expect(mapping.expenseValues).toBeUndefined();
    expect(mapping.transferOutValues).toBeUndefined();
    expect(mapping.transferInValues).toBeUndefined();
    expect(mapping.transferAccountColumn).toBeUndefined();
    expect(mapping.reverseSign).toBeUndefined();
    expect(result.current.csvTransferRules).toEqual([]);
  });

  it('disabling investment mode clears the investment-specific fields', async () => {
    mockParseCsvHeaders.mockResolvedValue({ headers: investmentHeaders, sampleRows: [], rowCount: 0, columnDateFormats: investmentHeaders.map(() => null) });
    mockLooksLikeInvestmentCsv.mockReturnValue(true);
    mockAutoMatchInvestmentColumns.mockReturnValue({
      actionColumn: 1, securityColumn: 2, quantityColumn: 3, priceColumn: 4, commissionColumn: 5, taxColumn: 6,
    });

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await uploadCsv(result);

    act(() => {
      result.current.handleCsvColumnMappingChange({
        ...result.current.csvColumnMapping,
        actionKeywords: { buy: ['acquisto'] },
      });
    });

    act(() => {
      result.current.handleCsvInvestmentModeChange(false);
    });

    const mapping = result.current.csvColumnMapping;
    expect(mapping.investmentMode).toBe(false);
    expect(mapping.actionColumn).toBeUndefined();
    expect(mapping.securityColumn).toBeUndefined();
    expect(mapping.quantityColumn).toBeUndefined();
    expect(mapping.priceColumn).toBeUndefined();
    expect(mapping.commissionColumn).toBeUndefined();
    expect(mapping.taxColumn).toBeUndefined();
    expect(mapping.actionKeywords).toBeUndefined();
  });

  it('investment parse builds security mappings and sends them in the import payload', async () => {
    const brokerage = baseAccount({
      id: 'brk-1', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE',
    });
    mockGetAllAccounts.mockResolvedValue([brokerage]);
    mockParseCsvHeaders.mockResolvedValue({ headers: investmentHeaders, sampleRows: [], rowCount: 0, columnDateFormats: investmentHeaders.map(() => null) });
    mockParseCsv.mockResolvedValue(baseParsedQif({
      accountType: 'INVESTMENT',
      categories: [],
      securities: ['AAPL'],
      investmentSummary,
    }));
    mockImportCsv.mockResolvedValue(importResult({ imported: 4 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await uploadCsv(result);
    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });

    // Flow includes the securities mapping step
    expect(result.current.securityMappings).toHaveLength(1);
    expect(result.current.securityMappings[0].originalName).toBe('AAPL');
    // The parsed investment summary rides along on the file for the review step
    expect(result.current.importFiles[0].parsedData.investmentSummary).toEqual(investmentSummary);

    act(() => result.current.setSelectedAccountId('brk-1'));
    await act(async () => {
      await result.current.handleImport();
    });

    expect(mockImportCsv).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'brk-1',
        securityMappings: [expect.objectContaining({ originalName: 'AAPL' })],
      }),
    );
    expect(result.current.step).toBe('complete');
  });

  it('regular parse builds no security mappings and omits them from the payload', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date', 'Amount'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    // Even with a stray securities value, a non-investment parse must not
    // produce security mappings.
    mockParseCsv.mockResolvedValue(baseParsedQif({
      accountType: 'CHEQUING',
      categories: [],
      securities: [],
    }));
    mockImportCsv.mockResolvedValue(importResult({ imported: 2 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await uploadCsv(result, 'bank.csv');
    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });

    expect(result.current.securityMappings).toEqual([]);
    expect(result.current.step).toBe('selectAccount');

    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });

    expect(mockImportCsv).toHaveBeenCalledTimes(1);
    expect(mockImportCsv.mock.calls[0][0].securityMappings).toBeUndefined();
  });

  it('a securities list from a non-investment parse is ignored', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date', 'Amount'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    mockParseCsv.mockResolvedValue(baseParsedQif({
      accountType: 'CHEQUING',
      categories: [],
      securities: ['AAPL'],
    }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await uploadCsv(result, 'bank.csv');
    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });

    expect(result.current.securityMappings).toEqual([]);
  });

  it('skips account selection for a preselected brokerage account on an investment file', async () => {
    mockSearchParamsGet = (key) => (key === 'accountId' ? 'brk-1' : null);
    const brokerage = baseAccount({
      id: 'brk-1', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE',
    });
    mockGetAllAccounts.mockResolvedValue([brokerage]);
    mockParseCsvHeaders.mockResolvedValue({ headers: investmentHeaders, sampleRows: [], rowCount: 0, columnDateFormats: investmentHeaders.map(() => null) });
    mockParseCsv.mockResolvedValue(baseParsedQif({
      accountType: 'INVESTMENT',
      categories: [],
      securities: ['AAPL'],
      investmentSummary,
    }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await uploadCsv(result);
    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });

    // Preselection type matches the file mode, so the wizard jumps straight
    // to the securities mapping step.
    expect(result.current.step).toBe('mapSecurities');
    expect(result.current.importFiles[0].selectedAccountId).toBe('brk-1');
  });

  it('does not skip account selection when the preselected account type mismatches the file mode', async () => {
    mockSearchParamsGet = (key) => (key === 'accountId' ? 'acc-1' : null);
    const brokerage = baseAccount({
      id: 'brk-1', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE',
    });
    mockGetAllAccounts.mockResolvedValue([baseAccount(), brokerage]);
    mockParseCsvHeaders.mockResolvedValue({ headers: investmentHeaders, sampleRows: [], rowCount: 0, columnDateFormats: investmentHeaders.map(() => null) });
    mockParseCsv.mockResolvedValue(baseParsedQif({
      accountType: 'INVESTMENT',
      categories: [],
      securities: [],
    }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(2));

    await uploadCsv(result);
    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });

    // A chequing preselection cannot receive an investment file: the user
    // must pick a brokerage account.
    expect(result.current.step).toBe('selectAccount');
  });
});

describe('useImportWizard - account creation', () => {
  it('creates a regular account', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockCreateAccount.mockResolvedValue(baseAccount({ id: 'new-1', name: 'New' }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    // upload a file so importFiles is populated
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('test.qif', 'x')]));
    });

    act(() => result.current.setNewAccountName('New'));
    await act(async () => {
      await result.current.handleCreateAccount(0);
    });

    expect(mockCreateAccount).toHaveBeenCalled();
    expect(result.current.accounts.some(a => a.id === 'new-1')).toBe(true);
  });

  it('creates an investment pair when type is INVESTMENT', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ accountType: 'INVESTMENT', categories: [] }));
    mockCreateInvestmentPair.mockResolvedValue({
      cashAccount: baseAccount({ id: 'cash-1', name: 'Cash', accountSubType: 'INVESTMENT_CASH' }),
      brokerageAccount: baseAccount({ id: 'brk-1', name: 'Brokerage', accountSubType: 'INVESTMENT_BROKERAGE' }),
    });

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('test.qif', 'x')]));
    });

    act(() => {
      result.current.setNewAccountName('New');
      result.current.setNewAccountType('INVESTMENT');
    });
    await act(async () => {
      await result.current.handleCreateAccount(0);
    });

    expect(mockCreateInvestmentPair).toHaveBeenCalled();
    // should be assigned brokerage account
    expect(result.current.importFiles[0].selectedAccountId).toBe('brk-1');
  });

  it('rejects account creation when name is empty', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleCreateAccount(0);
    });
    expect(mockCreateAccount).not.toHaveBeenCalled();
  });

  it('handles account creation error', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockCreateAccount.mockRejectedValue(new Error('fail'));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    act(() => result.current.setNewAccountName('New'));
    await act(async () => {
      await result.current.handleCreateAccount(0);
    });
    expect(result.current.isCreatingAccount).toBe(false);
  });
});

describe('useImportWizard - mapping handlers', () => {
  it('handleAccountMappingChange updates accountId', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ transferAccounts: ['Other'], categories: [] }));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });

    expect(result.current.accountMappings).toHaveLength(1);

    act(() => result.current.handleAccountMappingChange(0, 'accountId', 'new-id'));
    expect(result.current.accountMappings[0].accountId).toBe('new-id');

    act(() => result.current.handleAccountMappingChange(0, 'createNew', 'NewName'));
    expect(result.current.accountMappings[0].createNew).toBe('NewName');

    act(() => result.current.handleAccountMappingChange(0, 'accountType', 'SAVINGS'));
    expect(result.current.accountMappings[0].accountType).toBe('SAVINGS');

    act(() => result.current.handleAccountMappingChange(0, 'currencyCode', 'CAD'));
    expect(result.current.accountMappings[0].currencyCode).toBe('CAD');
  });

  it('handleSecurityMappingChange handles all field types', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['XYZ'], categories: [] }));
    mockGetSecurities.mockResolvedValue([baseSecurity({ id: 'sec-aapl', symbol: 'AAPL', name: 'Apple' })]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.securities).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    expect(result.current.securityMappings).toHaveLength(1);

    act(() => result.current.handleSecurityMappingChange(0, 'securityId', 'sec-1'));
    expect(result.current.securityMappings[0].securityId).toBe('sec-1');

    // createNew with matching symbol
    act(() => result.current.handleSecurityMappingChange(0, 'createNew', 'AAPL'));
    expect(result.current.securityMappings[0].securityId).toBe('sec-aapl');

    // createNew with new symbol
    act(() => result.current.handleSecurityMappingChange(0, 'createNew', 'NEW'));
    expect(result.current.securityMappings[0].createNew).toBe('NEW');

    act(() => result.current.handleSecurityMappingChange(0, 'securityName', 'Some'));
    expect(result.current.securityMappings[0].securityName).toBe('Some');

    act(() => result.current.handleSecurityMappingChange(0, 'securityType', 'ETF'));
    expect(result.current.securityMappings[0].securityType).toBe('ETF');

    // exchange resolves currency
    act(() => result.current.handleSecurityMappingChange(0, 'exchange', 'NYSE'));
    expect(result.current.securityMappings[0].exchange).toBe('NYSE');
    expect(result.current.securityMappings[0].currencyCode).toBe('USD');

    // exchange with unknown name falls back to default
    act(() => result.current.handleSecurityMappingChange(0, 'exchange', 'UNKNOWN'));
    expect(result.current.securityMappings[0].currencyCode).toBe('USD');

    act(() => result.current.handleSecurityMappingChange(0, 'currencyCode', 'EUR'));
    expect(result.current.securityMappings[0].currencyCode).toBe('EUR');
  });
});

describe('useImportWizard - security lookup', () => {
  it('rejects too-short query', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleSecurityLookup(0, 'A');
    });
    expect(mockLookupCandidates).not.toHaveBeenCalled();
  });

  it('shows toast when no candidates returned', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['XYZ'], categories: [] }));
    mockLookupCandidates.mockResolvedValue([]);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });

    await act(async () => {
      await result.current.handleSecurityLookup(0, 'XYZ');
    });
    expect(mockLookupCandidates).toHaveBeenCalled();
  });

  it('auto-applies a single candidate result', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['XYZ'], categories: [] }));
    mockLookupCandidates.mockResolvedValue([
      { symbol: 'XYZ', name: 'XYZ Co', securityType: 'STOCK', exchange: 'NYSE', currencyCode: 'USD' },
    ]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });

    await act(async () => {
      await result.current.handleSecurityLookup(0, 'XYZ');
    });
    expect(result.current.securityMappings[0].createNew).toBe('XYZ');
  });

  it('shows picker when multiple candidates returned', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['XYZ'], categories: [] }));
    mockLookupCandidates.mockResolvedValue([
      { symbol: 'XYZ', name: 'A', securityType: 'STOCK', exchange: 'NYSE' },
      { symbol: 'XYZ', name: 'B', securityType: 'STOCK', exchange: 'TSX' },
    ]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });

    await act(async () => {
      await result.current.handleSecurityLookup(0, 'XYZ');
    });
    expect(result.current.lookupPickerCandidates).toHaveLength(2);

    // pick a candidate
    act(() => {
      result.current.handleLookupPickerPick({ symbol: 'XYZ', name: 'B', securityType: 'STOCK', exchange: 'TSX', currencyCode: 'CAD' });
    });
    expect(result.current.lookupPickerCandidates).toHaveLength(0);
  });

  it('handles lookup picker cancel', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['Z'], categories: [] }));
    mockLookupCandidates.mockResolvedValue([
      { symbol: 'A', name: 'A', securityType: 'STOCK' },
      { symbol: 'B', name: 'B', securityType: 'STOCK' },
    ]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    await act(async () => {
      await result.current.handleSecurityLookup(0, 'Z');
    });

    act(() => result.current.handleLookupPickerCancel());
    expect(result.current.lookupPickerCandidates).toHaveLength(0);
  });

  it('passes preferred exchanges to lookup', async () => {
    mockPrefExchanges = ['TSX'];
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['XYZ'], categories: [] }));
    mockLookupCandidates.mockResolvedValue([{ symbol: 'XYZ', name: 'X', securityType: 'STOCK' }]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    await act(async () => {
      await result.current.handleSecurityLookup(0, 'XYZ', 'NYSE');
    });
    // Called with merged exchange list (NYSE first then TSX)
    expect(mockLookupCandidates).toHaveBeenCalledWith('XYZ', ['NYSE', 'TSX']);
  });

  it('handles lookup error', async () => {
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['XYZ'], categories: [] }));
    mockLookupCandidates.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    await act(async () => {
      await result.current.handleSecurityLookup(0, 'XYZ');
    });
    expect(result.current.lookupLoadingIndex).toBeNull();
  });
});

describe('useImportWizard - possible duplicates (docs/specs/import-duplicate-review.md)', () => {
  const PAIR = {
    row: 0,
    transactionDate: '2026-01-15',
    amount: -80,
    payee: 'HYDRO ONE',
    memo: null,
    referenceNumber: null,
    existingTransaction: {
      id: 'tx-manual',
      transactionDate: '2026-01-13',
      amount: '-80.0000',
      payeeName: 'Hydro bill',
      categoryName: null,
      description: null,
      referenceNumber: null,
      status: 'UNRECONCILED',
      isTransfer: false,
      isSplit: false,
      transferAccountName: null,
    },
    duplicateActions: ['import', 'merge', 'keep', 'replace'],
  };

  const ready = async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValue(importResult({ imported: 1 }));
    const view = renderHook(() => useImportWizard());
    await waitFor(() => expect(view.result.current.accounts).toHaveLength(1));
    await act(async () => {
      await view.result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    act(() => view.result.current.setSelectedAccountId('acc-1'));
    return view;
  };

  it('checks the file with the body of its import, and imports at once when nothing pairs', async () => {
    const { result } = await ready();
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockFindQifDuplicates).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'x', accountId: 'acc-1' }),
    );
    expect(mockImportQif.mock.calls[0][0]).not.toHaveProperty('duplicateDecisions');
    expect(result.current.step).toBe('complete');
  });

  it('lists the pairs before importing anything', async () => {
    mockFindQifDuplicates.mockResolvedValueOnce(answerOf({ rows: [PAIR] }));
    const { result } = await ready();
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.step).toBe('duplicates');
    expect(mockImportQif).not.toHaveBeenCalled();
    expect(result.current.duplicateReview).toEqual([
      expect.objectContaining({ fileIndex: 0, fileName: 'a.qif', currencyCode: 'CAD', rows: [PAIR] }),
    ]);
  });

  it('imports with the decisions made in the list', async () => {
    mockFindQifDuplicates.mockResolvedValueOnce(answerOf({ rows: [PAIR] }));
    const { result } = await ready();
    await act(async () => {
      await result.current.handleImport();
    });
    const decisions = new Map([
      [
        0,
        {
          duplicateDecisions: [{ row: 0, transactionId: 'tx-manual', action: 'merge' as const }],
          scheduledPosts: [],
        },
      ],
    ]);
    await act(async () => {
      await result.current.handleImportWithDuplicates(decisions);
    });
    expect(mockImportQif.mock.calls[0][0].duplicateDecisions).toEqual(decisions.get(0)?.duplicateDecisions);
    expect(mockImportQif.mock.calls[0][0]).not.toHaveProperty('scheduledPosts');
    expect(result.current.step).toBe('complete');
  });

  it.each([
    ['a match', { scheduledMatches: [{ row: 0 }] }],
    ['a row blocked by an earlier occurrence', { scheduledBlocked: [{ row: 0 }] }],
  ])('stops for %s with a scheduled transaction though nothing is a duplicate', async (_name, over) => {
    mockFindQifDuplicates.mockResolvedValueOnce(answerOf(over));
    const { result } = await ready();
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.step).toBe('duplicates');
    expect(mockImportQif).not.toHaveBeenCalled();
    expect(result.current.duplicateReview).toEqual([
      expect.objectContaining({ rows: [], otherAccountIds: [], ...over }),
    ]);
  });

  it('sends the scheduled transactions to post, and counts them as imported', async () => {
    mockFindQifDuplicates.mockResolvedValueOnce(answerOf({ scheduledMatches: [{ row: 0 }] }));
    const { result } = await ready();
    mockImportQif.mockResolvedValue(importResult({ imported: 0, scheduledPosted: 1 }));
    await act(async () => {
      await result.current.handleImport();
    });
    const post = { row: 0, scheduledTransactionId: 'sched-1', occurrenceDate: '2026-02-01', overrideId: null };
    await act(async () => {
      await result.current.handleImportWithDuplicates(
        new Map([[0, { duplicateDecisions: [], scheduledPosts: [post] }]]),
      );
    });
    expect(mockImportQif.mock.calls[0][0].scheduledPosts).toEqual([post]);
    expect(mockImportQif.mock.calls[0][0]).not.toHaveProperty('duplicateDecisions');
    expect(result.current.importResult?.scheduledPosted).toBe(1);
  });

  it('keeps the scheduled transactions each file posted in a two-file import, and their total', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockFindQifDuplicates
      .mockResolvedValueOnce(answerOf({ scheduledMatches: [{ row: 0 }] }))
      .mockResolvedValueOnce(answerOf({ scheduledMatches: [{ row: 0 }] }));
    mockImportQif
      .mockResolvedValueOnce(importResult({ imported: 0, scheduledPosted: 1 }))
      .mockResolvedValueOnce(importResult({ imported: 2, scheduledPosted: 2 }));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2')]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    await act(async () => {
      await result.current.handleImportWithDuplicates(new Map());
    });
    const bulk = result.current.bulkImportResult;
    expect(bulk?.scheduledPosted).toBe(3);
    expect(bulk?.fileResults).toEqual([
      expect.objectContaining({ fileName: 'a.qif', imported: 0, scheduledPosted: 1 }),
      expect.objectContaining({ fileName: 'b.qif', imported: 2, scheduledPosted: 2 }),
    ]);
  });

  it('imports nothing when the check fails: an empty list would import every row', async () => {
    mockFindQifDuplicates.mockRejectedValueOnce(new Error('down'));
    const { result } = await ready();
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockImportQif).not.toHaveBeenCalled();
    expect(result.current.step).not.toBe('complete');
  });

  it('checks several files at once and lists their pairs in file order', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    // The first file's answer lands last: the list still follows the files.
    const answers: Array<() => void> = [];
    let inFlight = 0;
    let peak = 0;
    const held = () =>
      new Promise<ReturnType<typeof answerOf>>((resolve) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        answers.push(() => {
          inFlight -= 1;
          resolve(answerOf({ rows: [PAIR] }));
        });
      });
    mockFindQifDuplicates.mockImplementationOnce(held).mockImplementationOnce(held);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2')]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    let importing: Promise<void> | undefined;
    act(() => {
      importing = result.current.handleImport();
    });
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(peak).toBe(2);
    await act(async () => {
      answers[1]();
      answers[0]();
      await importing;
    });
    expect(result.current.step).toBe('duplicates');
    expect(result.current.duplicateReview?.map((file) => file.fileName)).toEqual(['a.qif', 'b.qif']);
    expect(result.current.duplicateReview?.map((file) => file.otherAccountIds)).toEqual([['acc-1'], ['acc-1']]);
  });

  it('does not check an investment file, whose rows are not compared', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [], accountType: 'INVESTMENT' }));
    mockImportQif.mockResolvedValue(importResult({ imported: 1 }));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockFindQifDuplicates).not.toHaveBeenCalled();
  });
});

describe('useImportWizard - import handlers', () => {
  it('imports QIF successfully', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValue(importResult({ imported: 5 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.step).toBe('complete');
    expect(result.current.importResult?.imported).toBe(5);
  });

  it('imports a single QIF file that completes with errors', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValue(importResult({ imported: 3, errors: 2 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.step).toBe('complete');
    expect(result.current.importResult?.errors).toBe(2);
  });

  it('imports CSV successfully', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseCsvHeaders.mockResolvedValue({ headers: ['D', 'A'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    mockParseCsv.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportCsv.mockResolvedValue(importResult({ imported: 3 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.csv', 'D,A')]));
    });
    await act(async () => {
      await result.current.handleCsvMappingComplete();
    });
    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockImportCsv).toHaveBeenCalled();
    expect(result.current.step).toBe('complete');
  });

  it('imports OFX successfully', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseOfx.mockResolvedValue(parsedOfx());
    mockImportOfx.mockResolvedValue(importResult({ imported: 2 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.ofx', 'OFX')]));
    });
    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockImportOfx).toHaveBeenCalled();
    expect(result.current.step).toBe('complete');
  });

  it('rejects import with no files', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockImportQif).not.toHaveBeenCalled();
  });

  it('rejects import when not all files have an account', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockImportQif).not.toHaveBeenCalled();
  });

  it('handles bulk import with errors', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValueOnce(importResult({ imported: 1 }))
                  .mockResolvedValueOnce(importResult({ imported: 0, errors: 1, errorMessages: ['x'] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.qif', '1'),
        makeFile('b.qif', '2'),
      ]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.totalImported).toBe(1);
    expect(result.current.bulkImportResult?.totalErrors).toBe(1);
  });

  it('keeps each file\'s skipped rows in the bulk result', async () => {
    const skippedRow = {
      date: '2026-01-15', amount: -50, currencyCode: 'CAD', payee: 'Store', reason: 'alreadyImported' as const,
    };
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValueOnce(importResult({ imported: 1 }))
                  .mockResolvedValueOnce(importResult({ imported: 0, skipped: 1, skippedRows: [skippedRow] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.qif', '1'),
        makeFile('b.qif', '2'),
      ]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.fileResults.map((r) => r.skippedRows)).toEqual([
      undefined,
      [skippedRow],
    ]);
  });

  it("imports a bulk QIF file under its own format only when its dates prove it", async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif
      .mockResolvedValueOnce(baseParsedQif({ categories: [], detectedDateFormat: 'DD/MM/YYYY', dateFormatConclusive: true }))
      .mockResolvedValueOnce(baseParsedQif({ categories: [], detectedDateFormat: 'MM/DD/YYYY', dateFormatConclusive: false }))
      .mockResolvedValueOnce(baseParsedQif({ categories: [], detectedDateFormat: 'MM/DD/YYYY', dateFormatConclusive: true }));
    mockImportQif.mockResolvedValue(importResult({ imported: 1 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(
        fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2'), makeFile('c.qif', '3')]),
      );
    });
    act(() => {
      [0, 1, 2].forEach((i) => result.current.setFileAccountId(i, 'acc-1'));
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockImportQif.mock.calls.map((c) => c[0].dateFormat)).toEqual([
      'DD/MM/YYYY',
      'DD/MM/YYYY',
      'MM/DD/YYYY',
    ]);
  });

  it("sums each file's rows left without a Transfer category in a bulk import", async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValueOnce(importResult({ imported: 2, categoriesNotFitting: 1 }))
                  .mockResolvedValueOnce(importResult({ imported: 3, categoriesNotFitting: 2 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2')]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.fileResults.map((r) => r.categoriesNotFitting)).toEqual([1, 2]);
    expect(result.current.bulkImportResult?.categoriesNotFitting).toBe(3);
    // A file with none leaves the total absent, not zero.
    expect(result.current.bulkImportResult?.incomeCategoriesNotFitting).toBeUndefined();
  });

  it("sums each file's distributions left without an income category in a bulk import", async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValueOnce(importResult({ imported: 2, incomeCategoriesNotFitting: 2 }))
                  .mockResolvedValueOnce(importResult({ imported: 3 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2')]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.fileResults.map((r) => r.incomeCategoriesNotFitting)).toEqual([2, undefined]);
    expect(result.current.bulkImportResult?.incomeCategoriesNotFitting).toBe(2);
    expect(result.current.bulkImportResult?.neutralTaxLines).toBeUndefined();
  });

  it("sums each file's stock option events with an amount in a bulk import", async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValueOnce(importResult({ imported: 2, optionEventsWithAmount: 1 }))
                  .mockResolvedValueOnce(importResult({ imported: 3, optionEventsWithAmount: 2 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2')]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.fileResults.map((r) => r.optionEventsWithAmount)).toEqual([1, 2]);
    expect(result.current.bulkImportResult?.optionEventsWithAmount).toBe(3);
  });

  it('bulk import handles thrown error per file', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.qif', '1'),
        makeFile('b.qif', '2'),
      ]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.totalErrors).toBeGreaterThanOrEqual(1);
  });

  it('bulk import propagates createdMappings to subsequent files', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: ['CatA'], transferAccounts: ['AcctA'], securities: ['SecA'] }));
    mockImportQif
      .mockResolvedValueOnce(importResult({
        imported: 1,
        createdMappings: {
          categories: { CatA: 'cat-id-1' },
          accounts: { AcctA: 'acc-id-1' },
          loans: { CatA: 'loan-id-1' },
          securities: { SecA: 'sec-id-1' },
        },
      }))
      .mockResolvedValueOnce(importResult({ imported: 1 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.qif', '1'),
        makeFile('b.qif', '2'),
      ]));
    });

    // Mark mapping as createNew/createNewLoan to trigger propagation
    act(() => {
      result.current.handleAccountMappingChange(0, 'createNew', 'AcctA');
    });
    // Force categoryMapping to be createNew/createNewLoan
    act(() => {
      result.current.setCategoryMappings([
        { originalName: 'CatA', createNew: 'NewCat' },
      ]);
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.totalImported).toBe(2);
  });

  it('sums the created counts and removes merged transfers across a bulk import (#2708)', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif
      .mockResolvedValueOnce(importResult({ imported: 4, mergedTransfersDeleted: 1, warnings: ['No rate'], categoriesCreated: 1, accountsCreated: 1, payeesCreated: 2, securitiesCreated: 1 }))
      .mockResolvedValueOnce(importResult({ imported: 3, categoriesCreated: 2, accountsCreated: 0, payeesCreated: 3, securitiesCreated: 4 }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', '1'), makeFile('b.qif', '2')]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    const bulk = result.current.bulkImportResult;
    expect(bulk).toMatchObject({ totalImported: 6, categoriesCreated: 3, accountsCreated: 1, payeesCreated: 5, securitiesCreated: 5 });
    expect(bulk?.fileResults[0]).toMatchObject({ warnings: ['No rate'], mergedTransfersDeleted: 1 });
  });

  it('bulk import aggregates loanAccountsNeedingSetup', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValue(importResult({
      imported: 1,
      loanAccountsNeedingSetup: [{ accountId: 'l1', accountName: 'Loan1', accountType: 'LOAN' }],
    }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.qif', '1'),
        makeFile('b.qif', '2'),
      ]));
    });
    act(() => {
      result.current.setFileAccountId(0, 'acc-1');
      result.current.setFileAccountId(1, 'acc-1');
    });
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.bulkImportResult?.loanAccountsNeedingSetup).toHaveLength(1);
  });

  it('handles import top-level error', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockRejectedValue(new Error('catastrophic'));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', '1')]));
    });
    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.isLoading).toBe(false);
  });
});

describe('useImportWizard - multi-account import', () => {
  it('runs multi-account import successfully', async () => {
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true,
      categoryDefs: [], tagDefs: [],
      accounts: [{ accountName: 'A', accountType: 'CHEQUING', transactionCount: 1, dateRange: { start: '', end: '' } }],
      totalTransactionCount: 1,
      securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [],
    });
    mockImportQifMulti.mockResolvedValue(completedQifJob(importResult({ imported: 5 })));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    const content = '!Account\nNA\n^\n!Account\nNB\n^';
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('m.qif', content)]));
    });
    expect(result.current.step).toBe('multiAccountReview');

    await act(async () => {
      await result.current.handleMultiAccountImport();
    });
    expect(mockImportQifMulti).toHaveBeenCalled();
    expect(result.current.step).toBe('complete');
  });

  it('shows a running multi-account import on its own step, and again after a reload', async () => {
    sessionStorage.clear();
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true, categoryDefs: [], tagDefs: [],
      accounts: [{ accountName: 'A', accountType: 'CHEQUING', transactionCount: 1, dateRange: { start: '', end: '' } }],
      totalTransactionCount: 1, securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [],
    });
    const running = { ...completedQifJob(null), status: 'running', dataCommitted: false };
    mockImportQifMulti.mockResolvedValue(running);
    mockGetQifJob.mockResolvedValue(running);

    const first = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());
    await act(async () => {
      await first.result.current.handleFileSelect(fileEvent([makeFile('all.qif', '!Account\n^\n!Account\n^')]));
    });
    await act(async () => {
      await first.result.current.handleMultiAccountImport();
    });
    expect(first.result.current.step).toBe('qifImporting');
    expect(mockImportQifMulti.mock.calls.at(-1)?.[0]).not.toHaveProperty('importAgain');
    first.unmount();

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.step).toBe('qifImporting'));
    expect(result.current.isMultiAccountImport).toBe(true);
    expect(result.current.multiAccountData).toBeNull();
    expect(result.current.qif.fileName).toBe('all.qif');

    act(() => result.current.handleImportMore());
    expect(result.current.step).toBe('upload');
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull();
  });

  it('sends the confirmation when a repeated file is imported anyway', async () => {
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true, categoryDefs: [], tagDefs: [],
      accounts: [{ accountName: 'A', accountType: 'CHEQUING', transactionCount: 1, dateRange: { start: '', end: '' } }],
      totalTransactionCount: 1, securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [],
    });
    mockImportQifMulti.mockResolvedValue(completedQifJob(importResult({ imported: 1 })));
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('all.qif', '!Account\n^\n!Account\n^')]));
    });
    await act(async () => {
      await result.current.handleMultiAccountImportAgain();
    });
    expect(mockImportQifMulti).toHaveBeenLastCalledWith(expect.objectContaining({ importAgain: true }));
  });

  it('stays on the upload step when a file is picked before a remembered QIF job answers', async () => {
    const id = '7f8e2a4c-1b3d-4e5f-9a6b-0c1d2e3f4a5b';
    sessionStorage.setItem(
      BINARY_IMPORT_RESUME_KEY,
      JSON.stringify({ format: 'qif', jobId: id, fileName: 'all.qif', baseCurrency: 'CAD', savedAt: Date.now() }),
    );
    let answer: (job: unknown) => void = () => undefined;
    mockGetQifJob.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    mockParseCsvHeaders.mockRejectedValue(new Error('not a CSV'));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetQifJob).toHaveBeenCalledWith(id));
    await act(async () => {
      const picked = result.current.handleFileSelect(fileEvent([makeFile('bad.csv', 'x')]));
      answer({ ...completedQifJob(null), status: 'running', dataCommitted: false });
      await picked;
    });

    expect(result.current.step).toBe('upload');
    expect(result.current.qif.job).toBeNull();
  });

  it('forgets a full-file QIF whose review was left once another file is picked', async () => {
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true, categoryDefs: [], tagDefs: [],
      accounts: [{ accountName: 'A', accountType: 'CHEQUING', transactionCount: 1, dateRange: { start: '', end: '' } }],
      totalTransactionCount: 1, securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [],
    });
    mockParseCsvHeaders.mockResolvedValue({ headers: ['A'], sampleRows: [], rowCount: 0, columnDateFormats: [null] });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('all.qif', '!Account\n^\n!Account\n^')]));
    });
    expect(result.current.isMultiAccountImport).toBe(true);

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('bank.csv', 'A')]));
    });
    expect(result.current.isMultiAccountImport).toBe(false);
  });

  it('multi-account import is no-op without content', async () => {
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleMultiAccountImport();
    });
    expect(mockImportQifMulti).not.toHaveBeenCalled();
  });

  it('multi-account import handles errors', async () => {
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true, categoryDefs: [], tagDefs: [],
      accounts: [{ accountName: 'A', accountType: 'CHEQUING', transactionCount: 1, dateRange: { start: '', end: '' } }],
      totalTransactionCount: 1, securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [],
    });
    mockImportQifMulti.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('m.qif', '!Account\n^\n!Account\n^')]));
    });
    await act(async () => {
      await result.current.handleMultiAccountImport();
    });
    expect(result.current.isLoading).toBe(false);
  });

  it('multi-account import with errors > 0 shows toast for partial success', async () => {
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true, categoryDefs: [], tagDefs: [],
      accounts: [{ accountName: 'A', accountType: 'CHEQUING', transactionCount: 1, dateRange: { start: '', end: '' } }],
      totalTransactionCount: 1, securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [],
    });
    mockImportQifMulti.mockResolvedValue(completedQifJob(importResult({ imported: 5, errors: 2 })));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('m.qif', '!Account\n^\n!Account\n^')]));
    });
    await act(async () => {
      await result.current.handleMultiAccountImport();
    });
    expect(result.current.importResult?.errors).toBe(2);
  });

  it('detects a Quicken for Mac export from upper-case headers and sends the chosen account types', async () => {
    mockParseQifMulti.mockResolvedValue({
      isMultiAccount: true, categoryDefs: [], tagDefs: [],
      accounts: [
        { accountName: 'Checking', accountType: 'CHEQUING', transactionCount: 1, dateRange: { start: '', end: '' } },
        { accountName: 'Old Wallet', accountType: null, transactionCount: 0, dateRange: { start: '', end: '' } },
      ],
      totalTransactionCount: 1, securities: [], detectedDateFormat: 'MM/DD/YYYY', sampleDates: [],
    });
    mockImportQifMulti.mockResolvedValue(completedQifJob(importResult({ imported: 1 })));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockGetCurrencies).toHaveBeenCalled());

    const content = '!ACCOUNT\r\nNChecking\r\n^\r\n!ACCOUNT\r\nNOld Wallet\r\n^\r\n!TYPE:Bank\r\n';
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('export.qmtf', content)]));
    });
    expect(mockParseQifMulti).toHaveBeenCalledWith(content);
    expect(result.current.step).toBe('multiAccountReview');

    act(() => {
      result.current.handleMultiAccountAccountTypeChange('Old Wallet', 'CASH');
    });
    await act(async () => {
      await result.current.handleMultiAccountImport();
    });
    expect(mockImportQifMulti).toHaveBeenCalledWith(
      expect.objectContaining({
        accountTypes: [{ accountName: 'Old Wallet', accountType: 'CASH' }],
      }),
    );
  });
});

describe('useImportWizard - import more / reset', () => {
  it('handleImportMore resets state to initial', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ categories: [] }));
    mockImportQif.mockResolvedValue(importResult());

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    act(() => result.current.setSelectedAccountId('acc-1'));
    await act(async () => {
      await result.current.handleImport();
    });
    expect(result.current.step).toBe('complete');

    act(() => result.current.handleImportMore());
    expect(result.current.step).toBe('upload');
    expect(result.current.importFiles).toHaveLength(0);
    expect(result.current.importResult).toBeNull();
  });
});

describe('useImportWizard - derived options', () => {
  it('produces categoryOptions from categories', async () => {
    mockGetCategories.mockResolvedValue([
      baseCategory({ id: 'c1', name: 'Food' }),
      baseCategory({ id: 'c2', name: 'Sub', parentId: 'c1' }),
    ]);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.categories).toHaveLength(2));
    expect(result.current.categoryOptions.length).toBeGreaterThan(0);
  });

  it('produces parentCategoryOptions from every level, labelled with the full path', async () => {
    // A three-level QIF category is suggested under its deepest existing
    // level, so a nested category must be selectable as a parent.
    mockGetCategories.mockResolvedValue([
      baseCategory({ id: 'c1', name: 'A' }),
      baseCategory({ id: 'c2', name: 'B', parentId: 'c1' }),
      baseCategory({ id: 'c3', name: 'C', parentId: 'c2' }),
    ]);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.categories).toHaveLength(3));
    expect(result.current.parentCategoryOptions.map(({ value, label }) => ({ value, label }))).toEqual([
      { value: '', label: 'No parent (top-level)' },
      { value: 'c1', label: 'A' },
      { value: 'c2', label: 'A: B' },
      { value: 'c3', label: 'A: B: C' },
    ]);
    expect(result.current.categoryOptions.find(o => o.value === 'c3')?.label).toBe('A: B: C');
  });

  it('getAccountOptions excludes loan/mortgage/brokerage accounts', async () => {
    mockGetAllAccounts.mockResolvedValue([
      baseAccount({ id: 'a1', name: 'Chequing', accountType: 'CHEQUING' }),
      baseAccount({ id: 'a2', name: 'Loan', accountType: 'LOAN' }),
      baseAccount({ id: 'a3', name: 'Mortgage', accountType: 'MORTGAGE' }),
      baseAccount({ id: 'a4', name: 'Brk', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' }),
    ]);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(4));

    const opts = result.current.getAccountOptions();
    const values = opts.map((o) => o.value);
    expect(values).toContain('a1');
    expect(values).not.toContain('a2');
    expect(values).not.toContain('a3');
    expect(values).not.toContain('a4');
  });

  it('getSecurityOptions includes a skip option and all securities', async () => {
    mockGetSecurities.mockResolvedValue([baseSecurity({ id: 's1', symbol: 'A', name: 'Apple' })]);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.securities).toHaveLength(1));
    const opts = result.current.getSecurityOptions();
    expect(opts[0].value).toBe('');
    expect(opts.find((o) => o.value === 's1')).toBeTruthy();
  });

  it('currencyOptions sorts default currency first', async () => {
    mockPrefDefaultCurrency = 'CAD';
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.currencyOptions.length).toBeGreaterThan(0));
    expect(result.current.currencyOptions[0].value).toBe('CAD');
  });

  it('currencyOptions places the default first even when it is the later currency', async () => {
    // USD comes before CAD alphabetically; making CAD the default exercises the
    // comparator branch where the second operand equals the default currency.
    mockPrefDefaultCurrency = 'CAD';
    mockGetCurrencies.mockResolvedValue([
      { code: 'USD', name: 'US Dollar', symbol: '$', decimalPlaces: 2, isActive: true },
      { code: 'CAD', name: 'CA Dollar', symbol: 'CA$', decimalPlaces: 2, isActive: true },
      { code: 'AUD', name: 'AU Dollar', symbol: 'A$', decimalPlaces: 2, isActive: true },
    ]);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.currencyOptions.length).toBe(3));
    expect(result.current.currencyOptions[0].value).toBe('CAD');
    expect(result.current.currencyOptions.slice(1).map((o) => o.value)).toEqual(['AUD', 'USD']);
  });
});

describe('useImportWizard - selectAccount auto-select effect', () => {
  it('auto-selects type-matching compatible account', async () => {
    mockGetAllAccounts.mockResolvedValue([
      baseAccount({ id: 'a1', accountType: 'SAVINGS' }),
      baseAccount({ id: 'a2', accountType: 'CHEQUING' }),
    ]);
    mockParseQif.mockResolvedValue(baseParsedQif({ accountType: 'CHEQUING', categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(2));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('test.qif', 'x')]));
    });
    // matchFilenameToAccount returns 'none' so effect runs and picks type match
    await waitFor(() => {
      expect(result.current.selectedAccountId).toBe('a2');
    });
  });

  it('falls back to first compatible account when no type matches', async () => {
    mockGetAllAccounts.mockResolvedValue([
      baseAccount({ id: 'a1', accountType: 'SAVINGS' }),
    ]);
    mockParseQif.mockResolvedValue(baseParsedQif({ accountType: 'CHEQUING', categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('z.qif', 'x')]));
    });
    await waitFor(() => {
      expect(result.current.selectedAccountId).toBe('a1');
    });
  });

  it('filters compatible accounts for INVESTMENT QIF', async () => {
    mockGetAllAccounts.mockResolvedValue([
      baseAccount({ id: 'a1', accountType: 'CHEQUING' }),
      baseAccount({ id: 'a2', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' }),
    ]);
    mockParseQif.mockResolvedValue(baseParsedQif({ accountType: 'INVESTMENT', categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(2));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('z.qif', 'x')]));
    });
    await waitFor(() => {
      expect(result.current.selectedAccountId).toBe('a2');
    });
  });
});

describe('useImportWizard - mapAccounts effect', () => {
  it('re-matches account mappings when entering mapAccounts step', async () => {
    mockGetAllAccounts.mockResolvedValue([
      baseAccount({ id: 'a1', name: 'Savings Acct' }),
    ]);
    mockParseQif.mockResolvedValue(baseParsedQif({ transferAccounts: ['Savings Acct'], categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });
    // The mapping should already match a1 from buildAccountMappings
    expect(result.current.accountMappings[0].accountId).toBe('a1');

    act(() => result.current.setStep('mapAccounts'));
    await waitFor(() => expect(result.current.step).toBe('mapAccounts'));
  });
});

describe('useImportWizard - mapSecurities bulk lookup effect', () => {
  it('runs bulk lookup when entering mapSecurities step', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockGetSecurities.mockResolvedValue([]);
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['UNKN'], categories: [] }));
    mockLookupSecurity.mockResolvedValue({
      symbol: 'UNKN', name: 'Unknown Co', securityType: 'STOCK', exchange: 'NYSE', currencyCode: 'USD',
    });

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });

    await act(async () => {
      result.current.setStep('mapSecurities');
    });

    await waitFor(() => {
      expect(mockLookupSecurity).toHaveBeenCalled();
    });
  });

  it('handles bulk lookup error gracefully', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockGetSecurities.mockResolvedValue([]);
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: ['UNKN'], categories: [] }));
    mockLookupSecurity.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });

    await act(async () => {
      result.current.setStep('mapSecurities');
    });

    await waitFor(() => {
      expect(mockLookupSecurity).toHaveBeenCalled();
    });
  });

  it('skips bulk lookup when initialLookupDone is already true', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockGetSecurities.mockResolvedValue([]);
    mockParseQif.mockResolvedValue(baseParsedQif({ securities: [], categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.qif', 'x')]));
    });

    act(() => result.current.setStep('mapSecurities'));
    expect(mockLookupSecurity).not.toHaveBeenCalled();
  });
});

describe('useImportWizard - shouldShowMapAccounts', () => {
  it('hides mapAccounts when investment file is part of bulk import', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif({ accountType: 'INVESTMENT', transferAccounts: ['X'], categories: [] }));

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([
        makeFile('a.qif', '1'),
        makeFile('b.qif', '2'),
      ]));
    });
    expect(result.current.shouldShowMapAccounts).toBe(false);
  });
});

describe('useImportWizard - .mny wipe confirmation', () => {
  const mnyPreview = {
    stagedFileId: 'staged-1',
    filename: 'finances.mny',
    sizeBytes: 1024,
    era: 'moneyPlus',
    passwordProtected: false,
    baseCurrency: 'USD',
    accounts: [],
    bills: [],
    counts: {},
    fileCounts: {},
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
  };

  async function uploadMny() {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockMnyParse.mockResolvedValue(mnyPreview);
    mockMnyStart.mockResolvedValue({
      id: 'job-1',
      status: 'running',
      progress: null,
      result: null,
      errorKey: null,
      retryable: false,
      startedAt: null,
      completedAt: null,
    });

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(
        fileEvent([makeFile('finances.mny', 'binary')]),
      );
    });
    return result;
  }

  it('starts the import directly when nothing will be deleted', async () => {
    const result = await uploadMny();

    await act(async () => {
      result.current.handleMnyImportClick();
    });

    expect(result.current.showMnyWipeConfirm).toBe(false);
    expect(mockMnyStart).toHaveBeenCalled();
  });

  it('asks for confirmation instead of starting when the wipe is armed', async () => {
    // PR #192's script deleted everything unconditionally. Arming the option
    // must not be enough on its own to remove a single row.
    const result = await uploadMny();

    act(() => result.current.mny.setOption('wipeExistingData', true));
    await act(async () => {
      result.current.handleMnyImportClick();
    });

    expect(result.current.showMnyWipeConfirm).toBe(true);
    expect(mockMnyStart).not.toHaveBeenCalled();
  });

  it('starts with the confirmed password once the dialog is answered', async () => {
    const result = await uploadMny();

    act(() => result.current.mny.setOption('wipeExistingData', true));
    await act(async () => {
      result.current.handleMnyImportClick();
    });
    await act(async () => {
      await result.current.handleMnyWipeConfirm('hunter2');
    });

    expect(result.current.showMnyWipeConfirm).toBe(false);
    expect(mockMnyStart).toHaveBeenCalledWith(
      'staged-1',
      expect.objectContaining({ wipeExistingData: true }),
      { password: 'hunter2' },
    );
    expect(result.current.step).toBe('mnyImporting');
  });

  it('deletes nothing when the confirmation is cancelled', async () => {
    const result = await uploadMny();

    act(() => result.current.mny.setOption('wipeExistingData', true));
    await act(async () => {
      result.current.handleMnyImportClick();
    });
    act(() => result.current.cancelMnyWipeConfirm());

    expect(result.current.showMnyWipeConfirm).toBe(false);
    expect(mockMnyStart).not.toHaveBeenCalled();
  });
});

describe('useImportWizard - a reload during a .mny import (issue #2975)', () => {
  const JOB_ID = '7f8e2a4c-1b3d-4e5f-9a6b-0c1d2e3f4a5b';
  const runningJob = {
    id: JOB_ID,
    status: 'running',
    progress: { phase: 'transactions', processed: 10, total: 100 },
    result: null,
    errorKey: null,
    retryable: false,
    startedAt: null,
    completedAt: null,
  };
  const mnyPreview = {
    stagedFileId: 'staged-1',
    filename: 'Monize test1.mny',
    sizeBytes: 1024,
    era: 'money2001',
    passwordProtected: false,
    baseCurrency: 'EUR',
    accounts: [],
    bills: [],
    counts: {},
    fileCounts: {},
    missingTables: [],
    missingFields: [],
    warnings: [],
    options: { wipeExistingData: false, accounts: [], bills: [] },
  };

  async function startImport() {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockMnyParse.mockResolvedValue(mnyPreview);
    mockMnyStart.mockResolvedValue(runningJob);
    mockMnyGetJob.mockResolvedValue(runningJob);

    const rendered = renderHook(() => useImportWizard());
    await waitFor(() => expect(rendered.result.current.accounts).toHaveLength(1));
    await act(async () => {
      await rendered.result.current.handleFileSelect(
        fileEvent([makeFile('Monize test1.mny', 'binary')]),
      );
    });
    await act(async () => {
      await rendered.result.current.handleMnyStart();
    });
    return rendered;
  }

  it('remembers the running job and is back on it after a reload', async () => {
    const first = await startImport();
    expect(first.result.current.step).toBe('mnyImporting');
    first.unmount();

    // The reload: a fresh wizard with nothing but the tab's session.
    const { result } = renderHook(() => useImportWizard());

    await waitFor(() => expect(result.current.step).toBe('mnyImporting'));
    expect(mockMnyGetJob).toHaveBeenCalledWith(JOB_ID);
    expect(result.current.binary.job?.id).toBe(JOB_ID);
    expect(result.current.mnyFileName).toBe('Monize test1.mny');
    expect(result.current.binaryBaseCurrency).toBe('EUR');
  });

  it('drops a job the server no longer has, and stays on the upload step', async () => {
    const first = await startImport();
    first.unmount();
    mockMnyGetJob.mockRejectedValue(
      new AxiosError('Not Found', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 404,
      } as never),
    );

    const { result } = renderHook(() => useImportWizard());

    await waitFor(() =>
      expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull(),
    );
    expect(result.current.step).toBe('upload');
  });

  it('keeps the job for the next load when the backend is still unreachable', async () => {
    const first = await startImport();
    first.unmount();
    mockMnyGetJob.mockRejectedValue(new AxiosError('Network Error'));

    const { result } = renderHook(() => useImportWizard());

    await waitFor(() => expect(mockMnyGetJob).toHaveBeenCalled());
    expect(result.current.step).toBe('upload');
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).not.toBeNull();
  });

  it('forgets the job when the user starts over', async () => {
    const { result } = await startImport();
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).not.toBeNull();

    act(() => result.current.handleMnyDone());

    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull();
  });

  it('shows a job that ended once, then forgets it', async () => {
    const first = await startImport();
    first.unmount();
    mockMnyGetJob.mockResolvedValue({
      ...runningJob,
      status: 'failed',
      errorKey: 'mnyJobStalled',
      retryable: true,
    });

    const { result } = renderHook(() => useImportWizard());

    await waitFor(() => expect(result.current.step).toBe('mnyImporting'));
    expect(result.current.binary.job?.status).toBe('failed');
    // Nothing to retry it with after a reload: Start over is the way on.
    expect(result.current.binary.canRetry).toBe(false);
    await waitFor(() =>
      expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull(),
    );
  });

  it('does not take the page back from a file chosen while it was asking', async () => {
    const first = await startImport();
    first.unmount();
    let answer: (job: typeof runningJob) => void = () => undefined;
    mockMnyGetJob.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    mockParseQif.mockResolvedValue(baseParsedQif());

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockMnyGetJob).toHaveBeenCalledWith(JOB_ID));
    await act(async () => {
      await result.current.handleFiles([makeFile('statement.qif', 'data')]);
    });
    expect(result.current.step).toBe('selectAccount');

    await act(async () => {
      answer(runningJob);
    });

    expect(result.current.step).toBe('selectAccount');
    expect(result.current.binary.job).toBeNull();
  });

  it('does not open the importing step when the answer lands while a new file is identified', async () => {
    // Review finding: the answer arriving during file detection, before the
    // binary hooks were reset, moved the wizard to the importing step; a new
    // file that stopped early (two .mny files) left it there with no job.
    const first = await startImport();
    first.unmount();
    let answer: (job: typeof runningJob) => void = () => undefined;
    mockMnyGetJob.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockMnyGetJob).toHaveBeenCalledWith(JOB_ID));
    await act(async () => {
      const picked = result.current.handleFiles([
        makeFile('a.mny', 'binary'),
        makeFile('b.mny', 'binary'),
      ]);
      answer(runningJob);
      await picked;
    });

    expect(result.current.step).toBe('upload');
    expect(result.current.binary.job).toBeNull();
    expect(result.current.binaryBaseCurrency).toBeNull();
  });

  it('leaves nothing polling when the answer lands while a refused file is checked', async () => {
    // Review finding: an unrecognised .xml returns before the binary hooks
    // are reset, so a resume answer landing during detection left the hook
    // holding and polling a job no screen showed.
    const first = await startImport();
    first.unmount();
    let answer: (job: typeof runningJob) => void = () => undefined;
    mockMnyGetJob.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(mockMnyGetJob).toHaveBeenCalledWith(JOB_ID));
    await act(async () => {
      const picked = result.current.handleFiles([
        makeFile('notes.xml', '<notes><note>hello</note></notes>'),
      ]);
      answer(runningJob);
      await picked;
    });

    expect(result.current.step).toBe('upload');
    expect(result.current.binary.job).toBeNull();
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull();
  });
});

describe('useImportWizard - handleFiles (Web Share Target hand-off)', () => {
  // The OS hands over `File` objects with no input element behind them, so the
  // wizard's entry point takes files rather than a change event. Everything
  // after this point is identical to a file the user picked.
  it('drives the wizard from a bare File array', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif());

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFiles([makeFile('shared.qif', 'data')]);
    });

    expect(mockParseQif).toHaveBeenCalled();
    expect(result.current.step).toBe('selectAccount');
    expect(result.current.importFiles).toHaveLength(1);
    expect(result.current.importFiles[0].fileName).toBe('shared.qif');
  });

  it('detects a shared CSV by extension, as the picker path does', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date', 'Amount'], sampleRows: [], rowCount: 0, columnDateFormats: [null, null] });
    mockAutoMatchCsvColumns.mockReturnValue({});
    mockLooksLikeInvestmentCsv.mockReturnValue(false);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFiles([makeFile('january.csv', 'Date,Amount')]);
    });

    expect(result.current.step).toBe('csvColumnMapping');
    expect(result.current.fileType).toBe('csv');
  });

  it('is a no-op for an empty hand-off', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFiles([]);
    });

    expect(mockParseQif).not.toHaveBeenCalled();
    expect(result.current.step).toBe('upload');
  });

  // The change handler is now a thin adapter, so both doors must behave the
  // same: a defect fixed in one would otherwise survive in the other.
  it('is what the file input\'s change handler delegates to', async () => {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockParseQif.mockResolvedValue(baseParsedQif());

    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('picked.qif', 'data')]));
    });
    const viaInput = result.current.importFiles.map((f) => f.fileName);

    await act(async () => {
      await result.current.handleFiles([makeFile('picked.qif', 'data')]);
    });

    expect(result.current.importFiles.map((f) => f.fileName)).toEqual(viaInput);
  });
});

describe('useImportWizard - KMyMoney files', () => {
  const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
  beforeEach(() => toastErrorSpy.mockClear());
  const kmyPreview = {
    stagedFileId: 'staged-kmy',
    filename: 'budget.kmy',
    sizeBytes: 1024,
    era: 'unknown',
    passwordProtected: false,
    baseCurrency: 'USD',
    accounts: [],
    bills: [],
    counts: {},
    fileCounts: {},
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

  async function renderWizard() {
    mockGetAllAccounts.mockResolvedValue([baseAccount()]);
    mockKmyParse.mockResolvedValue(kmyPreview);
    mockKmyStart.mockResolvedValue({
      id: 'job-k', status: 'running', progress: null, result: null,
      errorKey: null, retryable: false, startedAt: null, completedAt: null,
    });
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    return result;
  }

  const KMY_XML = '<?xml version="1.0"?>\n<!DOCTYPE KMYMONEY-FILE>\n<KMYMONEY-FILE></KMYMONEY-FILE>';
  const OFX_SGML = 'OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1></BANKMSGSRSV1></OFX>';
  const OFX_XML = '<?xml version="1.0"?>\n<?OFX OFXHEADER="200" VERSION="220"?>\n<OFX><BANKMSGSRSV1/></OFX>';
  const bytesFile = (name: string, bytes: number[]) => new File([new Uint8Array(bytes)], name);

  it.each([
    ['budget.kmy', 'binary'],
    ['BUDGET.KMY', 'binary'],
    ['budget.xml', KMY_XML],
    ['budget.anon.xml', KMY_XML],
    ['BUDGET.XML', KMY_XML],
  ])(
    'routes %s to the KMyMoney importer, not the Money or text paths',
    async (name, content) => {
      const result = await renderWizard();

      await act(async () => {
        await result.current.handleFileSelect(fileEvent([makeFile(name, content)]));
      });

      expect(mockKmyParse).toHaveBeenCalledTimes(1);
      expect(mockMnyParse).not.toHaveBeenCalled();
      expect(mockParseQif).not.toHaveBeenCalled();
      expect(result.current.binaryFormat.id).toBe('kmy');
      expect(result.current.binary).toBe(result.current.kmy);
      expect(result.current.step).toBe('mnyReview');
      expect(result.current.fileType).toBe('kmy');
    },
  );

  describe('an .xml file is routed by its contents', () => {
    it('sends a gzip file saved as .xml to the KMyMoney importer, which decides', async () => {
      const result = await renderWizard();

      await act(async () => {
        await result.current.handleFiles([bytesFile('budget.xml', [0x1f, 0x8b, 0x08, 0x00])]);
      });

      expect(mockKmyParse).toHaveBeenCalledTimes(1);
      expect(result.current.fileType).toBe('kmy');
    });

    it.each([
      ['an OFX 1.x SGML document', OFX_SGML],
      ['an OFX 2.x XML document', OFX_XML],
    ])('sends %s saved as .xml down the OFX path, as an .ofx file would go', async (_label, content) => {
      const result = await renderWizard();
      mockParseOfx.mockResolvedValue(parsedOfx());

      await act(async () => {
        await result.current.handleFiles([makeFile('statement.xml', content)]);
      });

      expect(mockParseOfx).toHaveBeenCalledWith(content);
      expect(mockKmyParse).not.toHaveBeenCalled();
      expect(mockMnyParse).not.toHaveBeenCalled();
      expect(result.current.fileType).toBe('ofx');
      expect(result.current.importFiles[0].fileType).toBe('ofx');
      expect(result.current.step).toBe('selectAccount');
    });

    it('takes several OFX statements saved as .xml together, without the KMyMoney one-file refusal', async () => {
      const result = await renderWizard();
      mockParseOfx.mockResolvedValue(parsedOfx());

      await act(async () => {
        await result.current.handleFiles([makeFile('a.xml', OFX_XML), makeFile('b.ofx', OFX_SGML)]);
      });

      expect(mockParseOfx).toHaveBeenCalledTimes(2);
      expect(toastErrorSpy).not.toHaveBeenCalled();
      expect(result.current.importFiles).toHaveLength(2);
    });

    it('refuses an .xml that is neither, naming it, with no fallback to QIF', async () => {
      const result = await renderWizard();

      await act(async () => {
        await result.current.handleFiles([
          makeFile('logo.xml', '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'),
        ]);
      });

      expect(toastErrorSpy).toHaveBeenCalledWith(
        expect.stringMatching(/neither a KMyMoney file nor an OFX file.*logo\.xml/),
      );
      expect(mockParseQif).not.toHaveBeenCalled();
      expect(mockParseOfx).not.toHaveBeenCalled();
      expect(mockKmyParse).not.toHaveBeenCalled();
      expect(result.current.step).toBe('upload');
      expect(result.current.isLoading).toBe(false);
    });

    it('refuses an empty .xml', async () => {
      const result = await renderWizard();

      await act(async () => {
        await result.current.handleFiles([makeFile('empty.xml', '')]);
      });

      expect(toastErrorSpy).toHaveBeenCalledWith(expect.stringContaining('empty.xml'));
      expect(mockKmyParse).not.toHaveBeenCalled();
    });

    it('refuses the whole drop when one of several .xml files is unrecognised', async () => {
      const result = await renderWizard();
      mockParseOfx.mockResolvedValue(parsedOfx());

      await act(async () => {
        await result.current.handleFiles([makeFile('a.xml', OFX_XML), makeFile('b.xml', '<x/>')]);
      });

      expect(toastErrorSpy).toHaveBeenCalledWith(expect.stringContaining('b.xml'));
      expect(mockParseOfx).not.toHaveBeenCalled();
    });

    it('mixes by what the contents are: a KMyMoney .xml with an .ofx file is a mixed drop', async () => {
      const result = await renderWizard();

      await act(async () => {
        await result.current.handleFiles([makeFile('a.xml', KMY_XML), makeFile('b.ofx', OFX_SGML)]);
      });

      expect(toastErrorSpy).toHaveBeenCalledWith(expect.stringContaining('same type'));
      expect(mockKmyParse).not.toHaveBeenCalled();
      expect(mockParseOfx).not.toHaveBeenCalled();
    });

    it('keeps the one-file refusal for two KMyMoney .xml files', async () => {
      const result = await renderWizard();

      await act(async () => {
        await result.current.handleFiles([makeFile('a.xml', KMY_XML), makeFile('b.xml', KMY_XML)]);
      });

      expect(toastErrorSpy).toHaveBeenCalledWith(expect.stringContaining('one KMyMoney file at a time'));
      expect(mockKmyParse).not.toHaveBeenCalled();
    });
  });

  describe('switching between a Money and a KMyMoney file in one session', () => {
    const refusal = Object.assign(new Error('refused'), {
      response: { status: 400, data: { errorCode: 'kmyEncryptedFile', message: 'That KMyMoney file is encrypted.' } },
    });

    it('does not show the refused .kmy error on the .mny that follows', async () => {
      const result = await renderWizard();
      mockKmyParse.mockRejectedValueOnce(refusal);
      mockMnyParse.mockResolvedValue({ ...kmyPreview, filename: 'a.mny', sourceFormat: undefined });

      await act(async () => {
        await result.current.handleFiles([makeFile('a.kmy', 'x')]);
      });
      expect(result.current.kmy.uploadError).not.toBeNull();
      expect(result.current.step).toBe('upload');

      await act(async () => {
        await result.current.handleFiles([makeFile('a.mny', 'x')]);
      });

      expect(result.current.binaryFormat.id).toBe('mny');
      expect(result.current.binary.uploadError).toBeNull();
      expect(result.current.kmy.uploadError).toBeNull();
      expect(result.current.step).toBe('mnyReview');
    });

    it('does not leave the refused .kmy error behind a CSV or OFX file chosen next', async () => {
      const result = await renderWizard();
      mockKmyParse.mockRejectedValueOnce(refusal);
      mockParseOfx.mockResolvedValue(parsedOfx());

      await act(async () => {
        await result.current.handleFiles([makeFile('a.kmy', 'x')]);
      });
      await act(async () => {
        await result.current.handleFiles([makeFile('a.ofx', OFX_SGML)]);
      });

      expect(result.current.kmy.uploadError).toBeNull();
    });

    it('drops the staged Money upload when a KMyMoney file replaces it', async () => {
      const result = await renderWizard();
      mockMnyParse.mockResolvedValue({ ...kmyPreview, stagedFileId: 'staged-mny', filename: 'a.mny' });

      await act(async () => {
        await result.current.handleFiles([makeFile('a.mny', 'x')]);
      });
      await act(async () => {
        await result.current.handleFiles([makeFile('a.kmy', 'x')]);
      });

      expect(mockMnyDiscard).toHaveBeenCalledWith('staged-mny');
      expect(result.current.binaryFormat.id).toBe('kmy');
      expect(result.current.mny.preview).toBeNull();
    });

    it('drops the staged file when the review is abandoned with Back', async () => {
      const result = await renderWizard();
      await act(async () => {
        await result.current.handleFiles([makeFile('a.kmy', 'x')]);
      });

      await act(async () => result.current.handleMnyDone());

      expect(mockKmyDiscard).toHaveBeenCalledWith('staged-kmy');
    });
  });

  it('keeps a .mny on the Money importer', async () => {
    mockMnyParse.mockResolvedValue({ ...kmyPreview, filename: 'a.mny' });
    const result = await renderWizard();

    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('a.mny', 'binary')]));
    });

    expect(mockMnyParse).toHaveBeenCalledTimes(1);
    expect(mockKmyParse).not.toHaveBeenCalled();
    expect(result.current.binaryFormat.id).toBe('mny');
    expect(result.current.binary).toBe(result.current.mny);
  });

  it('refuses several KMyMoney files with the one-file toast', async () => {
    const result = await renderWizard();

    await act(async () => {
      await result.current.handleFileSelect(
        fileEvent([makeFile('a.kmy', 'x'), makeFile('b.kmy', 'x')]),
      );
    });

    expect(toastErrorSpy).toHaveBeenCalledWith(
      'Import one KMyMoney file at a time: a .kmy file holds a whole profile.',
    );
    expect(mockKmyParse).not.toHaveBeenCalled();
    expect(result.current.step).toBe('upload');
  });

  it('does not mix a KMyMoney file with a Money file', async () => {
    const result = await renderWizard();

    await act(async () => {
      await result.current.handleFileSelect(
        fileEvent([makeFile('a.kmy', 'x'), makeFile('b.mny', 'x')]),
      );
    });

    expect(mockKmyParse).not.toHaveBeenCalled();
    expect(mockMnyParse).not.toHaveBeenCalled();
  });

  it('starts the import on the KMyMoney client and moves to the progress step', async () => {
    const result = await renderWizard();
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('budget.kmy', 'x')]));
    });

    await act(async () => {
      result.current.handleMnyImportClick();
    });

    expect(mockKmyStart).toHaveBeenCalledWith('staged-kmy', expect.anything(), undefined);
    expect(mockMnyStart).not.toHaveBeenCalled();
    expect(result.current.step).toBe('mnyImporting');
  });

  it('resets both hooks when the wizard is started over', async () => {
    const result = await renderWizard();
    await act(async () => {
      await result.current.handleFileSelect(fileEvent([makeFile('budget.kmy', 'x')]));
    });
    expect(result.current.kmy.preview).not.toBeNull();

    act(() => result.current.handleMnyDone());

    expect(result.current.kmy.preview).toBeNull();
    expect(result.current.step).toBe('upload');
  });
});

describe('useImportWizard - OFX statements and their accounts', () => {
  const remembered = (overrides: any = {}) => ({
    id: 'source-1',
    sourceKey: 'key-1',
    accountMasked: '**** 1111',
    accountId: 'acc-1',
    accountName: 'Chequing',
    status: 'ok',
    ...overrides,
  });
  const accounts = () => [
    baseAccount({ id: 'acc-1', name: 'Chequing', currencyCode: 'CAD' }),
    baseAccount({ id: 'acc-2', name: 'US Savings', currencyCode: 'USD' }),
  ];

  const open = async (parsed: any, fileName = 'chequing.ofx') => {
    mockGetAllAccounts.mockResolvedValue(accounts());
    mockParseOfx.mockResolvedValue(parsed);
    const { result } = renderHook(() => useImportWizard());
    await waitFor(() => expect(result.current.accounts).toHaveLength(2));
    await act(async () => {
      await result.current.handleFiles([makeFile(fileName, 'OFX')]);
    });
    return result;
  };

  it('sends no statement anywhere when the accounts arrive after the file', async () => {
    // The upload step takes no file this early; this is what holds if one gets in.
    mockSearchParamsGet = (key) => (key === 'accountId' ? 'acc-1' : null);
    let arrive: (list: unknown[]) => void = () => undefined;
    mockGetAllAccounts.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    mockParseOfx.mockResolvedValue(parsedOfx([{}, { sourceKey: 'key-2' }]));
    const { result } = renderHook(() => useImportWizard());
    await act(async () => {
      await result.current.handleFiles([makeFile('chequing.ofx', 'OFX')]);
    });
    await act(async () => arrive(accounts()));
    await waitFor(() => expect(result.current.dataLoaded).toBe(true));
    expect(result.current.importFiles.map((f) => f.selectedAccountId)).toEqual(['', '']);
  });

  it('does not guess an account from the file name or its type', async () => {
    const result = await open(parsedOfx());
    expect(result.current.step).toBe('selectAccount');
    expect(result.current.selectedAccountId).toBe('');
  });

  it('preselects the remembered account', async () => {
    const result = await open(parsedOfx([{}], { rememberedSources: [remembered()] }));
    expect(result.current.selectedAccountId).toBe('acc-1');
  });

  it('forgets what an OFX file left out when another kind of file is picked', async () => {
    const result = await open(
      parsedOfx([{}], { investmentStatements: 1, rememberedSources: [remembered()] }),
    );
    expect(result.current.ofxLeftOut).toEqual({ empty: 0, investment: 1 });
    mockParseCsvHeaders.mockResolvedValue({ headers: ['Date'], sampleRows: [], rowCount: 0, columnDateFormats: [null] });
    await act(async () => {
      await result.current.handleFiles([makeFile('a.csv', 'Date')]);
    });
    expect(result.current.ofxLeftOut).toEqual({ empty: 0, investment: 0 });
    expect(result.current.rememberedSources).toEqual([]);
  });

  it('imports each statement of a file on its own, into its own account', async () => {
    const result = await open(
      parsedOfx([
        {},
        { sourceKey: 'key-2', accountMasked: '**** 2222', currencyCode: 'USD' },
        { sourceKey: 'key-3', transactionCount: 0 },
      ]),
    );
    expect(result.current.importFiles.map((f) => f.fileName)).toEqual([
      'chequing.ofx, statement 1 (**** 1111)',
      'chequing.ofx, statement 2 (**** 2222)',
    ]);
    expect(result.current.ofxLeftOut).toEqual({ empty: 1, investment: 0 });

    act(() => result.current.setFileAccountId(0, 'acc-1'));
    act(() => result.current.setFileAccountId(1, 'acc-2'));
    act(() => result.current.updateOfxStatement(1, { rememberAccount: false }));
    mockImportOfx.mockResolvedValue(importResult());
    await act(async () => {
      await result.current.handleImport();
    });

    const sent = mockImportOfx.mock.calls.map(([body]) => body);
    expect(sent[0]).toMatchObject({ statementIndex: 0, accountId: 'acc-1', rememberAccount: true });
    expect(sent[1]).toMatchObject({ statementIndex: 1, accountId: 'acc-2' });
    expect(sent[1]).not.toHaveProperty('rememberAccount');
    expect(mockFindOfxDuplicates.mock.calls.map(([body]: any[]) => body.statementIndex)).toEqual([0, 1]);
  });

  it('sends what was confirmed, and drops it when the account changes', async () => {
    const result = await open(parsedOfx());
    act(() => result.current.setSelectedAccountId('acc-2'));
    act(() => result.current.updateOfxStatement(0, { confirmedCurrency: true, confirmedShared: true }));
    expect(result.current.importFiles[0].ofx).toMatchObject({ confirmedCurrency: true, confirmedShared: true });

    mockImportOfx.mockResolvedValue(importResult());
    await act(async () => {
      await result.current.handleImport();
    });
    expect(mockImportOfx.mock.calls[0][0]).toMatchObject({
      confirmCurrencyMismatch: true,
      confirmSharedAccount: true,
    });

    act(() => result.current.setSelectedAccountId('acc-1'));
    expect(result.current.importFiles[0].ofx).toMatchObject({ confirmedCurrency: false, confirmedShared: false });
  });

  it('forgets a remembered account and does not remember it again by itself', async () => {
    const result = await open(parsedOfx([{}], { rememberedSources: [remembered()] }));
    mockForgetSourceAccount.mockResolvedValue(undefined);
    await act(async () => {
      await result.current.forgetSourceAccount(result.current.rememberedSources[0]);
    });
    expect(mockForgetSourceAccount).toHaveBeenCalledWith('source-1');
    expect(result.current.rememberedSources).toEqual([]);
    expect(result.current.importFiles[0].ofx?.rememberAccount).toBe(false);
  });

  it('keeps the remembered account when forgetting it failed', async () => {
    const result = await open(parsedOfx([{}], { rememberedSources: [remembered()] }));
    mockForgetSourceAccount.mockRejectedValue(new Error('down'));
    await act(async () => {
      await result.current.forgetSourceAccount(result.current.rememberedSources[0]);
    });
    expect(result.current.rememberedSources).toHaveLength(1);
    expect(toast.error).toHaveBeenCalled();
  });

  describe('started from an account', () => {
    beforeEach(() => {
      mockSearchParamsGet = (key) => (key === 'accountId' ? 'acc-1' : null);
    });

    it('goes past the account step when nothing has to be asked', async () => {
      const result = await open(parsedOfx());
      expect(result.current.selectedAccountId).toBe('acc-1');
      expect(result.current.step).toBe('review');
    });

    it.each([
      ['the currency differs', parsedOfx([{ currencyCode: 'USD' }])],
      ['another account is remembered', parsedOfx([{}], { rememberedSources: [remembered({ accountId: 'acc-2' })] })],
      ['the account is another bank account\'s', parsedOfx([{}], { rememberedSources: [remembered({ sourceKey: 'key-9' })] })],
      ['part of the file is left out', parsedOfx([{}], { investmentStatements: 1 })],
    ])('keeps the account but stops at the account step when %s', async (_why, parsed) => {
      const result = await open(parsed);
      expect(result.current.selectedAccountId).toBe('acc-1');
      expect(result.current.step).toBe('selectAccount');
    });

    it('does not send every statement of a file to it', async () => {
      const result = await open(parsedOfx([{}, { sourceKey: 'key-2' }]));
      expect(result.current.importFiles.map((f) => f.selectedAccountId)).toEqual(['', '']);
    });
  });
});
