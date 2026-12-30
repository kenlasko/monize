'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { Account } from '@/types/account';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { ForecastPeriod, FutureTransaction, FORECAST_PERIOD_LABELS } from '@/lib/forecast';
import { useCashFlowForecast, FORECAST_PERIODS, asForecastPeriod } from './useCashFlowForecast';
import { BelowZeroNotes } from './BelowZeroNotes';
import { CashFlowForecastPlot } from './CashFlowForecastPlot';
import { useWhatIf } from './what-if/useWhatIf';
import { WhatIfForecastFigure } from './what-if/WhatIfForecastFigure';
import { WhatIfPlanner, type WhatIfPageActions } from './what-if/WhatIfPlanner';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { ChartCollapseButton, CollapsedChartStrip } from '@/components/transactions/ChartCollapseControls';
import { CARD_CLASS } from '@/components/ui/Card';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';

interface CashFlowForecastChartProps {
  scheduledTransactions: ScheduledTransaction[];
  accounts: Account[];
  futureTransactions?: FutureTransaction[];
  isLoading: boolean;
  /** Puts the What If planner under the chart (docs/specs/bills-what-if.md). */
  whatIfActions?: WhatIfPageActions;
}

const STORAGE_KEY_PERIOD = 'cashFlowForecast.period';
const STORAGE_KEY_ACCOUNTS = 'cashFlowForecast.accountIds';
/** Pre-multi-select key, holding a single account id or the string 'all'. */
const STORAGE_KEY_ACCOUNT_LEGACY = 'cashFlowForecast.accountId';
/** Whether this browser has folded the chart away; absent means open. */
const STORAGE_KEY_COLLAPSED = 'cashFlowForecast.collapsed';

function getStoredPeriod(): ForecastPeriod {
  if (typeof window === 'undefined') return 'month';
  return asForecastPeriod(localStorage.getItem(STORAGE_KEY_PERIOD)) ?? 'month';
}

/**
 * The stored selection. An empty array means every spendable account, so a user
 * who never picked one -- and one upgrading from the single-account selector with
 * 'all' stored -- lands on the same view they had.
 */
function getStoredAccountIds(): string[] {
  if (typeof window === 'undefined') return [];
  const stored = localStorage.getItem(STORAGE_KEY_ACCOUNTS);
  if (stored) {
    try {
      const parsed: unknown = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string => typeof id === 'string');
      }
    } catch {
      // Unparseable: fall through to the legacy key rather than throwing during
      // the first render.
    }
  }
  const legacy = localStorage.getItem(STORAGE_KEY_ACCOUNT_LEGACY);
  return legacy && legacy !== 'all' ? [legacy] : [];
}

/** A stable empty list, so a caller passing none does not rebuild the forecast. */
const NO_FUTURE_TRANSACTIONS: FutureTransaction[] = [];

