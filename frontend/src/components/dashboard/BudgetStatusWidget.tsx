'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { budgetsApi } from '@/lib/budgets';
import { DashboardBudgetSummary } from '@/types/budget';
import { clamp } from '@/lib/clamp';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { CARD_CLASS } from '@/components/ui/Card';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { useBudgetPartialReason } from '@/hooks/useBudgetPartialReason';
import { WidgetHeading } from './widget-meta';
import {
  budgetPercentColor,
  budgetProgressBarColor,
  budgetCategoryBarColor,
} from '@/components/budgets/utils/budget-colors';
import { withFloatLineName } from '@/components/budgets/utils/budget-line-name';

interface BudgetStatusWidgetProps {
  isLoading: boolean;
}

export function BudgetStatusWidget({ isLoading: parentLoading }: BudgetStatusWidgetProps) {
  const t = useTranslations('dashboard');
  const tb = useTranslations('budgets');
  const partialReason = useBudgetPartialReason();
  const router = useRouter();
  const { formatCurrency, formatPercent } = useNumberFormat();
  const [summary, setSummary] = useState<DashboardBudgetSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (parentLoading) return;

    const loadBudgetSummary = async () => {
      // A retry starts clean: the last failure must not outlive a success.
      setHasError(false);
      setIsLoading(true);
      try {
        const data = await budgetsApi.getDashboardSummary();
        setSummary(data);
      } catch {
        setHasError(true);
      } finally {
        setIsLoading(false);
      }
    };

    loadBudgetSummary();
  }, [parentLoading]);

  const sectionTitle = t('budgetStatus.title');

  if (isLoading || parentLoading) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-6`}>
        <WidgetHeading id="budget-status" href="/budgets" className="mb-4">
          {sectionTitle}
        </WidgetHeading>
        <div className="animate-pulse skeleton-shimmer space-y-3">
          <div className="h-8 bg-gray-200 dark:bg-gray-700 rounded w-3/4" />
          <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded" />
          <div className="h-16 bg-gray-200 dark:bg-gray-700 rounded" />
        </div>
      </div>
    );
  }

  if (hasError) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-6`}>
        <WidgetHeading id="budget-status" href="/budgets" className="mb-4">
          {sectionTitle}
        </WidgetHeading>
        <p role="alert" className="text-gray-500 dark:text-gray-400 text-sm">
          {t('budgetStatus.loadFailed')}
        </p>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-6`}>
        <WidgetHeading id="budget-status" href="/budgets" className="mb-4">
          {sectionTitle}
        </WidgetHeading>
        <p className="text-gray-500 dark:text-gray-400 text-sm">
          {t('budgetStatus.noBudget')}
        </p>
        <button
          onClick={() => router.push('/budgets')}
          className="mt-3 w-full text-center text-sm text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
        >
          {t('budgetStatus.createBudget')}
        </button>
      </div>
    );
  }

  // Each figure names its own cause (read as `=== false`: absent is no
  // information). Spent follows the expense rows; the percent, what is left and
  // the budget also follow the income an income-linked budget derives from.
  const spentUnknownNow = summary.totalSpent === null;
  const budgetUnknownNow = summary.budgetedComplete === false;
  const percentUnknown = summary.percentUsed === null;
  const spentReason = partialReason(summary.missingRatePairs);
  const budgetReason = partialReason(summary.budgetedMissingRatePairs);
  const percentReason = spentUnknownNow ? spentReason : budgetReason;
  const safeReason = [spentUnknownNow ? spentReason : '', budgetUnknownNow ? budgetReason : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={`${CARD_CLASS} p-3 sm:p-6`}>
      <div className="ui-widget-head flex items-center justify-between mb-3">
        <WidgetHeading id="budget-status" href={`/budgets/${summary.budgetId}`}>
          {sectionTitle}
        </WidgetHeading>
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {t('budgetStatus.daysLeft', { count: summary.daysRemaining })}
        </span>
      </div>

      {/* Overall progress */}
      <div className="mb-3">
        <div className="flex items-baseline justify-between mb-1">
          {percentUnknown ? (
            <span className="text-xl font-bold text-gray-500 dark:text-gray-400">
              <UnknownAmount reasonText={percentReason} />
            </span>
          ) : (
            <span className={`text-xl font-bold ${budgetPercentColor(summary.percentUsed ?? 0)}`}>
              {formatPercent(summary.percentUsed ?? 0, 0)}
            </span>
          )}
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {spentUnknownNow ? (
              <UnknownAmount reasonText={spentReason} />
            ) : (
              formatCurrency(summary.totalSpent ?? 0)
            )}{' '}
            /{' '}
            {budgetUnknownNow ? (
              <UnknownAmount reasonText={budgetReason} />
            ) : (
              formatCurrency(summary.totalBudgeted)
            )}
          </span>
        </div>
        {percentUnknown ? (
          <p className="text-xs text-gray-500 dark:text-gray-400" data-testid="budget-partial-note" role="note">
            {percentReason}
            {spentUnknownNow && (
              <>
                {' '}
                {tb('partialSpent.known', { amount: formatCurrency(summary.knownTotalSpent ?? 0) })}
              </>
            )}
          </p>
        ) : (
          <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
            <div
              className={`h-2 rounded-full transition-all ${budgetProgressBarColor(summary.percentUsed ?? 0)}`}
              style={{ width: `${clamp(summary.percentUsed ?? 0, 0, 100)}%` }}
            />
          </div>
        )}
      </div>

      {/* Safe daily spend */}
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-2 sm:p-3 mb-3">
        <div className="text-xs text-blue-600 dark:text-blue-400 font-medium">
          {t('budgetStatus.safeToSpend')}
        </div>
        <div className="text-lg font-bold text-blue-700 dark:text-blue-300">
          {summary.safeDailySpend === null ? (
            <UnknownAmount reasonText={safeReason || undefined} />
          ) : (
            formatCurrency(summary.safeDailySpend)
          )}
        </div>
      </div>

      {/* Top 3 categories */}
      {summary.topCategories.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            {t('budgetStatus.topCategories')}
          </div>
          {withFloatLineName(summary.topCategories, tb('lineNames.float')).map((cat) => (
            <div key={cat.categoryName} className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between mb-0.5">
                  <span className="text-sm text-gray-700 dark:text-gray-300 truncate">
                    {cat.categoryName}
                  </span>
                  <span className={`text-xs font-medium ${budgetPercentColor(cat.percentUsed)}`}>
                    {formatPercent(cat.percentUsed, 0)}
                  </span>
                </div>
                <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5">
                  <div
                    className={`h-1.5 rounded-full ${budgetCategoryBarColor(cat.percentUsed)}`}
                    style={{ width: `${clamp(cat.percentUsed, 0, 100)}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Lines with a row that had no exchange rate cannot be ranked or given a
          percent: listed apart, each as unknown. */}
      {(summary.incompleteCategories ?? []).length > 0 && (
        <div className="space-y-1 mt-3" data-testid="budget-incomplete-categories">
          {withFloatLineName(summary.incompleteCategories ?? [], tb('lineNames.float')).map((cat) => (
            <div key={cat.budgetCategoryId} className="flex items-center justify-between gap-2">
              <span className="text-sm text-gray-700 dark:text-gray-300 truncate">
                {cat.categoryName}
              </span>
              <UnknownAmount
                className="text-xs font-medium"
                reasonText={partialReason(cat.missingRatePairs)}
              />
            </div>
          ))}
        </div>
      )}

      <button
        onClick={() => router.push(`/budgets/${summary.budgetId}`)}
        className="mt-3 w-full text-center text-sm text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
      >
        {t('budgetStatus.viewFullBudget')}
      </button>
    </div>
  );
}
