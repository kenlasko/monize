'use client';

import type { useTranslations } from 'next-intl';
import { ChartTooltip } from '@/components/reports/ChartTooltip';
import { TaggedBalanceTooltip, type BalanceTooltipEntry } from '@/components/reports/TaggedBalanceTooltip';

interface IncomeVsExpensesTooltipProps {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    color: string;
    payload: { fullName: string; SavingsRate: number | null; Savings: number };
  }>;
  label?: string;
  formatCurrency: (value: number) => string;
  formatPercent: (value: number, decimals: number) => string;
  t: ReturnType<typeof useTranslations<'reports'>>;
  /** The Balance view (spec 10.9) reads each bar's tagged flows and Balance. */
  balanceView: boolean;
  /** Why the rate is withheld, when it is. */
  withheldText: string;
  /** Realized gains are included: the operating result takes the rate's line. */
  realizedView?: boolean;
}

export function IncomeVsExpensesTooltip({
  active,
  payload,
  formatCurrency,
  formatPercent,
  t,
  balanceView,
  withheldText,
  realizedView = false,
}: IncomeVsExpensesTooltipProps) {
  const data = payload?.[0]?.payload;
  if (balanceView) {
    return (
      <TaggedBalanceTooltip
        active={active}
        payload={payload as unknown as BalanceTooltipEntry[]}
        formatValue={(v) => formatCurrency(v)}
        formatPercent={(p) => formatPercent(p, 2)}
      />
    );
  }
  return (
    <ChartTooltip
      active={active}
      label={data?.fullName}
      payload={payload}
      formatValue={(v) => formatCurrency(v)}
    >
      {data && realizedView && (
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
          {t('incomeVsExpenses.operatingResultTooltip', { amount: formatCurrency(data.Savings) })}
        </p>
      )}
      {data && !realizedView && (
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
          {data.SavingsRate === null
            ? withheldText
            : t('incomeVsExpenses.savingsRateTooltip', { rate: data.SavingsRate })}
        </p>
      )}
    </ChartTooltip>
  );
}
