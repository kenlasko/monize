'use client';

import { useTranslations } from 'next-intl';
import { ReportError } from '@/components/reports/ReportError';
import { useBudgetPartialReason } from '@/hooks/useBudgetPartialReason';
import { BudgetSummaryCards } from './BudgetSummaryCards';
import { BudgetHealthGauge } from './BudgetHealthGauge';
import { BudgetVelocityWidget } from './BudgetVelocityWidget';
import { BudgetCategoryList } from './BudgetCategoryList';
import { BudgetFlexGroupCard } from './BudgetFlexGroupCard';
import { BudgetUpcomingBills } from './BudgetUpcomingBills';
import { BudgetHeatmap } from './BudgetHeatmap';
import { BudgetTrendChart } from './BudgetTrendChart';
import { BudgetZeroBasedBar } from './BudgetZeroBasedBar';
import { Budget503020Summary } from './Budget503020Summary';
import { BudgetBucketSummary, type BudgetBucketStatusState } from './BudgetBucketSummary';
import { BudgetScenarioPlanner } from './BudgetScenarioPlanner';
import { BudgetFloatBreakdown } from './BudgetFloatBreakdown';
import { withFloatLineName } from './utils/budget-line-name';
import { strategyLabel, strategyDescription } from './utils/budget-labels';
import { ProvisionalDataNotice } from '@/components/reports/ProvisionalDataNotice';
import type { BudgetSummary, BudgetTrendPoint, BudgetVelocity } from '@/types/budget';

interface DailySpending {
  date: string;
  amount: number;
}

interface BudgetDashboardProps {
  summary: BudgetSummary;
  velocity: BudgetVelocity;
  dailySpending: DailySpending[];
  trendData: BudgetTrendPoint[];
  /** The read failed: say so rather than draw an empty heatmap or trend. */
  dailyFailed?: boolean;
  trendFailed?: boolean;
  onRetry?: () => void;
  /** `null` while spending is partial (a row had no exchange rate). */
  healthScore: number | null;
  /** The bucket-status request's state; read only for a Bucket budget. */
  bucketStatus?: BudgetBucketStatusState;
  /**
   * The budget's own currency: what `formatCurrency` labels a bare amount with.
   */
  displayCurrency: string;
  formatCurrency: (amount: number, currencyCode?: string) => string;
  onCategoryClick?: (budgetCategoryId: string) => void;
  /** Opens a float breakdown row's transactions; `null` is uncategorized. */
  onFloatCategoryClick?: (categoryId: string | null) => void;
}