export function CashFlowForecastChart({
  scheduledTransactions,
  accounts,
  futureTransactions = NO_FUTURE_TRANSACTIONS,
  isLoading,
  whatIfActions,
}: CashFlowForecastChartProps) {
  const t = useTranslations('bills');
  const [selectedPeriod, setSelectedPeriod] = useState<ForecastPeriod>(() => getStoredPeriod());
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() =>
    getStoredAccountIds(),
  );
  const [storedCollapsed, setCollapsed] = useLocalStorage<unknown>(STORAGE_KEY_COLLAPSED, false);
  // A hand-edited entry that is not a boolean reads as open rather than as a
  // truthy string folding the chart.
  const collapsed = storedCollapsed === true;
  const expand = useCallback(() => setCollapsed(false), [setCollapsed]);

  // Persist period changes
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_PERIOD, selectedPeriod);
  }, [selectedPeriod]);

  // Persist account changes
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_ACCOUNTS, JSON.stringify(selectedAccountIds));
  }, [selectedAccountIds]);

  const forecast = useCashFlowForecast({
    accounts,
    scheduledTransactions,
    futureTransactions,
    period: selectedPeriod,
    accountIds: selectedAccountIds,
  });
  const { accountOptions, orderedAccountIds, totalForecastedTransactions } = forecast;

  const accountNames = useMemo(
    () => new Map(forecast.accountLines.map((line) => [line.accountId, line.name])),
    [forecast.accountLines],
  );
  const showAccount = useCallback((accountId: string) => setSelectedAccountIds([accountId]), []);

  const whatIf = useWhatIf(whatIfActions !== undefined && !isLoading, scheduledTransactions, accounts, forecast);
  const { close: closeWhatIf } = whatIf;
  const overlay = whatIf.scenario?.overlay ?? null;
  // A scenario is only ever seen on the chart, so hiding one closes the other.
  const collapse = useCallback(() => {
    closeWhatIf();
    setCollapsed(true);
  }, [closeWhatIf, setCollapsed]);

  // The bar sits directly under the chart card; without it the card keeps the
  // page's own gap.
  const gap = whatIfActions ? 'mb-2' : 'mb-6';
  const planner = whatIfActions && !isLoading && (
    <WhatIfPlanner
      // The same bar in every branch below, so opening it keeps the focus on it.
      key="what-if"
      whatIf={whatIf}
      schedules={scheduledTransactions}
      accounts={accounts}
      currencyCode={forecast.chartCurrency}
      onShowAccount={showAccount}
      onOpen={expand}
      actions={whatIfActions}
    />
  );

  // Folding the chart away does not fold the warning: it is the one part that
  // asks for something to be done. Opening an account's forecast unfolds it.
  if (collapsed) {
    return (
      <>
        {!isLoading && (
          <BelowZeroNotes
            forecast={forecast.belowZero}
            shownAccountIds={[]}
            onShowAccount={(accountId) => {
              showAccount(accountId);
              expand();
            }}
            className="mb-3"
          />
        )}
        <CollapsedChartStrip onExpand={expand} className={gap} />
        {planner}
      </>
    );
  }

  if (isLoading) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-6 ${gap}`}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('forecast.title')}
          </h3>
          <ChartCollapseButton onCollapse={collapse} />
        </div>
        <div className="h-72 flex items-center justify-center">
          <Skeleton className="w-full h-full" />
        </div>
      </div>
    );
  }

  if (forecast.missingCurrencies.length > 0 || forecast.unknownEstimates.length > 0 || forecast.unknownLoanCredits.length > 0 || forecast.crossCurrencyCredits.length > 0) {
    return (
      <>
        <div className={`${CARD_CLASS} p-3 sm:p-6 ${gap}`}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {t('forecast.title')}
            </h3>
            <ChartCollapseButton onCollapse={collapse} />
          </div>
          <CashFlowForecastPlot
            forecast={forecast}
            accounts={accounts}
            scheduledTransactions={scheduledTransactions}
            onShowAccount={showAccount}
          />
        </div>
        {planner}
      </>
    );
  }

  return (
    <>
      <div className={`${CARD_CLASS} p-3 sm:p-6 ${gap}`}>
        {/* Header with controls; the fold button stays top-right at every width */}
        <div className="flex items-start sm:items-center justify-between gap-2 mb-4">
          <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                {t('forecast.title')}
              </h3>
              {totalForecastedTransactions > 0 && (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {t('forecast.scheduledCount', { count: totalForecastedTransactions })}
                </p>
              )}
            </div>
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
              {/* Period selector */}
              <div className={SEGMENTED_GROUP_CLASS} role="group" aria-label={t('forecast.title')}>
                {FORECAST_PERIODS.map((period) => (
                  <button
                    key={period}
                    type="button"
                    onClick={() => setSelectedPeriod(period)}
                    aria-pressed={selectedPeriod === period}
                    className={segmentClass(selectedPeriod === period)}
                  >
                    {FORECAST_PERIOD_LABELS[period]}
                  </button>
                ))}
              </div>
              {/* Account selector: no selection means every spendable account, as one line */}
              <div className="w-56">
                <MultiSelect
                  ariaLabel={t('forecast.accountsAriaLabel')}
                  placeholder={t('forecast.spendableAccounts')}
                  options={accountOptions}
                  value={orderedAccountIds}
                  onChange={setSelectedAccountIds}
                />
              </div>
            </div>
          </div>
          <ChartCollapseButton onCollapse={collapse} />
        </div>

        {/* The planner names the scenario's shortfalls itself, right below. */}
        {overlay ? (
          <WhatIfForecastFigure
            overlay={overlay}
            currencyCode={forecast.chartCurrency}
            accountNames={accountNames}
            note={
              orderedAccountIds.length === 0
                ? t('forecast.spendableNote')
                : forecast.isMultiAccount
                  ? t('forecast.totalOfAccounts')
                  : undefined
            }
          />
        ) : (
          <CashFlowForecastPlot
            forecast={forecast}
            accounts={accounts}
            scheduledTransactions={scheduledTransactions}
            onShowAccount={showAccount}
          />
        )}
      </div>
      {planner}
    </>
  );
}
