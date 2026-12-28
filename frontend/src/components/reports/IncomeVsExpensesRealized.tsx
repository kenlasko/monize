'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ReportStatement, useReportStatement } from '@/components/reports/variants/ReportStatement';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { isComplete, type ConvertedTotal } from '@/lib/currency-total';
import type { IncomeExpenseRealizedTotals } from '@/types/built-in-reports';
import type { RealizedGaps } from '@/types/pivot';

type Completeness = { missingCurrencies: string[]; excludedCount: number };

/**
 * Why the realized figures and the total result are partial, in words a
 * reader can act on: which sales were left out, of which securities, and which
 * rates are missing (AGENTS.md "Withholding a figure is only honest if the
 * reader learns why"). `realized` is undefined when every sale's gain is
 * known; `total` also says why the operating side is partial when it is.
 */
export function useRealizedExplanations(
  realized: RealizedGaps | undefined,
  completeness: Completeness,
  displayCurrency: string,
): { realized?: string; total?: string } {
  const t = useTranslations('reports');
  const tCommon = useTranslations('common');
  const realizedText =
    realized && realized.unknownCount > 0
      ? [
          t('incomeVsExpenses.realizedUnknown', { count: realized.unknownCount }),
          realized.unknownSecurities.length > 0
            ? t('incomeVsExpenses.realizedUnknownSecurities', {
                securities: realized.unknownSecurities.join(', '),
              })
            : null,
          realized.missingRatePairs.length > 0
            ? t('incomeVsExpenses.realizedMissingRates', {
                pairs: realized.missingRatePairs.join(', '),
              })
            : null,
        ]
          .filter((part): part is string => part !== null)
          .join(' ')
      : undefined;
  const operatingText = isComplete({ value: 0, ...completeness })
    ? undefined
    : completeness.missingCurrencies.length > 0
      ? tCommon('partialTotal.explanation', {
          currencies: completeness.missingCurrencies.join(', '),
          displayCurrency,
          count: completeness.excludedCount,
        })
      : tCommon('partialTotal.explanationExcluded', { count: completeness.excludedCount });
  const total = [operatingText, realizedText].filter(Boolean).join(' ') || undefined;
  return { realized: realizedText, total };
}

/** A realized figure's completeness: the sales whose gain is unknown. */
export function realizedCompleteness(
  value: number,
  realized: IncomeExpenseRealizedTotals,
): ConvertedTotal {
  return { value, missingCurrencies: [], excludedCount: realized.unknownCount };
}

/** The total result's completeness: the operating gaps and the realized ones. */
export function totalResultCompleteness(
  value: number,
  realized: IncomeExpenseRealizedTotals,
  completeness: Completeness,
): ConvertedTotal {
  return {
    value,
    missingCurrencies: completeness.missingCurrencies,
    excludedCount: completeness.excludedCount + realized.unknownCount,
  };
}

/**
 * The visible half of the explanation: a note under the figures while a
 * sale's gain is unknown, with the way to the report that names each sale.
 */
export function RealizedGapsNote({
  realized,
  className,
}: {
  realized: RealizedGaps;
  className?: string;
}) {
  const t = useTranslations('reports');
  const { realized: text } = useRealizedExplanations(realized, { missingCurrencies: [], excludedCount: 0 }, '');
  if (!text) return null;
  return (
    <p
      role="note"
      data-testid="realized-gaps-note"
      className={`text-sm text-gray-500 dark:text-gray-400${className ? ` ${className}` : ''}`}
    >
      {text}{' '}
      <Link
        href="/reports/realized-gains"
        className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
      >
        {t('incomeVsExpenses.realizedUnknownLink')}
      </Link>
    </p>
  );
}

const TONES = {
  green: {
    box: 'bg-green-50 dark:bg-green-900/20',
    label: 'text-green-600 dark:text-green-400',
    value: 'text-green-700 dark:text-green-300',
  },
  red: {
    box: 'bg-red-50 dark:bg-red-900/20',
    label: 'text-red-600 dark:text-red-400',
    value: 'text-red-700 dark:text-red-300',
  },
  blue: {
    box: 'bg-blue-50 dark:bg-blue-900/20',
    label: 'text-blue-600 dark:text-blue-400',
    value: 'text-blue-700 dark:text-blue-300',
  },
  purple: {
    box: 'bg-purple-50 dark:bg-purple-900/20',
    label: 'text-purple-600 dark:text-purple-400',
    value: 'text-purple-700 dark:text-purple-300',
  },
  orange: {
    box: 'bg-orange-50 dark:bg-orange-900/20',
    label: 'text-orange-600 dark:text-orange-400',
    value: 'text-orange-700 dark:text-orange-300',
  },
} as const;

