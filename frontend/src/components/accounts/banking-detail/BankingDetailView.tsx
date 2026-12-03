'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePreferencesStore } from '@/store/preferencesStore';
import { financialTodayYmd } from '@/lib/financial-today';
import { rangeAnchor } from '@/lib/date-range';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { format, startOfMonth, subMonths } from 'date-fns';
import { accountsApi } from '@/lib/accounts';
import { transactionsApi } from '@/lib/transactions';
import { DailyBalancePoint, averageDailyBalance } from '@/lib/balance-history';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import { useCurrencyDecimalsVersion } from '@/hooks/useCurrencyDecimalsVersion';
import { createLogger } from '@/lib/logger';
import { BalanceHistoryChart } from '@/components/transactions/BalanceHistoryChart';
import { RecurringChargesPanel } from '@/components/accounts/shared/RecurringChargesPanel';
import { BankingSummaryCards } from './BankingSummaryCards';
import { CashFlowMiniReport } from './CashFlowMiniReport';
import { TopGroupsPanel } from '../shared/TopGroupsPanel';
import type { Account } from '@/types/account';
import {
  EMPTY_BALANCE_FORECAST_STATE,
  projectedBalanceFrom,
  readBalanceForecast,
  type BalanceForecastState,
} from '../shared/balance-forecast-state';
import { BalanceForecastUnavailable } from '@/components/accounts/shared/BalanceForecastUnavailable';
import { useOverdueForecastMarkers } from '@/components/accounts/shared/useOverdueForecastMarkers';
import type { GroupedTotal, MonthlyTotal } from '@/types/transaction';
import { CARD_CLASS } from '@/components/ui/Card';

const logger = createLogger('BankingDetailView');

interface BankingDetailViewProps {
  account: Account;
}

/**
 * Detect year-to-date interest income by category name (an "interest" match),
 * returning both the summed amount and the matched category ids (for a drill-in).
 */
function matchInterestIncome(categories: GroupedTotal[]): {
  amount: number;
  categoryIds: string[];
} {
  const matches = categories.filter(
    (c) => c.name && /interest/i.test(c.name) && Number(c.total) > 0,
  );
  return {
    amount: matches.reduce((sum, c) => sum + Number(c.total), 0),
    categoryIds: matches.map((c) => c.id).filter((id): id is string => !!id),
  };
}

/**
 * The chequing/savings/cash detail body: key figures (balance, projected
 * balance, money in/out, average balance, interest), balance history, a
 * trailing-12-month cash-flow report, top categories/payees, and recurring
 * charges. Composes existing account-scoped analytics -- no new endpoints.
 */
