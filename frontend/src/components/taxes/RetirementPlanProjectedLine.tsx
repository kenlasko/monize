'use client';

import { useTranslations } from 'next-intl';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { RetirementPlanProjectedAmount } from '@/components/taxes/RetirementPlanProjectedAmount';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { chartColors } from '@/lib/chart-colors';
import type { RetirementPlanLimitProjection } from '@/types/retirement-plan';

interface RetirementPlanProjectedLineProps {
  projection: RetirementPlanLimitProjection;
  /** The window's end, the date the projection runs to. */
  through: string;
  currencyCode: string;
}

/**
 * Under a limit's bar: what the schedules still due would bring the year's use
 * to by the window's end, and what that would leave or how far over it goes.
 * Nothing when nothing is scheduled: the bar already says it all.
 */
export function RetirementPlanProjectedLine({ projection, through, currencyCode }: RetirementPlanProjectedLineProps) {
  const t = useTranslations('taxes.retirement');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  if (projection.projected === 0) return null;

  const date = formatDate(through);
  const used = (
    <RetirementPlanProjectedAmount
      value={projection.projectedUsed}
      knownValue={projection.knownProjectedUsed}
      missingCurrencies={projection.projectedUsedMissingCurrencies}
      currencyCode={currencyCode}
    />
  );
  const remaining = projection.projectedRemaining;

  return (
    <p
      className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm text-gray-600 dark:text-gray-400"
      data-testid="limit-projection"
    >
      <span className="inline-flex items-baseline gap-1.5">
        <span
          aria-hidden="true"
          className="inline-block h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: chartColors.projected }}
        />
        <span>{t.rich('projection.usedBy', { date, used: () => used })}</span>
      </span>
      {remaining !== null &&
        (remaining < 0 ? (
          <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
            <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />
            {t('projection.over', { amount: formatCurrency(Math.abs(remaining), currencyCode) })}
          </span>
        ) : (
          <span>{t('projection.left', { amount: formatCurrency(remaining, currencyCode) })}</span>
        ))}
    </p>
  );
}
