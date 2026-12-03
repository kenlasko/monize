'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { accountsApi } from '@/lib/accounts';
import { DailyBalancePoint, computeBalanceSummary } from '@/lib/balance-history';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import { utilizationColour } from '@/lib/credit-utilization';
import { BalanceHistoryChart } from '@/components/transactions/BalanceHistoryChart';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useCurrencyDecimalsVersion } from '@/hooks/useCurrencyDecimalsVersion';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { createLogger } from '@/lib/logger';
import type { Account } from '@/types/account';
import { CARD_CLASS } from '@/components/ui/Card';
import { ReportError } from '@/components/reports/ReportError';
import { UnknownAmount } from '@/components/ui/UnknownAmount';

const logger = createLogger('LineOfCreditView');

interface LineOfCreditViewProps {
  account: Account;
}

/**
 * Revolving-credit view for a line of credit. Unlike an amortizing loan it has
 * no fixed origination principal or payoff, so it shows the true balance
 * history (draws and repayments both counted, anchored to the real opening
 * balance) plus credit-limit utilization -- not an amortization schedule.
 */
export function LineOfCreditView({ account }: LineOfCreditViewProps) {
  const t = useTranslations('accounts');
  const { formatCurrency, formatPercent } = useNumberFormat();
  const currency = account.currencyCode;

  // The answer is stamped with the account it belongs to, so a previous
  // account's series is never read under this one. `rows` is null on failure:
  // a failed read is not an empty history.
  const [history, setHistory] = useState<{
    accountId: string;
    rows: DailyBalancePoint[] | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = history?.accountId === account.id ? history : null;
  const isLoading = current === null;
  const historyFailed = current !== null && current.rows === null;
  const dailyBalances = useMemo(() => current?.rows ?? [], [current]);

  useEffect(() => {
    let cancelled = false;
    accountsApi
      .getDailyBalances({ accountIds: account.id })
      .then((rows) => {
        if (!cancelled) {
          setHistory({
            accountId: account.id,
            rows: rows.map((r) => ({ date: r.date, balance: r.balance })),
          });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error('Failed to load balance history:', error);
        setHistory({ accountId: account.id, rows: null });
      });
    return () => {
      cancelled = true;
    };
  }, [account.id, attempt]);

  const retry = () => {
    setHistory(null);
    setAttempt((n) => n + 1);
  };

  const used = Math.abs(Number(account.currentBalance) || 0);
  const limit = Number(account.creditLimit) || 0;
  const hasLimit = limit > 0;
  const available = Math.max(0, limit - used);
  const utilizationPercent = hasLimit ? (used / limit) * 100 : 0;

  // The registry's version is a dep: a coin's places can arrive after the series.
  const registryVersion = useCurrencyDecimalsVersion();
  const financialToday = useFinancialToday();
  const summary = useMemo(
    () => computeBalanceSummary(dailyBalances, getDecimalPlacesForCurrency(currency), financialToday),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry version re-runs the read
    [dailyBalances, currency, registryVersion, financialToday],
  );
  // Today's balance is a known point of the history, so the peak is the maximum
  // over the series and `used`: an empty history peaks at `used`. With rows but
  // no summary a day is unknown, and so is the peak.
  const peakBalance = summary
    ? Math.max(Math.abs(Math.min(0, summary.minBalance)), used)
    : dailyBalances.length > 0
      ? null
      : used;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <SummaryCard
          label={t('loanDetail.lineOfCredit.currentBalance')}
          value={formatCurrency(used, currency)}
          valueClass="text-red-600 dark:text-red-400"
        />
        {hasLimit ? (
          <>
            <SummaryCard
              label={t('loanDetail.lineOfCredit.creditLimit')}
              value={formatCurrency(limit, currency)}
            />
            <SummaryCard
              label={t('loanDetail.lineOfCredit.available')}
              value={formatCurrency(available, currency)}
              valueClass="text-green-600 dark:text-green-400"
            />
          </>
        ) : (
          <SummaryCard
            label={t('loanDetail.lineOfCredit.peakBalance')}
            value={
              historyFailed ? (
                <UnknownAmount
                  reasonText={t('loanDetail.lineOfCredit.historyLoadFailed')}
                />
              ) : isLoading ? (
                <span className="inline-block h-6 w-20 animate-pulse skeleton-shimmer rounded bg-gray-200 dark:bg-gray-700 align-middle" />
              ) : peakBalance === null ? (
                <UnknownAmount
                  reasonText={t('loanDetail.lineOfCredit.peakUnknownDay')}
                />
              ) : (
                formatCurrency(peakBalance, currency)
              )
            }
          />
        )}
        {hasLimit && (
          <div className={`${CARD_CLASS} p-4`}>
            <div className="text-sm text-gray-500 dark:text-gray-400">
              {t('loanDetail.lineOfCredit.utilization')}
            </div>
            <div className="text-lg font-bold" style={{ color: utilizationColour(utilizationPercent) }}>
              {formatPercent(utilizationPercent, 1)}
            </div>
            <div className="mt-2 h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.min(100, utilizationPercent)}%`,
                  backgroundColor: utilizationColour(utilizationPercent),
                }}
              />
            </div>
          </div>
        )}
      </div>

      <div className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4 px-4 sm:px-0">
          {t('loanDetail.lineOfCredit.balanceHistory')}
        </h3>
        {historyFailed ? (
          <div role="alert">
            <ReportError
              inline
              message={t('loanDetail.lineOfCredit.historyLoadFailed')}
              onRetry={retry}
            />
          </div>
        ) : !isLoading && dailyBalances.length === 0 ? (
          <p className="text-gray-500 dark:text-gray-400 text-center py-8">
            {t('loanDetail.lineOfCredit.noHistory')}
          </p>
        ) : (
          <BalanceHistoryChart
            data={dailyBalances}
            isLoading={isLoading}
            currencyCode={currency}
            accountName={account.name}
            isLiability
            hideTitle
          />
        )}
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  valueClass = 'text-gray-900 dark:text-gray-100',
}: {
  label: string;
  value: ReactNode;
  valueClass?: string;
}) {
  return (
    <div className={`${CARD_CLASS} p-4`}>
      <div className="text-sm text-gray-500 dark:text-gray-400">{label}</div>
      <div className={`text-lg font-bold ${valueClass}`}>{value}</div>
    </div>
  );
}
