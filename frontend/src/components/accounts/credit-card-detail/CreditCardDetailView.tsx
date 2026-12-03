'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePreferencesStore } from '@/store/preferencesStore';
import { financialTodayYmd } from '@/lib/financial-today';
import { rangeAnchor } from '@/lib/date-range';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { format, startOfMonth } from 'date-fns';
import { accountsApi } from '@/lib/accounts';
import { transactionsApi } from '@/lib/transactions';
import { DailyBalancePoint } from '@/lib/balance-history';
import { createLogger } from '@/lib/logger';
import { BalanceHistoryChart } from '@/components/transactions/BalanceHistoryChart';
import { CreditCardSummaryCards } from './CreditCardSummaryCards';
import { StatementPanel } from './StatementPanel';
import { SpendingBreakdown } from './SpendingBreakdown';
import { InterestAndFeesPanel } from './InterestAndFeesPanel';
import { RecurringChargesPanel } from '@/components/accounts/shared/RecurringChargesPanel';
import { PayoffCalculator } from './PayoffCalculator';
import type { Account } from '@/types/account';
import {
  EMPTY_BALANCE_FORECAST_STATE,
  readBalanceForecast,
  type BalanceForecastState,
} from '../shared/balance-forecast-state';
import { BalanceForecastUnavailable } from '@/components/accounts/shared/BalanceForecastUnavailable';
import { useOverdueForecastMarkers } from '@/components/accounts/shared/useOverdueForecastMarkers';
import type { GroupedTotal } from '@/types/transaction';
import type { StatementCycle, InterestPaid } from '@/types/credit-card-detail';
import { CARD_CLASS } from '@/components/ui/Card';
import { ReportError } from '@/components/reports/ReportError';

const logger = createLogger('CreditCardDetailView');

const NO_FAILURES = { cycle: false, spending: false, interest: false, balances: false };

interface CreditCardDetailViewProps {
  account: Account;
}

/**
 * The credit card detail body: key figures, statement cycle, balance history,
 * cycle spending breakdown, recurring charges, YTD interest/fees, and a payoff
 * calculator. Loads its own analytics (the statement cycle is unavailable until
 * a settlement day is configured, in which case the panel shows a hint).
 */
