import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { BudgetDashboard } from './BudgetDashboard';
import type { BudgetSummary, BudgetVelocity, Budget } from '@/types/budget';

// Mock child components
const capturedPeriod: { bills?: number | null; heatmap?: string } = {};

vi.mock('./BudgetSummaryCards', () => ({
  BudgetSummaryCards: (props: any) => (
    <div data-testid="summary-cards">
      <span data-testid="total-budgeted">{props.totalBudgeted}</span>
      <span data-testid="total-spent">{String(props.totalSpent)}</span>
      <span data-testid="partial-reason">{props.partialReason}</span>
    </div>
  ),
}));

vi.mock('./BudgetHealthGauge', () => ({
  BudgetHealthGauge: ({ score }: { score: number | null }) => (
    <div data-testid="health-gauge">{String(score)}</div>
  ),
}));

vi.mock('./BudgetVelocityWidget', () => ({
  BudgetVelocityWidget: () => <div data-testid="velocity-widget" />,
}));

let capturedCategoryListProps: any = {};
vi.mock('./BudgetCategoryList', () => ({
  BudgetCategoryList: (props: any) => {
    capturedCategoryListProps = props;
    return <div data-testid="category-list" />;
  },
}));

vi.mock('./BudgetFlexGroupCard', () => ({
  BudgetFlexGroupCard: () => <div data-testid="flex-group-card" />,
}));

vi.mock('./BudgetUpcomingBills', () => ({
  BudgetUpcomingBills: (props: { velocity: BudgetVelocity }) => {
    capturedPeriod.bills = props.velocity.totalUpcomingBills;
    return <div data-testid="upcoming-bills" />;
  },
}));

vi.mock('./BudgetHeatmap', () => ({
  BudgetHeatmap: (props: { periodStart: string; periodEnd: string }) => {
    capturedPeriod.heatmap = `${props.periodStart}..${props.periodEnd}`;
    return <div data-testid="heatmap" />;
  },
}));

vi.mock('./BudgetBucketSummary', () => ({
  BudgetBucketSummary: ({ status }: { status: { state: string } }) => (
    <div data-testid="bucket-summary" data-state={status.state} />
  ),
}));

vi.mock('./BudgetTrendChart', () => ({
  BudgetTrendChart: () => <div data-testid="trend-chart" />,
}));

const mockBudget: Budget = {
  id: 'budget-1',
  userId: 'user-1',
  name: 'February 2026',
  description: null,
  budgetType: 'MONTHLY',
  periodStart: '2025-09-01',
  periodEnd: null,
  baseIncome: 6000,
  incomeLinked: false,
  strategy: 'FIXED',
  isActive: true,
  currencyCode: 'USD',
  config: {},
  categories: [],
  createdAt: '2026-02-01',
  updatedAt: '2026-02-01',
};

const mockSummary: BudgetSummary = {
  budget: mockBudget,
  totalBudgeted: 5200,
  totalSpent: 3100,
  totalIncome: 6000,
  remaining: 2100,
  percentUsed: 59.62,
  incomeLinked: false,
  actualIncome: null,
  outsideTransferIncome: 0,
  categoryIncome: 6000,
  transferFunding: 0,
  periodStart: '2026-02-01',
  periodEnd: '2026-02-28',
  categoryBreakdown: [
    {
      budgetCategoryId: 'bc-1',
      categoryId: 'cat-1',
      categoryName: 'Groceries',
      budgeted: 600,
      spent: 420,
      remaining: 180,
      percentUsed: 70,
      isIncome: false,
      isTransfer: false,
      percentage: null,
    },
  ],
};

const mockVelocity: BudgetVelocity = {
  dailyBurnRate: 155,
  projectedTotal: 4650,
  budgetTotal: 5200,
  projectedVariance: -550,
  safeDailySpend: 124,
  daysElapsed: 13,
  daysRemaining: 15,
  totalDays: 28,
  currentSpent: 2015,
  paceStatus: 'under',
  upcomingBills: [],
  totalUpcomingBills: 0,
  knownUpcomingBillsSubtotal: 0,
  upcomingBillsComplete: true,
  upcomingBillsMissingRates: [],
  trulyAvailable: 0,
};

const mockFormat = (amount: number) => `$${amount.toFixed(2)}`;

