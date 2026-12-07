import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/render';
import { BudgetWizardAnalysis } from './BudgetWizardAnalysis';
import type { WizardState } from './BudgetWizard';

// Mock budgets API
const mockGenerate = vi.fn();
vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    generate: (...args: any[]) => mockGenerate(...args),
  },
}));

const mockCategoriesGetAll = vi.fn();
vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: (...args: any[]) => mockCategoriesGetAll(...args),
  },
}));

const mockAccountsGetAll = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: any[]) => mockAccountsGetAll(...args),
  },
}));

vi.mock('@/hooks/useFinancialToday', () => ({
  useFinancialToday: () => '2026-02-15',
}));

const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { error: (...args: any[]) => mockToastError(...args) },
}));

// Mock errors
vi.mock('@/lib/errors', () => ({
  getErrorMessage: vi.fn((_e: any, fallback: string) => fallback),
}));

describe('BudgetWizardAnalysis', () => {
  const defaultState: WizardState = {
    analysisMonths: 6,
    profile: 'ON_TRACK',
    strategy: 'FIXED',
    analysisResult: null,
    analysisSkipped: false,
    selectedCategories: new Map(),
    selectedTransfers: new Map(),
    selectedIncomeTransfers: new Map(),
    buckets: [],
    bucketsPresetApplied: false,
    budgetName: 'Test Budget',
    budgetType: 'MONTHLY',
    periodStart: '2026-02-01',
    currencyCode: 'USD',
    baseIncome: null,
    incomeLinked: false,
    defaultRolloverType: 'NONE',
    alertWarnPercent: 80,
    alertCriticalPercent: 95,
    excludedAccountIds: [],
    transfersInAsIncome: false,
    isSubmitting: false,
  };

  const mockUpdateState = vi.fn();
  const mockOnAnalysisComplete = vi.fn();
  const mockOnNext = vi.fn();
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders strategy selection cards', () => {
    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    expect(screen.getByTestId('strategy-FIXED')).toBeInTheDocument();
    expect(screen.getByTestId('strategy-ROLLOVER')).toBeInTheDocument();
    expect(screen.getByTestId('strategy-ZERO_BASED')).toBeInTheDocument();
    expect(screen.getByTestId('strategy-FIFTY_THIRTY_TWENTY')).toBeInTheDocument();
    expect(screen.getByTestId('strategy-BUCKET')).toBeInTheDocument();
  });

  it('renders analysis period options', () => {
    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    expect(screen.getByText('3 months')).toBeInTheDocument();
    expect(screen.getByText('6 months')).toBeInTheDocument();
    expect(screen.getByText('12 months')).toBeInTheDocument();
  });

  it('renders profile options', () => {
    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    expect(screen.getByText('Comfortable')).toBeInTheDocument();
    expect(screen.getByText('On Track')).toBeInTheDocument();
    expect(screen.getByText('Aggressive')).toBeInTheDocument();
  });

  it('updates strategy when card is clicked', () => {
    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    fireEvent.click(screen.getByTestId('strategy-ROLLOVER'));
    expect(mockUpdateState).toHaveBeenCalledWith({ strategy: 'ROLLOVER' });
  });

  it('updates analysis period when clicked', () => {
    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    fireEvent.click(screen.getByText('3 months'));
    expect(mockUpdateState).toHaveBeenCalledWith({ analysisMonths: 3 });
  });

  it('updates profile when clicked', () => {
    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    fireEvent.click(screen.getByText('Aggressive'));
    expect(mockUpdateState).toHaveBeenCalledWith({ profile: 'AGGRESSIVE' });
  });

  it('calls generate API and advances on analyze click', async () => {
    const mockResult = {
      categories: [{ categoryId: 'cat-1', categoryName: 'Groceries', isIncome: false, suggested: 500 }],
      incomeTransfers: [],
      estimatedMonthlyIncome: 5000,
      totalBudgeted: 500,
      projectedMonthlySavings: 4500,
      analysisWindow: { startDate: '2025-08-01', endDate: '2026-02-01', months: 6 },
    };
    mockGenerate.mockResolvedValue(mockResult);

    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    fireEvent.click(screen.getByText('Analyze My Spending'));

    await waitFor(() => {
      expect(mockGenerate).toHaveBeenCalledWith({
        analysisMonths: 6,
        strategy: 'FIXED',
        profile: 'ON_TRACK',
      });
      expect(mockOnAnalysisComplete).toHaveBeenCalledWith(mockResult);
      expect(mockOnNext).toHaveBeenCalled();
    });
  });

  it('calls onCancel when cancel button is clicked', () => {
    render(
      <BudgetWizardAnalysis
        state={defaultState}
        updateState={mockUpdateState}
        onAnalysisComplete={mockOnAnalysisComplete}
        onNext={mockOnNext}
        onCancel={mockOnCancel}
      />,
    );

    fireEvent.click(screen.getByText('Cancel'));
    expect(mockOnCancel).toHaveBeenCalled();
  });

  describe('skipping the analysis (issue #2911)', () => {
    const renderStep = (state: WizardState = defaultState) =>
      render(
        <BudgetWizardAnalysis
          state={state}
          updateState={mockUpdateState}
          onAnalysisComplete={mockOnAnalysisComplete}
          onNext={mockOnNext}
          onCancel={mockOnCancel}
        />,
      );

    it('lists every category and account without analyzing, then advances', async () => {
      mockCategoriesGetAll.mockResolvedValue([
        { id: 'cat-1', name: 'Groceries', parentId: null, categoryType: 'expense' },
        { id: 'cat-2', name: 'Salary', parentId: null, categoryType: 'income' },
      ]);
      mockAccountsGetAll.mockResolvedValue([
        { id: 'acc-1', name: 'Savings', accountType: 'SAVINGS', accountSubType: null, isClosed: false },
      ]);

      renderStep();
      fireEvent.click(screen.getByRole('button', { name: 'Skip Analysis' }));

      await waitFor(() => {
        expect(mockOnAnalysisComplete).toHaveBeenCalledTimes(1);
        expect(mockOnNext).toHaveBeenCalled();
      });
      expect(mockGenerate).not.toHaveBeenCalled();
      const [result, options] = mockOnAnalysisComplete.mock.calls[0];
      expect(options).toEqual({ skipped: true });
      expect(result.categories.map((c: any) => c.categoryId)).toEqual(['cat-1', 'cat-2']);
      expect(result.transfers.map((tr: any) => tr.accountId)).toEqual(['acc-1']);
      expect(result.analysisWindow).toEqual({ startDate: '2026-02-15', endDate: '2026-02-15', months: 0 });
    });

    it('stays on the step and says so when the lists cannot be loaded', async () => {
      mockCategoriesGetAll.mockRejectedValue(new Error('network'));
      mockAccountsGetAll.mockResolvedValue([]);

      renderStep();
      fireEvent.click(screen.getByRole('button', { name: 'Skip Analysis' }));

      await waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith('Failed to load your categories and accounts');
      });
      expect(mockOnAnalysisComplete).not.toHaveBeenCalled();
      expect(mockOnNext).not.toHaveBeenCalled();
    });

    it('needs a strategy, as the analysis does', () => {
      renderStep({ ...defaultState, strategy: null });
      expect(screen.getByRole('button', { name: 'Skip Analysis' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Analyze My Spending' })).toBeDisabled();
    });
  });
});