export function CreditCardDetailView({ account }: CreditCardDetailViewProps) {
  const t = useTranslations('accountDetail-creditCard');
  const router = useRouter();
  const currency = account.currencyCode;

  const [cycle, setCycle] = useState<StatementCycle | null>(null);
  const [spending, setSpending] = useState<GroupedTotal[]>([]);
  const [interest, setInterest] = useState<InterestPaid | null>(null);
  const [historicalBalances, setHistoricalBalances] = useState<DailyBalancePoint[]>([]);
  // ONE piece of state: whether the projection is withheld is one decision, and
  // `gaps` explains it rather than deciding it (issue #1247 re-audit -- held as
  // two, the render site re-derived the answer from the gap list and disagreed
  // with the loader whenever the server withheld without naming a cause).
  const [forecast, setForecast] = useState<BalanceForecastState>(
    EMPTY_BALANCE_FORECAST_STATE,
  );
  // Deriving loading from the last-resolved id avoids a synchronous setState in
  // the effect (matching LineOfCreditView).
  const [loadedForId, setLoadedForId] = useState<string | null>(null);
  // Which legs failed, set in the same batch as their data: a failed request is
  // not "no spending" / "no interest" / "no history".
  const [failed, setFailed] = useState(NO_FAILURES);
  const [reloadTick, setReloadTick] = useState(0);
  const isLoading = loadedForId !== account.id;
  const retry = useCallback(() => {
    setLoadedForId(null);
    setFailed(NO_FAILURES);
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // The statement cycle 400s when no settlement day is set -- treat that as
      // "unavailable" rather than an error.
      let cycleFailed = false;
      const cycleData = await accountsApi.getStatementCycle(account.id).catch((error) => {
        if ((error as { response?: { status?: number } })?.response?.status !== 400) {
          logger.error('Failed to load statement cycle:', error);
          cycleFailed = true;
        }
        return null;
      });
      const today = financialTodayYmd(usePreferencesStore.getState().preferences?.timezone);
      const now = rangeAnchor({ today });
      const spendStart = cycleData ? cycleData.cycleStart : format(startOfMonth(now), 'yyyy-MM-dd');
      const spendEnd = cycleData ? cycleData.cycleEnd : today;
      const yearStart = `${now.getFullYear()}-01-01`;

      // Without the cycle the spending read falls back to the calendar month, which
      // is not the period the panel is titled for: it is unknown too.
      const legFailed = { cycle: cycleFailed, spending: cycleFailed, interest: false, balances: false };
      const [totalsData, interestData, balancesData, forecastData] = await Promise.all([
        transactionsApi
          .getGroupedTotals({
            groupBy: 'category',
            accountIds: [account.id],
            startDate: spendStart,
            endDate: spendEnd,
            // Include charges from before the cycle start that have not yet
            // been reconciled -- they usually cleared late but still count
            // toward this cycle's spending.
            includeUnreconciledBeforeStart: true,
          })
          .catch((error) => {
            logger.error('Failed to load spending breakdown:', error);
            legFailed.spending = true;
            return [] as GroupedTotal[];
          }),
        accountsApi.getInterestPaid(account.id, yearStart, today).catch((error) => {
          logger.error('Failed to load interest paid:', error);
          legFailed.interest = true;
          return null;
        }),
        // Cap history at today so the forecast owns everything after it (the
        // forecast already includes any future-dated real transactions).
        accountsApi.getDailyBalances({ accountIds: account.id, endDate: today }).catch((error) => {
          logger.error('Failed to load balance history:', error);
          legFailed.balances = true;
          return [] as { date: string; balance: number }[];
        }),
        // 90-day forward projection from scheduled transactions (same horizon
        // as the chequing/savings detail chart).
        accountsApi.getBalanceForecast(account.id).catch((error) => {
          logger.error('Failed to load balance forecast:', error);
          return null;
        }),
      ]);

      if (cancelled) return;
      setFailed(legFailed);
      setCycle(cycleData);
      setSpending(totalsData);
      setInterest(interestData);
      setHistoricalBalances(balancesData.map((r) => ({ date: r.date, balance: r.balance })));
      // Read once, by the shared reader that owns the whole withholding rule.
      setForecast(readBalanceForecast(forecastData));
      setLoadedForId(account.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [account.id, reloadTick]);

  // One chart series: history up to today, then the projected forecast. The
  // forecast's first point is today (== the last history point), so drop it.
  const dailyBalances = useMemo(
    () => [...historicalBalances, ...forecast.points.slice(1)],
    [historicalBalances, forecast.points],
  );

  // The overdue occurrences the projection applies on its first day, marked on the
  // line so that day's drop has a cause (discussion #1784).
  const overdueMarkers = useOverdueForecastMarkers(forecast);

  // Deep link into the register filtered to this card and category for the
  // current cycle window (uncategorised charges use the "uncategorized" token).
  const financialToday = useFinancialToday();
  const spendingRange = useMemo(() => {
    const now = rangeAnchor({ today: financialToday });
    return {
      start: cycle ? cycle.cycleStart : format(startOfMonth(now), 'yyyy-MM-dd'),
      end: cycle ? cycle.cycleEnd : financialToday,
    };
  }, [cycle, financialToday]);

  const handleCategorySelect = (categoryId: string | null) => {
    router.push(
      `/transactions?accountId=${account.id}&categoryId=${categoryId ?? 'uncategorized'}` +
        `&startDate=${spendingRange.start}&endDate=${spendingRange.end}`,
    );
  };

  return (
    <div className="space-y-6">
      <CreditCardSummaryCards account={account} />

      <StatementPanel cycle={cycle} isLoading={isLoading} loadFailed={failed.cycle} onRetry={retry} />

      <section>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          {t('chart.title')}
        </h2>
        <div className={`${CARD_CLASS} px-2 py-4 sm:p-6 space-y-4`}>
          {!isLoading && (forecast.withheld || forecast.unavailable) && (
            <BalanceForecastUnavailable
              gaps={forecast.gaps}
              reason={forecast.unavailable ? 'requestFailed' : 'withheld'}
            />
          )}
          {!isLoading && failed.balances ? (
            <ReportError inline onRetry={retry} />
          ) : !isLoading && dailyBalances.length === 0 ? (
            <p className="text-gray-500 dark:text-gray-400 text-center py-8">{t('chart.empty')}</p>
          ) : (
            <BalanceHistoryChart
              data={dailyBalances}
              isLoading={isLoading}
              currencyCode={currency}
              accountName={account.name}
              isLiability
              hideTitle
              markers={overdueMarkers}
              markerSnap="later"
            />
          )}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <SpendingBreakdown
          totals={spending}
          currencyCode={currency}
          isLoading={isLoading}
          loadFailed={failed.spending}
          onRetry={retry}
          onSelect={handleCategorySelect}
        />
        <RecurringChargesPanel accountId={account.id} currencyCode={currency} />
        <InterestAndFeesPanel
          interest={interest}
          currencyCode={currency}
          isLoading={isLoading}
          loadFailed={failed.interest}
          onRetry={retry}
        />
        <PayoffCalculator
          balance={Math.abs(Number(account.currentBalance) || 0)}
          interestRate={account.interestRate}
          currencyCode={currency}
        />
      </div>
    </div>
  );
}
