'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { RetirementPlanAmount } from '@/components/taxes/RetirementPlanAmount';
import { RetirementPlanMissingRates } from '@/components/taxes/RetirementPlanMissingRates';
import { RetirementPlanProjectedLine } from '@/components/taxes/RetirementPlanProjectedLine';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { chartColors } from '@/lib/chart-colors';
import { clamp } from '@/lib/clamp';
import { formatNameList } from '@/lib/helpers/format-name-list';
import { isOverLimit } from '@/lib/retirement-plan-warnings';
import type { RetirementPlanLimitProjection, RetirementPlanLimitSummary } from '@/types/retirement-plan';

interface RetirementPlanLimitBarProps {
  limit: RetirementPlanLimitSummary;
  currencyCode: string;
  /** The plan year the bar is for. */
  taxYear: number;
  /** Opens the year form on the plan year whose figure is missing. */
  onEnterFigures: (taxYear: number) => void;
  /** The folded year: the bar with what is used and left, without the captions and repairs. */
  compact?: boolean;
  /** The current plan year: what its schedules still due would add, through `projectedThrough`. */
  projection?: RetirementPlanLimitProjection | null;
  /** The window's end, which the projection runs to. */
  projectedThrough?: string;
}

/** The fraction of the bar to fill, 0 to 1: a display ratio only, never a figure. */
function fillOf(used: number, room: number): number {
  if (room <= 0) return used > 0 ? 1 : 0;
  return clamp(used / room, 0, 1);
}

/**
 * One limit of a plan year: used against the room, what is left or how far
 * over. A year with no figure (or a gap in a cumulative span) shows "Not
 * entered" and what has been used, never a bar against an unknown room.
 */
