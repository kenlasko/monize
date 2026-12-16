'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRightIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { RetirementPlanKindRows } from '@/components/taxes/RetirementPlanKindRows';
import { RetirementPlanKindTotals } from '@/components/taxes/RetirementPlanKindTotals';
import { RetirementPlanLimitBar } from '@/components/taxes/RetirementPlanLimitBar';
import { RetirementPlanScheduledContributions } from '@/components/taxes/RetirementPlanScheduledContributions';
import { RetirementPlanUnmatchedTransfers } from '@/components/taxes/RetirementPlanUnmatchedTransfers';
import { Button } from '@/components/ui/Button';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { daysUntilWindowEnds } from '@/lib/retirement-plan-window';
import { planYearHasWarning } from '@/lib/retirement-plan-warnings';
import type { Account } from '@/types/account';
import type { RetirementPlan, RetirementPlanSummary } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';

interface RetirementPlanYearRowProps {
  plan: RetirementPlan;
  summary: RetirementPlanSummary;
  open: boolean;
  onToggle: () => void;
  taxForms: TaxForm[];
  /** The brokerage accounts, which the register has no rows for. */
  brokerageIds: ReadonlySet<string>;
  /** Opens the year form on a plan year: this one, or the year a cumulative limit's gap names. */
  onEnterFigures: (taxYear: number) => void;
  onEditPlan: () => void;
  /** On the current year: next year, when its figures can be entered from here. */
  nextYear?: number | null;
  /** The owner's accounts, to name a schedule's. */
  accounts?: readonly Account[];
  /** A schedule was changed from the year: the page re-reads the years. */
  onScheduleChanged?: () => void;
}

const BOX_CLASS = 'rounded-md border border-gray-200 p-3 dark:border-gray-700';

/**
 * One plan year. Folded, it is a bar per limit with what is used and left (a
 * plan with no limits shows each kind's total instead); open, the window, the
 * full bars, a row per kind and the transfers not counted. A year with
 * anything to look into carries a warning mark beside its heading.
 */
export function RetirementPlanYearRow({
  plan,
  summary,
  open,
  onToggle,
  taxForms,
  brokerageIds,
  onEnterFigures,
  onEditPlan,
  nextYear = null,
  accounts = [],
  onScheduleChanged = () => {},
}: RetirementPlanYearRowProps) {
  const t = useTranslations('taxes.retirement');
  const { formatDate } = useDateFormat();
  const today = useFinancialToday();
  const bodyId = useId();
  const daysLeft = daysUntilWindowEnds(summary.window, today);
  const year = String(summary.taxYear);
  const { projection } = summary;
  const kindRows = (
    <RetirementPlanKindRows
      plan={plan}
      summary={summary}
      taxForms={taxForms}
      brokerageIds={brokerageIds}
      onEditPlan={onEditPlan}
    />
  );

  return (
    <li className="py-3 first:pt-0" data-testid="plan-year">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-1.5">
          <h3>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
              className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 font-medium text-gray-900 hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-100 dark:hover:text-blue-400"
            >
              <ChevronRightIcon
                className={`h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
                aria-hidden="true"
              />
              {t('card.planYear', { year })}
            </button>
          </h3>
          {planYearHasWarning(summary) && (
            <InfoTooltip
              usePortal
              text={t(open ? 'card.warningOpen' : 'card.warning', { year })}
              trigger={
                <ExclamationTriangleIcon className="h-5 w-5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
              }
            />
          )}
        </div>
        {daysLeft !== null && (
          <span className="text-sm font-medium text-amber-700 dark:text-amber-400">
            {daysLeft === 0 ? t('card.endsToday') : t('card.endsIn', { days: daysLeft })}
          </span>
        )}
      </div>

      <div id={bodyId} className={open ? 'mt-2 space-y-5' : 'mt-2 space-y-3'}>
        {open && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('card.window', {
              start: formatDate(summary.window.startDate),
              end: formatDate(summary.window.endDate),
            })}
          </p>
        )}
        {summary.limits.map((limit) => (
          <RetirementPlanLimitBar
            key={limit.limitId}
            limit={limit}
            currencyCode={summary.currencyCode}
            taxYear={summary.taxYear}
            onEnterFigures={onEnterFigures}
            compact={!open}
            projection={projection?.limits.find((p) => p.limitId === limit.limitId) ?? null}
            projectedThrough={projection?.through}
          />
        ))}
        {!open && summary.limits.length === 0 && <RetirementPlanKindTotals summary={summary} />}
        {open && (
          <>
            {projection ? (
              // The current year: the kinds and the schedules side by side, half each on a wide screen.
              <div className="grid gap-4 lg:grid-cols-2">
                <div className={BOX_CLASS}>{kindRows}</div>
                <div className={BOX_CLASS}>
                  <RetirementPlanScheduledContributions
                    plan={plan}
                    summary={summary}
                    projection={projection}
                    accounts={accounts}
                    onScheduleChanged={onScheduleChanged}
                  />
                </div>
              </div>
            ) : (
              kindRows
            )}
            <RetirementPlanUnmatchedTransfers
              plan={plan}
              summary={summary}
              brokerageIds={brokerageIds}
              onEditPlan={onEditPlan}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => onEnterFigures(summary.taxYear)}
              >
                {t('card.enterFigures', { year })}
              </Button>
              {nextYear !== null && (
                <Button variant="outline" className="w-full sm:w-auto" onClick={() => onEnterFigures(nextYear)}>
                  {t('card.enterFigures', { year: String(nextYear) })}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
}