export function BankingDetailView({ account }: BankingDetailViewProps) {
  const t = useTranslations('accountDetail-banking');
  const router = useRouter();
  const currency = account.currencyCode;

  // The panels summarise the current month; deep links carry the same window so
  // the transaction register shows the matching set.
  const today = useFinancialToday();
  const { monthStart, yearStart } = useMemo(() => {
    const now = rangeAnchor({ today });
    return {
      monthStart: format(startOfMonth(now), 'yyyy-MM-dd'),
      yearStart: `${now.getFullYear()}-01-01`,
    };
  }, [today]);
  const monthRangeQuery = `startDate=${monthStart}&endDate=${today}`;

  const [historicalBalances, setHistoricalBalances] = useState<DailyBalancePoint[]>([]);
  // ONE piece of state, because "is the projection withheld" is one decision.
  // Held as two -- points here, gaps there -- each render site re-derived the
  // answer from whichever half it could see, and the two disagreed whenever the
  // server withheld without naming a cause (see `readBalanceForecast`).
  const [forecast, setForecast] = useState<BalanceForecastState>(
    EMPTY_BALANCE_FORECAST_STATE,
  );
  const [moneyIn, setMoneyIn] = useState<number | null>(0);
  const [moneyOut, setMoneyOut] = useState<number | null>(0);
  const [monthly, setMonthly] = useState<MonthlyTotal[]>([]);
  const [topCategories, setTopCategories] = useState<GroupedTotal[]>([]);
  const [topPayees, setTopPayees] = useState<GroupedTotal[]>([]);
  const [interestEarnedYtd, setInterestEarnedYtd] = useState<number | null>(0);
  // A failed request is not an empty answer: each panel says so and retries.
  const [failed, setFailed] = useState({ monthly: false, categories: false, payees: false });
  const [reloadKey, setReloadKey] = useState(0);
  const [interestCategoryIds, setInterestCategoryIds] = useState<string[]>([]);
  const [loadedForId, setLoadedForId] = useState<string | null>(null);
  const isLoading = loadedForId !== account.id;
  const retry = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const today = financialTodayYmd(usePreferencesStore.getState().preferences?.timezone);
      const now = rangeAnchor({ today });
      const monthStart = format(startOfMonth(now), 'yyyy-MM-dd');
      const yearStart = `${now.getFullYear()}-01-01`;
      const twelveMonthsAgo = format(subMonths(now, 11), 'yyyy-MM-dd');

      const fail = { monthly: false, categories: false, payees: false, interest: false };
      const [balances, forecastResponse, summary, monthlyTotals, categories, payees, ytdCategories] =
        await Promise.all([
          // Cap history at today so the forecast owns everything after it (the
          // forecast already includes any future-dated real transactions).
          accountsApi
            .getDailyBalances({ accountIds: account.id, endDate: today })
            .catch((error) => {
              logger.error('Failed to load balance history:', error);
              return [] as { date: string; balance: number }[];
            }),
          accountsApi.getBalanceForecast(account.id).catch((error) => {
            logger.error('Failed to load balance forecast:', error);
            return null;
          }),
          transactionsApi
            .getSummary({ accountId: account.id, startDate: monthStart, endDate: today })
            .catch(() => null),
          transactionsApi
            .getMonthlyTotals({ accountIds: [account.id], startDate: twelveMonthsAgo, endDate: today })
            .catch(() => {
              fail.monthly = true;
              return [] as MonthlyTotal[];
            }),
          transactionsApi
            .getGroupedTotals({
              groupBy: 'category',
              accountIds: [account.id],
              startDate: monthStart,
              endDate: today,
            })
            .catch(() => {
              fail.categories = true;
              return [] as GroupedTotal[];
            }),
          transactionsApi
            .getGroupedTotals({
              groupBy: 'payee',
              accountIds: [account.id],
              startDate: monthStart,
              endDate: today,
            })
            .catch(() => {
              fail.payees = true;
              return [] as GroupedTotal[];
            }),
          transactionsApi
            .getGroupedTotals({
              groupBy: 'category',
              accountIds: [account.id],
              startDate: yearStart,
              endDate: today,
            })
            .catch(() => {
              fail.interest = true;
              return [] as GroupedTotal[];
            }),
        ]);

      if (cancelled) return;
      setHistoricalBalances(balances.map((r) => ({ date: r.date, balance: r.balance })));
      // Read once, by the shared reader that owns the whole withholding rule
      // (issue #1247, and its re-audit: the rule was being applied twice from
      // two different fields).
      setForecast(readBalanceForecast(forecastResponse));
      // A failed read or a withheld (null) total is unknown, never 0.
      setMoneyIn(summary?.totalIncome ?? null);
      setMoneyOut(summary?.totalExpenses ?? null);
      setMonthly(monthlyTotals);
      setTopCategories(categories);
      setTopPayees(payees);
      const interest = matchInterestIncome(ytdCategories);
      setFailed({ monthly: fail.monthly, categories: fail.categories, payees: fail.payees });
      setInterestEarnedYtd(fail.interest ? null : interest.amount);
      setInterestCategoryIds(interest.categoryIds);
      setLoadedForId(account.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [account.id, reloadKey]);

  // One chart series: history up to today, then the projected forecast. The
  // forecast's first point is today (== the last history point), so drop it.
  const chartData = useMemo(
    () => [...historicalBalances, ...forecast.points.slice(1)],
    [historicalBalances, forecast.points],
  );

  // The overdue occurrences the projection applies on its first day, marked on the
  // line so that day's drop has a cause (discussion #1784).
  const overdueMarkers = useOverdueForecastMarkers(forecast);

  // Both from the same `withheld`, so the panel and the figure cannot disagree.
  const projectedBalance = projectedBalanceFrom(
    forecast,
    Number(account.currentBalance) || 0,
  );

  // An average over a series with a gap is not the average: it is the mean of
  // the days that happen to be known, presented as the mean of all of them. Fall
  // back to the account's own balance rather than reporting that. Rounded to
  // the account currency's own places: at cents a 0.0049 BTC mean read 0.0000.
  // Read from the registry during render, so the view subscribes to it: a
  // mean drawn at `Intl`'s two before `GET /currencies` answers is redrawn.
  useCurrencyDecimalsVersion();
  const averageBalance =
    averageDailyBalance(historicalBalances, getDecimalPlacesForCurrency(currency)) ??
    (Number(account.currentBalance) || 0);

  return (
    <div className="space-y-6">
      <BankingSummaryCards
        account={account}
        projectedBalance={projectedBalance}
        overdue={forecast.overdue}
        moneyIn={moneyIn}
        moneyOut={moneyOut}
        interestEarnedYtd={interestEarnedYtd}
        averageBalance={averageBalance}
        onMoneyInClick={() =>
          router.push(`/transactions?accountId=${account.id}&amountFrom=0.01&${monthRangeQuery}`)
        }
        onMoneyOutClick={() =>
          router.push(`/transactions?accountId=${account.id}&amountTo=-0.01&${monthRangeQuery}`)
        }
        onInterestClick={
          interestCategoryIds.length
            ? () =>
                router.push(
                  `/transactions?accountId=${account.id}&categoryIds=${interestCategoryIds.join(
                    ',',
                  )}&startDate=${yearStart}&endDate=${today}`,
                )
            : undefined
        }
      />

      <section>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          {t('chart.title')}
        </h2>
        <div className={`${CARD_CLASS} px-2 py-4 sm:p-6 space-y-4`}>
          {/* The history still draws; only the forward line is withheld, so the
              panel sits above it and says which schedule stopped the projection
              and how to fix it (issue #1247). */}
          {!isLoading && (forecast.withheld || forecast.unavailable) && (
            <BalanceForecastUnavailable
              gaps={forecast.gaps}
              reason={forecast.unavailable ? 'requestFailed' : 'withheld'}
            />
          )}
          {!isLoading && chartData.length === 0 ? (
            <p className="text-gray-500 dark:text-gray-400 text-center py-8">{t('chart.empty')}</p>
          ) : (
            <BalanceHistoryChart
              data={chartData}
              isLoading={isLoading}
              currencyCode={currency}
              accountName={account.name}
              hideTitle
              markers={overdueMarkers}
              markerSnap="later"
            />
          )}
        </div>
      </section>

      <CashFlowMiniReport
        monthly={monthly}
        currencyCode={currency}
        isLoading={isLoading}
        loadFailed={failed.monthly}
        onRetry={retry}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <TopGroupsPanel
          title={t('topCategories.title')}
          subtitle={t('summary.thisMonth')}
          emptyLabel={t('topCategories.empty')}
          fallbackLabel={t('uncategorised')}
          totals={topCategories}
          loadFailed={failed.categories}
          onRetry={retry}
          currencyCode={currency}
          isLoading={isLoading}
          selectableWhenUnidentified
          onSelect={(categoryId) =>
            router.push(
              `/transactions?accountId=${account.id}&categoryId=${categoryId ?? 'uncategorized'}&${monthRangeQuery}`,
            )
          }
        />
        <TopGroupsPanel
          title={t('topPayees.title')}
          subtitle={t('summary.thisMonth')}
          emptyLabel={t('topPayees.empty')}
          fallbackLabel={t('uncategorised')}
          totals={topPayees}
          loadFailed={failed.payees}
          onRetry={retry}
          currencyCode={currency}
          isLoading={isLoading}
          // A payee row opens the payee's own page; the account+month-scoped
          // register is one click further, from that page's breakdowns. On a
          // jointly shared account the payee belongs to the OWNER's ledger and
          // has no page in this user's context, so go straight to the register
          // -- which does serve the owner's rows for a joint account.
          onSelect={(payeeId) => {
            if (!payeeId) return;
            router.push(
              account.isJoint
                ? `/transactions?accountId=${account.id}&payeeId=${payeeId}&${monthRangeQuery}`
                : `/payees/${payeeId}`,
            );
          }}
        />
      </div>

      <RecurringChargesPanel accountId={account.id} currencyCode={currency} />
    </div>
  );
}
