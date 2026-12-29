import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { SelectAccountStep } from './SelectAccountStep';
import { nativeSelectOf } from '@/test/icon-select';

describe('SelectAccountStep', () => {
  const defaultProps = {
    importFiles: [],
    isBulkImport: false,
    fileName: 'test.qif',
    parsedData: {
      transactions: [{ date: '2024-01-01', amount: -50, payee: 'Test', memo: '', category: '', number: '' }],
      investmentTransactions: [],
      qifType: 'Bank' as const,
      // `qifType` really is 'Bank' (a QIF file-type marker); `accountType` is
      // the AccountType union and has no such member, so the copied value made
      // `formatAccountType` look up `common.accountTypes.Bank` and render the
      // key. Nothing failed, because the assertion below only checks the label.
      accountType: 'CHEQUING',
      accountName: '',
      transactionCount: 1,
      dateRange: { start: '2024-01-01', end: '2024-01-31' },
      categories: [],
      securities: [],
      transferAccounts: [],
      detectedDateFormat: 'YYYY-MM-DD' as const,
      sampleDates: [],
    },
    accounts: [],
    selectedAccountId: '',
    setSelectedAccountId: vi.fn(),
    setFileAccountId: vi.fn(),
    showCreateAccount: false,
    setShowCreateAccount: vi.fn(),
    creatingForFileIndex: -1,
    setCreatingForFileIndex: vi.fn(),
    newAccountName: '',
    setNewAccountName: vi.fn(),
    newAccountType: 'CHEQUING',
    setNewAccountType: vi.fn(),
    newAccountCurrency: 'CAD',
    setNewAccountCurrency: vi.fn(),
    defaultCurrency: 'CAD',
    isCreatingAccount: false,
    handleCreateAccount: vi.fn(),
    accountTypeOptions: [{ value: 'CHEQUING', label: 'Chequing' }],
    currencyOptions: [{ value: 'CAD', label: 'CAD' }],
    categoryMappings: { length: 0 },
    securityMappings: { length: 0 },
    shouldShowMapAccounts: false,
    setStep: vi.fn(),
    ofx: {
      rememberedSources: [],
      leftOut: { empty: 0, investment: 0 },
      onChange: vi.fn(),
      onForget: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // --- Single file mode (non-bulk) ---

  it('renders the select account heading', () => {
    render(<SelectAccountStep {...defaultProps} />);
    expect(screen.getByText('Select Destination Account')).toBeInTheDocument();
  });

  it('shows file info', () => {
    render(<SelectAccountStep {...defaultProps} />);
    expect(screen.getByText(/test\.qif/)).toBeInTheDocument();
  });

  it('shows transaction count from parsed data', () => {
    render(<SelectAccountStep {...defaultProps} />);
    expect(screen.getByText(/Transactions:/)).toBeInTheDocument();
  });

  it('shows date range from parsed data', () => {
    render(<SelectAccountStep {...defaultProps} />);
    expect(screen.getByText(/Date Range:/)).toBeInTheDocument();
    expect(screen.getByText(/2024-01-01/)).toBeInTheDocument();
  });

  it('shows detected type from parsed data', () => {
    render(<SelectAccountStep {...defaultProps} />);
    expect(screen.getByText(/Detected Type:/)).toBeInTheDocument();
  });

  it('shows Back button', () => {
    render(<SelectAccountStep {...defaultProps} />);
    const backButton = screen.getByRole('button', { name: /Back/i });
    expect(backButton).toBeInTheDocument();
  });

  it('shows create new account button', () => {
    render(<SelectAccountStep {...defaultProps} />);
    expect(screen.getByText('+ Create new account')).toBeInTheDocument();
  });

  it('Back button navigates to upload step', () => {
    render(<SelectAccountStep {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('upload');
  });

  it('disables Next button when no account is selected', () => {
    render(<SelectAccountStep {...defaultProps} />);
    const nextButton = screen.getByRole('button', { name: /Next/i });
    expect(nextButton).toBeDisabled();
  });

  it('enables Next button when account is selected', () => {
    render(<SelectAccountStep {...defaultProps} selectedAccountId="acc-1" />);
    const nextButton = screen.getByRole('button', { name: /Next/i });
    expect(nextButton).not.toBeDisabled();
  });

  it('Next navigates to review when no category/security/account mappings', () => {
    render(<SelectAccountStep {...defaultProps} selectedAccountId="acc-1" />);
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('review');
  });

  it('Next navigates to mapCategories when categoryMappings exist', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        selectedAccountId="acc-1"
        categoryMappings={{ length: 3 }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('mapCategories');
  });

  it('Next navigates to mapSecurities when securityMappings exist but no categories', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        selectedAccountId="acc-1"
        securityMappings={{ length: 2 }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('mapSecurities');
  });

  it('Next navigates to mapAccounts when shouldShowMapAccounts and no categories/securities', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        selectedAccountId="acc-1"
        shouldShowMapAccounts={true}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('mapAccounts');
  });

  it('shows investment notice for INVESTMENT type', () => {
    const investmentParsedData = {
      ...defaultProps.parsedData,
      accountType: 'INVESTMENT',
    };
    render(<SelectAccountStep {...defaultProps} parsedData={investmentParsedData} />);
    expect(screen.getByText(/investment transactions/i)).toBeInTheDocument();
  });

  it('filters compatible accounts for non-investment files', () => {
    const accounts = [
      { id: 'acc-1', name: 'Chequing', accountType: 'CHEQUING', accountSubType: null },
      { id: 'acc-2', name: 'Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' },
    ] as any[];
    render(<SelectAccountStep {...defaultProps} accounts={accounts} />);
    // Only non-brokerage accounts should appear in the select. Match the whole
    // option label rather than /Chequing/: the fixture's own account type now
    // resolves to "Chequing" in the Detected Type line too, and a loose pattern
    // matched that instead of the option. Assert the brokerage's ABSENCE as
    // well -- that is the claim this test makes, and nothing checked it.
    expect(screen.getByText('Chequing (Chequing)')).toBeInTheDocument();
    expect(screen.queryByText(/Brokerage/)).not.toBeInTheDocument();
  });

  it('clicking create new account button calls setShowCreateAccount', () => {
    render(<SelectAccountStep {...defaultProps} />);
    fireEvent.click(screen.getByText('+ Create new account'));
    expect(defaultProps.setShowCreateAccount).toHaveBeenCalledWith(true);
    expect(defaultProps.setCreatingForFileIndex).toHaveBeenCalledWith(0);
  });

  it('shows create account form when showCreateAccount and creatingForFileIndex match', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="My Account"
      />
    );
    expect(screen.getByText('Create New Account')).toBeInTheDocument();
    expect(screen.getByDisplayValue('My Account')).toBeInTheDocument();
  });

  it('Create button is disabled when isCreatingAccount is true', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="My Account"
        isCreatingAccount={true}
      />
    );
    expect(screen.getByText('Creating...')).toBeInTheDocument();
  });

  it('Create button is disabled when newAccountName is empty', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName=""
      />
    );
    const createButton = screen.getByRole('button', { name: /Create$/i });
    expect(createButton).toBeDisabled();
  });

  it('calls handleCreateAccount when create button is clicked', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="My Account"
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }));
    expect(defaultProps.handleCreateAccount).toHaveBeenCalledWith(0);
  });

  it('Cancel button hides create account form', () => {
    render(
      <SelectAccountStep
        {...defaultProps}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="My Account"
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(defaultProps.setShowCreateAccount).toHaveBeenCalledWith(false);
    expect(defaultProps.setCreatingForFileIndex).toHaveBeenCalledWith(-1);
    expect(defaultProps.setNewAccountName).toHaveBeenCalledWith('');
  });

  // --- Bulk import mode ---

  it('renders bulk import heading when isBulkImport', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    expect(screen.getByText('Select Destination Accounts')).toBeInTheDocument();
  });

  it('renders all import files in bulk mode', () => {
    const importFiles = [
      {
        fileName: 'checking.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 10 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
      {
        fileName: 'savings.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 3 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    expect(screen.getByText('checking.qif')).toBeInTheDocument();
    expect(screen.getByText('savings.qif')).toBeInTheDocument();
    expect(screen.getByText(/10 transactions/)).toBeInTheDocument();
    // "3 transactions" may appear in both the file row and total summary; just verify it exists
    expect(screen.getAllByText(/3 transactions/).length).toBeGreaterThan(0);
  });

  it('shows total file and transaction count in bulk mode', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 7 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
      {
        fileName: 'file2.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 3 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    expect(screen.getByText(/2 files/)).toBeInTheDocument();
    expect(screen.getByText(/10 transactions/)).toBeInTheDocument();
  });

  it('disables Next in bulk mode when not all files have accounts', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    const nextButton = screen.getByRole('button', { name: /Next/i });
    expect(nextButton).toBeDisabled();
  });

  it('enables Next in bulk mode when all files have accounts', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'exact' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    const nextButton = screen.getByRole('button', { name: /Next/i });
    expect(nextButton).not.toBeDisabled();
  });

  it('applies green border for high confidence match in bulk mode', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'exact' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    const fileRow = screen.getByText('file1.qif').closest('div[class*="border"]');
    expect(fileRow?.className).toContain('border-green');
  });

  it('applies amber border for low confidence match in bulk mode', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'partial' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    const fileRow = screen.getByText('file1.qif').closest('div[class*="border"]');
    expect(fileRow?.className).toContain('border-amber');
  });

  it('shows create new button per file in bulk mode', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    expect(screen.getByText('+ Create new')).toBeInTheDocument();
  });

  it('shows inline create form when creatingForFileIndex matches in bulk mode', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="New Acct"
      />
    );
    expect(screen.getByDisplayValue('New Acct')).toBeInTheDocument();
  });

  it('shows investment label in bulk mode for investment files', () => {
    const importFiles = [
      {
        fileName: 'portfolio.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, accountType: 'INVESTMENT', transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    expect(screen.getByText(/Investment/)).toBeInTheDocument();
  });

  it('changing the per-file account select calls setFileAccountId with index', () => {
    const accounts = [
      { id: 'acc-1', name: 'Chequing', accountType: 'CHEQUING', accountSubType: null },
    ] as any[];
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        accounts={accounts}
      />
    );
    const select = nativeSelectOf(screen.getByRole('combobox'));
    fireEvent.change(select, { target: { value: 'acc-1' } });
    expect(defaultProps.setFileAccountId).toHaveBeenCalledWith(0, 'acc-1');
  });

  it('clicking "+ Create new" in bulk mode primes the create form for that file', () => {
    const importFiles = [
      {
        fileName: 'savings.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, accountType: 'SAVINGS', transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    fireEvent.click(screen.getByText('+ Create new'));
    expect(defaultProps.setCreatingForFileIndex).toHaveBeenCalledWith(0);
    expect(defaultProps.setShowCreateAccount).toHaveBeenCalledWith(true);
    expect(defaultProps.setNewAccountType).toHaveBeenCalledWith('SAVINGS');
    // filename has its extension stripped for the suggested account name
    expect(defaultProps.setNewAccountName).toHaveBeenCalledWith('savings');
  });

  it('typing in the bulk create form fields invokes the setters', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="Draft"
      />
    );
    fireEvent.change(screen.getByDisplayValue('Draft'), { target: { value: 'Renamed' } });
    expect(defaultProps.setNewAccountName).toHaveBeenCalledWith('Renamed');

    fireEvent.change(screen.getByDisplayValue('Chequing'), { target: { value: 'CHEQUING' } });
    expect(defaultProps.setNewAccountType).toHaveBeenCalledWith('CHEQUING');

    fireEvent.change(screen.getByDisplayValue('CAD'), { target: { value: 'CAD' } });
    expect(defaultProps.setNewAccountCurrency).toHaveBeenCalledWith('CAD');
  });

  it('bulk create form Create button calls handleCreateAccount with the file index', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="New Acct"
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }));
    expect(defaultProps.handleCreateAccount).toHaveBeenCalledWith(0);
  });

  it('bulk create form Cancel button resets create state', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="New Acct"
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(defaultProps.setCreatingForFileIndex).toHaveBeenCalledWith(-1);
    expect(defaultProps.setShowCreateAccount).toHaveBeenCalledWith(false);
    expect(defaultProps.setNewAccountName).toHaveBeenCalledWith('');
  });

  it('bulk create form shows "Creating..." while an account is being created', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: '',
        matchConfidence: 'none' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        showCreateAccount={true}
        creatingForFileIndex={0}
        newAccountName="New Acct"
        isCreatingAccount={true}
      />
    );
    expect(screen.getByText('Creating...')).toBeInTheDocument();
  });

  it('bulk Back button navigates to upload step', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'exact' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('upload');
  });

  it('bulk Next navigates to review when no mappings exist', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'exact' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('review');
  });

  it('bulk Next navigates to mapCategories when categoryMappings exist', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'exact' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        categoryMappings={{ length: 2 }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('mapCategories');
  });

  it('bulk Next navigates to mapSecurities when only securityMappings exist', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'exact' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        securityMappings={{ length: 1 }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('mapSecurities');
  });

  it('bulk Next navigates to mapAccounts when only shouldShowMapAccounts is set', () => {
    const importFiles = [
      {
        fileName: 'file1.qif',
        fileContent: '',
        fileType: 'qif' as const,
        parsedData: { ...defaultProps.parsedData, transactionCount: 5 },
        selectedAccountId: 'acc-1',
        matchConfidence: 'exact' as const,
      },
    ];
    render(
      <SelectAccountStep
        {...defaultProps}
        isBulkImport={true}
        importFiles={importFiles}
        shouldShowMapAccounts={true}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(defaultProps.setStep).toHaveBeenCalledWith('mapAccounts');
  });

  // --- OFX statements (docs/specs/ofx-statement-accounts.md) ---

  describe('OFX statements', () => {
    const accounts = [
      { id: 'cad', name: 'Chequing', accountType: 'CHEQUING', currencyCode: 'CAD' },
      { id: 'usd', name: 'US Savings', accountType: 'SAVINGS', currencyCode: 'USD' },
    ] as any[];
    const statement = (overrides: any = {}, ofx: any = {}) => ({
      fileName: 'bank.qfx',
      fileContent: 'OFX',
      fileType: 'ofx' as const,
      parsedData: defaultProps.parsedData,
      selectedAccountId: '',
      matchConfidence: 'none' as const,
      ...overrides,
      ofx: {
        statementIndex: 0,
        institution: 'First Bank',
        accountMasked: '**** 1111',
        sourceKey: 'key-1',
        currencyCode: 'CAD',
        rememberAccount: true,
        confirmedCurrency: false,
        confirmedShared: false,
        ...ofx,
      },
    });
    const show = (files: any[], ofx: any = {}, props: any = {}) =>
      render(
        <SelectAccountStep
          {...defaultProps}
          accounts={accounts}
          importFiles={files}
          isBulkImport={files.length > 1}
          selectedAccountId={files[0].selectedAccountId}
          ofx={{ ...defaultProps.ofx, ...ofx }}
          {...props}
        />,
      );
    const next = () => screen.getByRole('button', { name: 'Next' });

    it('shows whose account the statement is, and asks for an account instead of guessing', () => {
      show([statement()]);
      expect(screen.getByText('First Bank')).toBeInTheDocument();
      expect(screen.getByText('**** 1111')).toBeInTheDocument();
      expect(nativeSelectOf(screen.getByLabelText('Import into account')).value).toBe('');
      expect(screen.getAllByText('Choose an account').length).toBeGreaterThan(0);
      expect(next()).toBeDisabled();
    });

    it('holds a statement in another currency until that is confirmed', () => {
      const onChange = vi.fn();
      const { unmount } = show([statement({ selectedAccountId: 'usd' })], { onChange });
      expect(screen.getByText(/This statement is in CAD, but US Savings is in USD/)).toBeInTheDocument();
      expect(next()).toBeDisabled();
      fireEvent.click(screen.getByLabelText(/The currency in the file is wrong/));
      expect(onChange).toHaveBeenCalledWith(0, { confirmedCurrency: true });
      unmount();

      show([statement({ selectedAccountId: 'usd' }, { confirmedCurrency: true })]);
      expect(next()).toBeEnabled();
    });

    it('holds two bank accounts sent to one account until that is confirmed', () => {
      const files = (confirmedShared: boolean) => [
        statement({ selectedAccountId: 'cad', fileName: 'one' }),
        statement({ selectedAccountId: 'cad', fileName: 'two' }, { sourceKey: 'key-2', confirmedShared }),
      ];
      const { unmount } = show(files(false));
      expect(screen.getByText('one goes to Chequing too.')).toBeInTheDocument();
      expect(next()).toBeDisabled();
      unmount();
      show(files(true));
      expect(next()).toBeEnabled();
    });

    it('names the other bank account an account is remembered for', () => {
      show([statement({ selectedAccountId: 'cad' })], {
        rememberedSources: [
          { id: 's', sourceKey: 'key-9', accountMasked: '**** 9999', accountId: 'cad', accountName: 'Chequing', status: 'ok' },
        ],
      });
      expect(screen.getByText('Statements from another bank account, **** 9999, already go to Chequing.')).toBeInTheDocument();
      expect(next()).toBeDisabled();
    });

    it('says where a remembered account came from, and forgets it', () => {
      const onForget = vi.fn();
      const source = { id: 's', sourceKey: 'key-1', accountMasked: '**** 1111', accountId: 'cad', accountName: 'Chequing', status: 'ok' as const };
      show([statement({ selectedAccountId: 'cad' })], { rememberedSources: [source], onForget });
      expect(screen.getByText(/earlier statements from \*{4} 1111 went here/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Forget the account remembered for **** 1111' }));
      expect(onForget).toHaveBeenCalledWith(source);
      expect(next()).toBeEnabled();
    });

    it.each([
      ['closed', 'gone', {}, /which is closed/],
      ['unavailable', 'gone', {}, /can no longer be used/],
      ['ok', 'usd', {}, /which is not in CAD/],
      ['ok', 'cad', { currencyCode: 'USD', sourceKey: 'key-1' }, /which is not in USD/],
    ])('says why a remembered account is not offered (%s, %s)', (status, accountId, ofx, message) => {
      show([statement({}, ofx)], {
        rememberedSources: [
          { id: 's', sourceKey: 'key-1', accountMasked: '**** 1111', accountId, accountName: 'Old', status },
        ],
      });
      expect(screen.getByText(message)).toBeInTheDocument();
    });

    it('says a chosen account is not the remembered one', () => {
      show([statement({ selectedAccountId: 'cad' })], {
        rememberedSources: [
          { id: 's', sourceKey: 'key-1', accountMasked: '**** 1111', accountId: 'cad2', accountName: 'Joint', status: 'ok' },
        ],
      }, { accounts: [...accounts, { ...accounts[0], id: 'cad2', name: 'Joint' }] });
      expect(screen.getByText('Earlier statements from **** 1111 went to Joint, not Chequing.')).toBeInTheDocument();
      expect(next()).toBeEnabled();
    });

    it('says what a statement without an account or a currency cannot do', () => {
      show([statement({ selectedAccountId: 'cad' }, { accountMasked: null, sourceKey: null, currencyCode: null })]);
      expect(screen.getAllByText('not given in the file', { exact: false })).toHaveLength(2);
      expect(screen.getByText(/cannot remember the account/)).toBeInTheDocument();
      expect(screen.getByText(/does not say which currency/)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Remember this account/)).toBeNull();
      expect(next()).toBeEnabled();
    });

    it('lets the person not remember the account', () => {
      const onChange = vi.fn();
      show([statement({ selectedAccountId: 'cad' })], { onChange });
      fireEvent.click(screen.getByLabelText('Remember this account for statements from **** 1111'));
      expect(onChange).toHaveBeenCalledWith(0, { rememberAccount: false });
    });

    it('tells two accounts of one bank number apart by their type', () => {
      const typed = (accountType: string) => ({ parsedData: { ...defaultProps.parsedData, accountType } });
      show([statement(typed('CHEQUING')), statement(typed('SAVINGS'), { sourceKey: 'key-2' })]);
      const types = screen.getAllByText('Detected Type:', { exact: false }).map((e) => e.parentElement?.textContent);
      expect(types).toEqual([expect.stringMatching(/Chequing/), expect.stringMatching(/Savings/)]);
    });

    it('counts the statements that are left out', () => {
      show([statement()], { leftOut: { empty: 1, investment: 2 } });
      expect(screen.getByText('1 statement has no transactions and is left out.')).toBeInTheDocument();
      expect(screen.getByText(/2 investment statements are left out/)).toBeInTheDocument();
    });

    it("starts a new account from the bank's name and the statement's currency", () => {
      show([statement({}, { currencyCode: 'CAD' })]);
      fireEvent.click(screen.getByText('+ Create new account'));
      expect(defaultProps.setNewAccountName).toHaveBeenCalledWith('First Bank 1111');
      expect(defaultProps.setNewAccountCurrency).toHaveBeenCalledWith('CAD');
    });

    it('starts a new account in the default currency when the statement names none', () => {
      // The form still holds the currency of the statement it was last opened for.
      show([statement({}, { currencyCode: null })], {}, {
        newAccountCurrency: 'USD',
        currencyOptions: [{ value: 'CAD', label: 'CAD' }, { value: 'USD', label: 'USD' }],
      });
      fireEvent.click(screen.getByText('+ Create new account'));
      expect(defaultProps.setNewAccountCurrency).toHaveBeenLastCalledWith('CAD');
    });
  });
});