export function BudgetDashboard({
  summary,
  velocity,
  dailySpending,
  trendData,
  dailyFailed = false,
  trendFailed = false,
  onRetry,
  healthScore,
  bucketStatus,
  displayCurrency,
  formatCurrency,
  onCategoryClick,
  onFloatCategoryClick,
}: BudgetDashboardProps) {
  const t = useTranslations('budgets');
  const categoryBreakdown = withFloatLineName(summary.categoryBreakdown, t('lineNames.float'));
  const floatLine = categoryBreakdown.find((line) => line.isFloat === true);
  const partialReasonOf = useBudgetPartialReason();
  const { periodStart, periodEnd } = summary;

  // Compute pace percent: what % of the period has elapsed
  const pacePercent =
    velocity.totalDays > 0
      ? (velocity.daysElapsed / velocity.totalDays) * 100
      : 0;

  const strategy = summary.budget.strategy;
  // Each unknown figure names its own cause: spending (the expense pairs), the
  // income and what derives from it (the income pairs), and the health score
  // (every pair behind a withheld line).
  const partialReason = partialReasonOf(summary.missingRatePairs);
  const incomePairs = summary.incomeMissingRatePairs ?? summary.budgetedMissingRatePairs;
  const incomeReason = partialReasonOf(incomePairs);
  const healthReason = partialReasonOf([
    ...new Set([...(summary.missingRatePairs ?? []), ...(summary.budgetedMissingRatePairs ?? [])]),
  ]);
  const totalBudgeted = summary.budgetedComplete === false ? null : summary.totalBudgeted;

  return (
    <div className="space-y-6">
      {/* Strategy info bar */}
      <div className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-50 dark:bg-blue-900/20 text-sm">
        <span className="font-medium text-blue-700 dark:text-blue-300">
          {strategyLabel(t, strategy)}
        </span>
        <span className="hidden sm:inline text-blue-600 dark:text-blue-400">
          &mdash; {strategyDescription(t, strategy)}
        </span>
      </div>

      {/* Summary Cards */}
      <BudgetSummaryCards
        totalBudgeted={totalBudgeted}
        totalSpent={summary.totalSpent}
        remaining={summary.remaining}
        totalIncome={summary.totalIncome}
        percentUsed={summary.percentUsed}
        partialReason={partialReason}
        incomeReason={incomeReason}
        daysRemaining={velocity.daysRemaining}
        displayCurrency={displayCurrency}
        formatCurrency={formatCurrency}
      />
      {/* A transfer line's actual can hold an imported estimate of a
          cross-currency leg; the figures include it and the note says so. */}
      <ProvisionalDataNotice count={summary.provisionalCount} />

      {/* Strategy-specific widgets */}
      {strategy === 'ZERO_BASED' && (
        <BudgetZeroBasedBar
          totalIncome={summary.totalIncome}
          partialReason={incomeReason}
          totalBudgeted={totalBudgeted}
          formatCurrency={formatCurrency}
        />
      )}
      {strategy === 'FIFTY_THIRTY_TWENTY' && (
        <Budget503020Summary
          budgetCategories={summary.budget.categories}
          categoryBreakdown={categoryBreakdown}
          totalIncome={summary.totalIncome}
          partialReason={partialReason}
          incomeReason={incomeReason}
          formatCurrency={formatCurrency}
        />
      )}

      {strategy === 'BUCKET' && (
        <BudgetBucketSummary
          budgetId={summary.budget.id}
          status={bucketStatus ?? { state: 'loading' }}
          formatCurrency={formatCurrency}
        />
      )}

      {/* Health Gauge + Velocity Widget */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <BudgetHealthGauge score={healthScore} partialReason={healthReason} />
        <BudgetVelocityWidget
          velocity={velocity}
          formatCurrency={formatCurrency}
        />
      </div>

      {/* Category List */}
      <BudgetCategoryList
        categories={categoryBreakdown}
        budgetCategories={summary.budget.categories}
        formatCurrency={formatCurrency}
        pacePercent={pacePercent}
        onCategoryClick={onCategoryClick}
      />

      {/* Where the float went, when the budget has one */}
      <BudgetFloatBreakdown
        floatLine={floatLine}
        formatCurrency={formatCurrency}
        onCategoryClick={onFloatCategoryClick}
      />

      {/* Flex Groups */}
      <BudgetFlexGroupCard
        categories={categoryBreakdown}
        budgetCategories={summary.budget.categories}
        formatCurrency={formatCurrency}
      />

      {/* Upcoming Bills + Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <BudgetUpcomingBills velocity={velocity} formatCurrency={formatCurrency} />
        {dailyFailed ? (
          <ReportError onRetry={onRetry} />
        ) : (
          <BudgetHeatmap
            dailySpending={dailySpending}
            periodStart={periodStart}
            periodEnd={periodEnd}
            formatCurrency={formatCurrency}
          />
        )}
      </div>

      {/* Trend Chart */}
      {trendFailed ? (
        <ReportError onRetry={onRetry} />
      ) : (
        <BudgetTrendChart data={trendData} formatCurrency={formatCurrency} />
      )}

      {/* What-If Scenario Planner */}
      <BudgetScenarioPlanner
        categories={categoryBreakdown}
        totalIncome={summary.totalIncome}
        partialReason={incomeReason}
        formatCurrency={formatCurrency}
      />
    </div>
  );
}
