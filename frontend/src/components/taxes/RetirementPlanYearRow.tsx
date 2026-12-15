'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRightIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { RetirementPlanAmount } from '@/components/taxes/RetirementPlanAmount';
import { RetirementPlanKindRows } from '@/components/taxes/RetirementPlanKindRows';
import { RetirementPlanLimitBar } from '@/components/taxes/RetirementPlanLimitBar';
import { RetirementPlanUnmatchedTransfers } from '@/components/taxes/RetirementPlanUnmatchedTransfers';
import { Button } from '@/components/ui/Button';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { daysUntilWindowEnds } from '@/lib/retirement-plan-window';
import { planYearHasWarning } from '@/lib/retirement-plan-warnings';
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
}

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
}: RetirementPlanYearRowProps) {
  const t = useTranslations('taxes.retirement');
  const { formatDate } = useDateFormat();
  const today = useFinancialToday();
  const bodyId = useId();
  const daysLeft = daysUntilWindowEnds(summary.window, today);
  const year = String(summary.taxYear);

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
          />
        ))}
        {!open && summary.limits.length === 0 && (
          <dl className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
            {summary.kinds.map((kind) => (
              <div key={kind.kindId} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <dt>{kind.name}</dt>
                <dd>
                  {kind.tracked ? (
                    <RetirementPlanAmount
                      value={kind.total}
                      knownValue={kind.knownTotal}
                      missingCurrencies={kind.missingCurrencies}
                      currencyCode={summary.currencyCode}
                    />
                  ) : (
                    t('kinds.notTracked')
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {open && (
          <>
            <RetirementPlanKindRows
              plan={plan}
              summary={summary}
              taxForms={taxForms}
              brokerageIds={brokerageIds}
              onEditPlan={onEditPlan}
            />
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