function SummaryCard({
  tone,
  label,
  children,
}: {
  tone: (typeof TONES)[keyof typeof TONES];
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`ui-rep-tile rounded-lg p-4 text-center ${tone.box}`}>
      <div className={`text-sm ${tone.label}`}>{label}</div>
      <div className={`text-xl font-bold ${tone.value}`}>{children}</div>
    </div>
  );
}

interface IncomeVsExpensesRealizedSummaryProps {
  totals: { totalIncome: number; totalExpenses: number; totalSavings: number };
  realized: IncomeExpenseRealizedTotals;
  completeness: Completeness;
  reportingCurrency: string;
}

/**
 * The window's figures with realized gains included, in the order the issue
 * lays them out: income and expenses, the operating result, realized gains,
 * realized losses, and the total realized result. Each figure is the server's;
 * a partial one is marked and says why.
 */
export function IncomeVsExpensesRealizedSummary({
  totals,
  realized,
  completeness,
  reportingCurrency,
}: IncomeVsExpensesRealizedSummaryProps) {
  const t = useTranslations('reports');
  const { formatCurrencyCompact: formatCurrency } = useNumberFormat();
  const asStatement = useReportStatement();
  const explanations = useRealizedExplanations(realized, completeness, reportingCurrency);

  const operating = (value: number) => (
    <PartialTotal total={{ value, ...completeness }} displayCurrency={reportingCurrency}>
      {formatCurrency(value)}
    </PartialTotal>
  );
  const realizedFigure = (value: number) => (
    <PartialTotal
      total={realizedCompleteness(value, realized)}
      displayCurrency={reportingCurrency}
      explanation={explanations.realized}
    >
      {formatCurrency(value)}
    </PartialTotal>
  );
  const totalResult = (
    <PartialTotal
      total={totalResultCompleteness(realized.knownTotalResult, realized, completeness)}
      displayCurrency={reportingCurrency}
      explanation={explanations.total}
    >
      {formatCurrency(realized.knownTotalResult)}
    </PartialTotal>
  );

  if (asStatement) {
    return (
      <div className="mt-6">
        <ReportStatement
          ariaLabel={t('page.names.income-vs-expenses')}
          lines={[
            { key: 'income', label: t('incomeVsExpenses.totalIncome'), value: operating(totals.totalIncome), tone: 'gain' },
            { key: 'expenses', label: t('incomeVsExpenses.totalExpenses'), value: operating(totals.totalExpenses), tone: 'loss' },
            { key: 'gains', label: t('incomeVsExpenses.totalRealizedGains'), value: realizedFigure(realized.knownGains), tone: 'gain' },
            { key: 'losses', label: t('incomeVsExpenses.totalRealizedLosses'), value: realizedFigure(realized.knownLosses), tone: 'loss' },
          ]}
          total={{
            label: t('incomeVsExpenses.totalRealizedResult'),
            value: totalResult,
            tone: realized.knownTotalResult >= 0 ? 'plain' : 'loss',
          }}
          memo={[
            {
              key: 'operating',
              label: t('incomeVsExpenses.totalOperatingResult'),
              value: operating(totals.totalSavings),
              tone: totals.totalSavings >= 0 ? 'plain' : 'loss',
            },
          ]}
        />
      </div>
    );
  }

  return (
    <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-700 grid grid-cols-2 md:grid-cols-3 gap-4">
      <SummaryCard tone={TONES.green} label={t('incomeVsExpenses.totalIncome')}>
        {operating(totals.totalIncome)}
      </SummaryCard>
      <SummaryCard tone={TONES.red} label={t('incomeVsExpenses.totalExpenses')}>
        {operating(totals.totalExpenses)}
      </SummaryCard>
      <SummaryCard
        tone={totals.totalSavings >= 0 ? TONES.blue : TONES.orange}
        label={t('incomeVsExpenses.totalOperatingResult')}
      >
        {operating(totals.totalSavings)}
      </SummaryCard>
      <SummaryCard tone={TONES.green} label={t('incomeVsExpenses.totalRealizedGains')}>
        {realizedFigure(realized.knownGains)}
      </SummaryCard>
      <SummaryCard tone={TONES.red} label={t('incomeVsExpenses.totalRealizedLosses')}>
        {realizedFigure(realized.knownLosses)}
      </SummaryCard>
      <SummaryCard
        tone={realized.knownTotalResult >= 0 ? TONES.purple : TONES.orange}
        label={t('incomeVsExpenses.totalRealizedResult')}
      >
        {totalResult}
      </SummaryCard>
    </div>
  );
}