export function RetirementPlanLimitBar({
  limit,
  currencyCode,
  taxYear,
  onEnterFigures,
  compact = false,
  projection = null,
  projectedThrough,
}: RetirementPlanLimitBarProps) {
  const t = useTranslations('taxes.retirement');
  const locale = useLocale();
  const { formatCurrency } = useNumberFormat();
  const used = (
    <RetirementPlanAmount
      value={limit.used}
      knownValue={limit.knownUsed}
      missingCurrencies={limit.missingCurrencies}
      currencyCode={currencyCode}
    />
  );
  const modeCaption = limit.roomMode === 'CUMULATIVE' ? t('limit.cumulativeCaption') : t('limit.totalCaption');
  const heading = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <h4 className={compact ? 'text-sm text-gray-700 dark:text-gray-300' : 'font-medium text-gray-900 dark:text-gray-100'}>
        {limit.name}
      </h4>
      {!compact && <span className="text-xs text-gray-500 dark:text-gray-400">{modeCaption}</span>}
    </div>
  );
  const projectedLine =
    projection && projectedThrough ? (
      <RetirementPlanProjectedLine projection={projection} through={projectedThrough} currencyCode={currencyCode} />
    ) : null;

  if (limit.room === null && compact) {
    return (
      <div className="space-y-1" data-testid="limit-not-entered">
        {heading}
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-gray-700 dark:text-gray-300">
          <span>{t.rich('limit.usedOnly', { used: () => used })}</span>
          <Badge variant="amber" size="sm">
            {t('limit.notEntered')}
          </Badge>
        </p>
        {projectedLine}
      </div>
    );
  }

  if (limit.room === null) {
    const gap = limit.missingYears.length > 0;
    const missingYear = limit.missingYears[0] ?? taxYear;
    return (
      <div className="space-y-1" data-testid="limit-not-entered">
        {heading}
        <p className="text-sm text-gray-700 dark:text-gray-300">
          <Badge variant="amber" size="sm">
            {t('limit.notEntered')}
          </Badge>{' '}
          {gap ? t('limit.gap', { years: formatNameList(locale, limit.missingYears.map(String)) }) : t('limit.noFigure')}
        </p>
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {t.rich('limit.usedOnly', { used: () => used })}
        </p>
        {projectedLine}
        <RetirementPlanMissingRates currencies={limit.missingCurrencies} currencyCode={currencyCode} />
        <Button variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => onEnterFigures(missingYear)}>
          {t('limit.enterFigure', { year: String(missingYear), limit: limit.name })}
        </Button>
      </div>
    );
  }

  const room = limit.room;
  const counted = limit.used ?? limit.knownUsed;
  const over = isOverLimit(limit);
  const fill = fillOf(counted, room);
  const ariaValue = clamp(counted, 0, Math.max(room, 0));
  // The projected part of the bar, after what is used: a display ratio only.
  const projectedFill =
    projection && projection.projectedUsed !== null && projection.projected !== 0
      ? clamp(fillOf(projection.projectedUsed, room) - fill, 0, 1 - fill)
      : 0;
  const projectedOver =
    projection !== null && projection.projectedRemaining !== null && projection.projectedRemaining < 0;
  const valueText =
    limit.remaining === null
      ? t('limit.ariaPartial', { used: formatCurrency(counted, currencyCode), room: formatCurrency(room, currencyCode) })
      : over
        ? t('limit.ariaOver', {
            used: formatCurrency(counted, currencyCode),
            room: formatCurrency(room, currencyCode),
            over: formatCurrency(Math.abs(limit.remaining), currencyCode),
          })
        : t('limit.ariaLeft', {
            used: formatCurrency(counted, currencyCode),
            room: formatCurrency(room, currencyCode),
            left: formatCurrency(limit.remaining, currencyCode),
          });

  return (
    <div className="space-y-1.5">
      {heading}
      <div
        role="progressbar"
        aria-label={t('limit.barLabel', { limit: limit.name, year: String(taxYear) })}
        aria-valuemin={0}
        aria-valuemax={Math.max(room, 0)}
        aria-valuenow={ariaValue}
        aria-valuetext={valueText}
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
      >
        <div
          className={`h-full motion-reduce:transition-none ${projectedFill > 0 ? 'rounded-l-full' : 'rounded-full'} ${
            over ? 'bg-red-600 dark:bg-red-500' : 'bg-blue-600 dark:bg-blue-500'
          }`}
          style={{ width: `${fill * 100}%` }}
        />
        {projectedFill > 0 && (
          <div
            aria-hidden="true"
            data-testid="limit-bar-projected"
            className={`h-full rounded-r-full ${fill > 0 ? 'border-l-2 border-white dark:border-gray-800' : ''} ${
              projectedOver ? 'bg-amber-400 dark:bg-amber-600' : ''
            }`}
            style={{
              width: `${projectedFill * 100}%`,
              ...(projectedOver ? {} : { backgroundColor: chartColors.projected }),
            }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <span className="text-gray-700 dark:text-gray-300">
          {t.rich('limit.usedOf', { used: () => used, room: formatCurrency(room, currencyCode) })}
        </span>
        {limit.remaining !== null ? (
          over ? (
            <span className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-400">
              <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />
              {t('limit.over', { amount: formatCurrency(Math.abs(limit.remaining), currencyCode) })}
            </span>
          ) : (
            <span className="text-gray-700 dark:text-gray-300">
              {t('limit.left', { amount: formatCurrency(limit.remaining, currencyCode) })}
            </span>
          )
        ) : over ? (
          <span className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-400">
            <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />
            {t('limit.alreadyOver')}
          </span>
        ) : (
          <span className="inline-flex items-baseline gap-1 text-gray-700 dark:text-gray-300">
            {t.rich('limit.remainingUnknownLabel', {
              remaining: () => <UnknownAmount reasonText={t('limit.remainingUnknown')} />,
            })}
          </span>
        )}
      </div>
      {projectedLine}
      {!compact && <RetirementPlanMissingRates currencies={limit.missingCurrencies} currencyCode={currencyCode} />}
    </div>
  );
}
