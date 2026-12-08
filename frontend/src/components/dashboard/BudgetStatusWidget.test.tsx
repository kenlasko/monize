import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/render';
import { BudgetStatusWidget } from './BudgetStatusWidget';
import type { DashboardBudgetSummary } from '@/types/budget';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (amount: number) => `$${amount.toFixed(2)}`,
    }),
  };
});
const mockGetDashboardSummary = vi.fn();
vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    getDashboardSummary: (...args: any[]) => mockGetDashboardSummary(...args),
  },
}));

const mockSummary: DashboardBudgetSummary = {
  budgetId: 'budget-123',
  budgetName: 'February Budget',
  totalBudgeted: 3000,
  totalSpent: 1800,
  remaining: 1200,
  percentUsed: 60,
  safeDailySpend: 85.71,
  daysRemaining: 14,
  topCategories: [
    { categoryName: 'Groceries', budgeted: 600, spent: 550, remaining: 50, percentUsed: 91.67 },
    { categoryName: 'Dining Out', budgeted: 400, spent: 450, remaining: -50, percentUsed: 112.5 },
    { categoryName: 'Transport', budgeted: 200, spent: 80, remaining: 120, percentUsed: 40 },
  ],
};

describe('BudgetStatusWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDashboardSummary.mockResolvedValue(mockSummary);
  });

  it.each([[-50, '0%'], [150, '100%']])('bounds the total and category bars at %s while retaining the percent', async (percentUsed, width) => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      percentUsed,
      topCategories: [{ ...mockSummary.topCategories[0], percentUsed }],
    });
    const { container } = render(<BudgetStatusWidget isLoading={false} />);
    expect(await screen.findAllByText(`${percentUsed}%`)).toHaveLength(2);
    const bars = container.querySelectorAll<HTMLElement>('[style*="width:"]');
    expect(Array.from(bars, (bar) => bar.style.width)).toEqual([width, width]);
  });

  it('names the float line in the reader\'s language, ranked or incomplete', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      topCategories: [
        { categoryName: 'Float (server)', isFloat: true, budgeted: 1000, spent: 780, remaining: 220, percentUsed: 78 },
      ],
      incompleteCategories: [
        { budgetCategoryId: 'bc-x', categoryName: 'Groceries', budgeted: 600, knownSpent: 20, missingRatePairs: ['QQQ->USD'] },
      ],
    });
    render(<BudgetStatusWidget isLoading={false} />);

    expect(await screen.findByText('Float')).toBeInTheDocument();
    expect(screen.queryByText('Float (server)')).not.toBeInTheDocument();
    expect(screen.getByText('Groceries')).toBeInTheDocument();
  });

  it('shows an unknown total, the missing pair and the known part, never a complete percent', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      totalSpent: null,
      remaining: null,
      percentUsed: null,
      safeDailySpend: null,
      knownTotalSpent: 20,
      valuationComplete: false,
      missingRatePairs: ['QQQ->USD'],
      topCategories: [],
      incompleteCategories: [
        { categoryName: 'Groceries', budgeted: 1000, knownSpent: 20, missingRatePairs: ['QQQ->USD'] },
      ],
    });
    render(<BudgetStatusWidget isLoading={false} />);
    const note = await screen.findByTestId('budget-partial-note');
    expect(note).toHaveTextContent('QQQ->USD');
    expect(note).toHaveTextContent('$20.00');
    expect(screen.queryByText('2%')).not.toBeInTheDocument();
    expect(screen.getByTestId('budget-incomplete-categories')).toHaveTextContent('Groceries');
    expect(screen.getAllByTestId('unknown-amount').length).toBeGreaterThanOrEqual(3);
  });

  it('shows an unknown budget and percent but the known spent when the budget derives from income with no rate', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      totalSpent: 1800,
      knownTotalSpent: 1800,
      remaining: null,
      percentUsed: null,
      safeDailySpend: null,
      budgetedComplete: false,
      budgetedMissingRatePairs: ['JPY->CAD'],
    });
    render(<BudgetStatusWidget isLoading={false} />);
    const note = await screen.findByTestId('budget-partial-note');
    expect(note).toHaveTextContent('JPY->CAD');
    expect(screen.getByText(/\$1800\.00/)).toBeInTheDocument();
    expect(screen.queryByText('$3000.00')).not.toBeInTheDocument();
    expect(screen.queryByText('60%')).not.toBeInTheDocument();
  });

  it('clears the failure when the next load succeeds', async () => {
    mockGetDashboardSummary.mockRejectedValueOnce(new Error('500'));
    const { rerender } = render(<BudgetStatusWidget isLoading={false} />);
    expect(await screen.findByText(/Couldn't load your budget status/)).toBeInTheDocument();

    rerender(<BudgetStatusWidget isLoading={true} />);
    rerender(<BudgetStatusWidget isLoading={false} />);

    expect(await screen.findByText('View full budget')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't load your budget status/)).not.toBeInTheDocument();
  });

  it('shows loading skeleton when parent is loading', () => {
    render(<BudgetStatusWidget isLoading={true} />);

    expect(screen.getByText('Budget Status')).toBeInTheDocument();
    expect(document.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('does not fetch data while parent is loading', () => {
    render(<BudgetStatusWidget isLoading={true} />);

    expect(mockGetDashboardSummary).not.toHaveBeenCalled();
  });

  it('shows loading skeleton while fetching data', () => {
    // Never resolve to keep it in loading state
    mockGetDashboardSummary.mockReturnValue(new Promise(() => {}));

    render(<BudgetStatusWidget isLoading={false} />);

    expect(document.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('shows "No active budget found" when API returns null', async () => {
    mockGetDashboardSummary.mockResolvedValue(null);

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(
        screen.getByText('No active budget found. Create a budget to track your spending.'),
      ).toBeInTheDocument();
    });
  });

  it('says the summary failed to load, not that there is no budget, on API error', async () => {
    mockGetDashboardSummary.mockRejectedValue(new Error('Network error'));

    render(<BudgetStatusWidget isLoading={false} />);

    expect(await screen.findByText(/Couldn't load your budget status/)).toBeInTheDocument();
    expect(screen.queryByText(/No active budget found/)).not.toBeInTheDocument();
    expect(screen.queryByText('Create Budget')).not.toBeInTheDocument();
  });

  it('renders budget summary with correct percentages', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('60%')).toBeInTheDocument();
    });

    expect(screen.getByText('$1800.00 / $3000.00')).toBeInTheDocument();
  });

  it('renders safe daily spend callout', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('Safe to spend today')).toBeInTheDocument();
    });

    expect(screen.getByText('$85.71')).toBeInTheDocument();
  });

  it('renders top 3 categories with progress bars', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('Top Categories')).toBeInTheDocument();
    });

    expect(screen.getByText('Groceries')).toBeInTheDocument();
    expect(screen.getByText('Dining Out')).toBeInTheDocument();
    expect(screen.getByText('Transport')).toBeInTheDocument();

    expect(screen.getByText('92%')).toBeInTheDocument();
    expect(screen.getByText('113%')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
  });

  it('applies red color for categories over 100%', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('113%')).toBeInTheDocument();
    });

    const overBudgetPercent = screen.getByText('113%');
    expect(overBudgetPercent.className).toContain('text-red');
  });

  it('applies amber color for categories between 80% and 100%', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('92%')).toBeInTheDocument();
    });

    const warningPercent = screen.getByText('92%');
    expect(warningPercent.className).toContain('text-amber');
  });

  it('applies green color for categories below 80%', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('40%')).toBeInTheDocument();
    });

    const safePercent = screen.getByText('40%');
    expect(safePercent.className).toContain('text-emerald');
  });

  it('applies correct color to the overall percentage text', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('60%')).toBeInTheDocument();
    });

    const overallPercent = screen.getByText('60%');
    expect(overallPercent.className).toContain('text-emerald');
  });

  it('applies red color to overall percentage when over 100%', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      percentUsed: 115,
    });

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('115%')).toBeInTheDocument();
    });

    const overallPercent = screen.getByText('115%');
    expect(overallPercent.className).toContain('text-red');
  });

  it('applies amber color to overall percentage when between 80% and 100%', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      percentUsed: 85,
    });

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('85%')).toBeInTheDocument();
    });

    const overallPercent = screen.getByText('85%');
    expect(overallPercent.className).toContain('text-amber');
  });

  it('navigates to budget detail page when title is clicked', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('60%')).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: 'Budget Status' })).toHaveAttribute(
      'href',
      '/budgets/budget-123',
    );
  });

  it('navigates to budget detail page when "View full budget" is clicked', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('View full budget')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('View full budget'));

    expect(mockPush).toHaveBeenCalledWith('/budgets/budget-123');
  });

  it('navigates to budgets page when "Create Budget" is clicked (no budget)', async () => {
    mockGetDashboardSummary.mockResolvedValue(null);

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('Create Budget')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Create Budget'));

    expect(mockPush).toHaveBeenCalledWith('/budgets');
  });

  it('links the title to the budgets page in the loading state', () => {
    render(<BudgetStatusWidget isLoading={true} />);

    expect(screen.getByRole('link', { name: 'Budget Status' })).toHaveAttribute(
      'href',
      '/budgets',
    );
  });

  it('navigates to budgets page when title is clicked in empty state', async () => {
    mockGetDashboardSummary.mockResolvedValue(null);

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(
        screen.getByText('No active budget found. Create a budget to track your spending.'),
      ).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: 'Budget Status' })).toHaveAttribute(
      'href',
      '/budgets',
    );
  });

  it('shows days remaining', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('14 days left')).toBeInTheDocument();
    });
  });

  it('shows 1 day remaining correctly', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      daysRemaining: 1,
    });

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('1 days left')).toBeInTheDocument();
    });
  });

  it('renders progress bar with correct width', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('60%')).toBeInTheDocument();
    });

    const progressBars = document.querySelectorAll('.rounded-full.h-2');
    const innerBar = Array.from(progressBars).find(
      (el) => (el as HTMLElement).style.width === '60%',
    );
    expect(innerBar).toBeTruthy();
  });

  it('clamps progress bar width to 100% when over budget', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      percentUsed: 150,
    });

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('150%')).toBeInTheDocument();
    });

    const progressBars = document.querySelectorAll('.rounded-full.h-2');
    const innerBar = Array.from(progressBars).find(
      (el) => (el as HTMLElement).style.width === '100%',
    );
    expect(innerBar).toBeTruthy();
  });

  it('applies red progress bar color when over 100%', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      percentUsed: 110,
    });

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('110%')).toBeInTheDocument();
    });

    const progressBars = document.querySelectorAll('.rounded-full.h-2.transition-all');
    const redBar = Array.from(progressBars).find((el) =>
      el.className.includes('bg-red-500'),
    );
    expect(redBar).toBeTruthy();
  });

  it('applies amber progress bar color when between 80% and 100%', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      percentUsed: 90,
    });

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('90%')).toBeInTheDocument();
    });

    const progressBars = document.querySelectorAll('.rounded-full.h-2.transition-all');
    const amberBar = Array.from(progressBars).find((el) =>
      el.className.includes('bg-amber-500'),
    );
    expect(amberBar).toBeTruthy();
  });

  it('applies green progress bar color when below 80%', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('60%')).toBeInTheDocument();
    });

    const progressBars = document.querySelectorAll('.rounded-full.h-2.transition-all');
    const greenBar = Array.from(progressBars).find((el) =>
      el.className.includes('bg-emerald-500'),
    );
    expect(greenBar).toBeTruthy();
  });

  it('does not render Top Categories section when no categories', async () => {
    mockGetDashboardSummary.mockResolvedValue({
      ...mockSummary,
      topCategories: [],
    });

    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('60%')).toBeInTheDocument();
    });

    expect(screen.queryByText('Top Categories')).not.toBeInTheDocument();
  });

  it('fetches data after parent loading completes', async () => {
    const { rerender } = render(<BudgetStatusWidget isLoading={true} />);

    expect(mockGetDashboardSummary).not.toHaveBeenCalled();

    rerender(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(mockGetDashboardSummary).toHaveBeenCalledTimes(1);
    });
  });

  it('renders category progress bars with correct colors', async () => {
    render(<BudgetStatusWidget isLoading={false} />);

    await waitFor(() => {
      expect(screen.getByText('Groceries')).toBeInTheDocument();
    });

    const categoryBars = document.querySelectorAll('.rounded-full.h-1\\.5');
    const barClasses = Array.from(categoryBars).map((el) => el.className);

    // Groceries (91.67%) should have amber bar
    const amberBars = barClasses.filter((c) => c.includes('bg-amber-400'));
    expect(amberBars.length).toBeGreaterThanOrEqual(1);

    // Dining Out (112.5%) should have red bar
    const redBars = barClasses.filter((c) => c.includes('bg-red-400'));
    expect(redBars.length).toBeGreaterThanOrEqual(1);

    // Transport (40%) should have green bar
    const greenBars = barClasses.filter((c) => c.includes('bg-emerald-400'));
    expect(greenBars.length).toBeGreaterThanOrEqual(1);
  });
});