describe('BudgetDashboard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-15T12:00:00Z'));
    capturedCategoryListProps = {};
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('draws the widgets over the summary period, not the budget start', () => {
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
        formatCurrency={mockFormat}
      />,
    );
    expect(capturedPeriod.heatmap).toBe('2026-02-01..2026-02-28');
  });

  it('names the float line in the reader\'s language and shows where it went', () => {
    const floatRow = {
      budgetCategoryId: 'bc-float',
      categoryId: null,
      categoryName: 'Float (server)',
      isFloat: true,
      budgeted: 1000,
      spent: 780,
      remaining: 220,
      percentUsed: 78,
      isIncome: false,
      isTransfer: false,
      percentage: null,
      floatBreakdown: [{ categoryId: 'cat-rest', categoryName: 'Restaurants', spent: 780 }],
      floatSkippedInflows: 0,
    };
    const onFloatCategoryClick = vi.fn();
    render(
      <BudgetDashboard
        summary={{ ...mockSummary, categoryBreakdown: [...mockSummary.categoryBreakdown, floatRow] }}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
        formatCurrency={mockFormat}
        onFloatCategoryClick={onFloatCategoryClick}
      />,
    );

    const names = capturedCategoryListProps.categories.map((c: { categoryName: string }) => c.categoryName);
    expect(names).toEqual(['Groceries', 'Float']);
    fireEvent.click(screen.getByText('Restaurants'));
    expect(onFloatCategoryClick).toHaveBeenCalledWith('cat-rest');
  });

  it('shows no float breakdown on a budget without a float', () => {
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
        formatCurrency={mockFormat}
      />,
    );

    expect(screen.queryByText('Where the Float Went')).not.toBeInTheDocument();
  });

  it("hands the server's velocity to the upcoming-bills panel", () => {
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={{ ...mockVelocity, totalUpcomingBills: 42 }}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
        formatCurrency={mockFormat}
      />,
    );
    expect(capturedPeriod.bills).toBe(42);
  });

  it('renders all dashboard widgets', () => {
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
      formatCurrency={mockFormat}
      />,
    );

    expect(screen.getByTestId('summary-cards')).toBeInTheDocument();
    expect(screen.getByTestId('health-gauge')).toBeInTheDocument();
    expect(screen.getByTestId('velocity-widget')).toBeInTheDocument();
    expect(screen.getByTestId('category-list')).toBeInTheDocument();
    expect(screen.getByTestId('flex-group-card')).toBeInTheDocument();
    expect(screen.getByTestId('upcoming-bills')).toBeInTheDocument();
    expect(screen.getByTestId('heatmap')).toBeInTheDocument();
    expect(screen.getByTestId('trend-chart')).toBeInTheDocument();
  });

  it('passes correct budget total to summary cards', () => {
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
      formatCurrency={mockFormat}
      />,
    );

    expect(screen.getByTestId('total-budgeted')).toHaveTextContent('5200');
  });

  it('shows the totals as partial and names the missing pair, never as a complete figure', () => {
    render(
      <BudgetDashboard
        summary={{
          ...mockSummary,
          totalSpent: null,
          remaining: null,
          percentUsed: null,
          knownTotalSpent: 20,
          valuationComplete: false,
          missingRatePairs: ['QQQ->USD'],
        }}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={null}
        displayCurrency="USD"
        formatCurrency={mockFormat}
      />,
    );
    // The cards stay; the unknown figures are theirs to draw as unknown.
    expect(screen.getByTestId('total-budgeted')).toHaveTextContent('5200');
    expect(screen.getByTestId('total-spent')).toHaveTextContent('null');
    expect(screen.getByTestId('partial-reason')).toHaveTextContent('QQQ->USD');
    expect(screen.getByTestId('health-gauge')).toHaveTextContent('null');
  });

  it('notes the estimated amounts the transfer actuals include', () => {
    render(
      <BudgetDashboard
        summary={{ ...mockSummary, provisionalCount: 1 }}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
        formatCurrency={mockFormat}
      />,
    );
    expect(screen.getByTestId('provisional-data-notice')).toHaveTextContent(
      '1 amount in these figures is an estimate',
    );
  });

  it.each([[0], [undefined]])('notes nothing at a provisional count of %s', (provisionalCount) => {
    render(
      <BudgetDashboard
        summary={{ ...mockSummary, provisionalCount }}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
        formatCurrency={mockFormat}
      />,
    );
    expect(screen.queryByTestId('provisional-data-notice')).not.toBeInTheDocument();
  });

  it('passes health score to gauge', () => {
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={92}
        displayCurrency="USD"
      formatCurrency={mockFormat}
      />,
    );

    expect(screen.getByTestId('health-gauge')).toHaveTextContent('92');
  });

  it('passes onCategoryClick to BudgetCategoryList', () => {
    const mockOnCategoryClick = vi.fn();

    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
      formatCurrency={mockFormat}
        onCategoryClick={mockOnCategoryClick}
      />,
    );

    expect(capturedCategoryListProps.onCategoryClick).toBe(mockOnCategoryClick);
  });

  it('does not pass onCategoryClick when not provided', () => {
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        healthScore={85}
        displayCurrency="USD"
      formatCurrency={mockFormat}
      />,
    );

    expect(capturedCategoryListProps.onCategoryClick).toBeUndefined();
  });

  it('renders the bucket card only for a Bucket budget', () => {
    const props = {
      velocity: mockVelocity,
      dailySpending: [],
      trendData: [],
      healthScore: 85,
      displayCurrency: 'USD',
      formatCurrency: mockFormat,
    };
    const { rerender } = render(
      <BudgetDashboard
        {...props}
        summary={{ ...mockSummary, budget: { ...mockBudget, strategy: 'BUCKET' } }}
        bucketStatus={{ state: 'error' }}
      />,
    );
    expect(screen.getByTestId('bucket-summary')).toHaveAttribute('data-state', 'error');

    for (const strategy of ['FIXED', 'ZERO_BASED', 'FIFTY_THIRTY_TWENTY'] as const) {
      rerender(
        <BudgetDashboard
          {...props}
          summary={{ ...mockSummary, budget: { ...mockBudget, strategy } }}
        />,
      );
      expect(screen.queryByTestId('bucket-summary')).toBeNull();
    }
  });

  it('says a failed daily-spending or trend read failed, and retries, rather than drawing empty widgets', () => {
    const onRetry = vi.fn();
    render(
      <BudgetDashboard
        summary={mockSummary}
        velocity={mockVelocity}
        dailySpending={[]}
        trendData={[]}
        dailyFailed
        trendFailed
        onRetry={onRetry}
        healthScore={85}
        displayCurrency="USD"
        formatCurrency={mockFormat}
      />,
    );

    expect(screen.queryByTestId('heatmap')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trend-chart')).not.toBeInTheDocument();
    const retries = screen.getAllByRole('button', { name: /try again/i });
    expect(retries).toHaveLength(2);
    retries[0].click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
