'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { RetirementPlanKindTotals } from '@/components/taxes/RetirementPlanKindTotals';
import { RetirementPlanLimitBar } from '@/components/taxes/RetirementPlanLimitBar';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useWidgetConfig } from '@/hooks/useWidgetConfig';
import { retirementPlansApi } from '@/lib/retirement-plans';
import { daysUntilWindowEnds } from '@/lib/retirement-plan-window';
import { planYearHasWarning } from '@/lib/retirement-plan-warnings';
import type { RetirementPlanSummary } from '@/types/retirement-plan';
import { WidgetCard, WidgetConfigRow, WidgetMessage } from './WidgetCard';
import { RETIREMENT_PLANS_DEFAULT, type RetirementPlansConfig } from './widget-config';

const WIDGET_ID = 'retirement-plans';
const PAGE_HREF = '/taxes/retirement-accounts';

/**
 * The plans the widget shows: the chosen ones, in the server's order. Every
 * plan when none is chosen, and also when every chosen plan has since been
 * deleted, so the widget never empties itself over a stale setting.
 */
export function plansToShow(
  summaries: readonly RetirementPlanSummary[],
  planIds: readonly string[],
): RetirementPlanSummary[] {
  if (planIds.length === 0) return [...summaries];
  const chosen = summaries.filter((s) => planIds.includes(s.planId));
  return chosen.length > 0 ? chosen : [...summaries];
}

interface RetirementPlansWidgetProps {
  /** This copy's instance key, which its settings are stored under; the widget's own id by default. */
  widgetId?: string;
  isLoading: boolean;
}

/**
 * Each plan's current plan year, as the Retirement Accounts page folds it: a
 * bar per limit with what is used and left (or each kind's total for a plan
 * with no limits), the warning mark the page uses, and a note when the
 * contribution window ends soon. Every figure is the server's, in the plan's
 * own currency; plans are never summed across currencies.
 */
export function RetirementPlansWidget({ widgetId = WIDGET_ID, isLoading: parentLoading }: RetirementPlansWidgetProps) {
  const t = useTranslations('dashboard');
  const router = useRouter();
  const { config, updateConfig } = useWidgetConfig<RetirementPlansConfig>(widgetId, RETIREMENT_PLANS_DEFAULT);
  const [summaries, setSummaries] = useState<RetirementPlanSummary[] | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (parentLoading) return;
    let cancelled = false;
    retirementPlansApi
      .currentSummaries()
      .then((result) => {
        if (cancelled) return;
        setSummaries(result);
        setHasError(false);
      })
      .catch(() => {
        if (!cancelled) setHasError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [parentLoading]);

  const shown = useMemo(() => (summaries ? plansToShow(summaries, config.planIds) : []), [summaries, config.planIds]);

  const planLabel = (s: RetirementPlanSummary) =>
    s.holderName ? t('retirementPlans.planWithHolder', { name: s.name, holder: s.holderName }) : s.name;

  const configControls =
    summaries && summaries.length > 1 ? (
      <WidgetConfigRow label={t('retirementPlans.plans')}>
        <MultiSelect
          ariaLabel={t('retirementPlans.plans')}
          placeholder={t('retirementPlans.allPlans')}
          options={summaries.map((s) => ({ value: s.planId, label: planLabel(s) }))}
          value={config.planIds.filter((id) => summaries.some((s) => s.planId === id))}
          onChange={(planIds) => updateConfig({ planIds })}
        />
      </WidgetConfigRow>
    ) : undefined;

  const goToPage = () => router.push(PAGE_HREF);

  let body;
  if (parentLoading || (summaries === null && !hasError)) {
    body = (
      <div className="animate-pulse skeleton-shimmer space-y-4" data-testid="retirement-plans-loading">
        {[1, 2].map((i) => (
          <div key={i} className="h-12 rounded bg-gray-200 dark:bg-gray-700" />
        ))}
      </div>
    );
  } else if (hasError) {
    body = (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        {t('retirementPlans.loadFailed')}
      </p>
    );
  } else if (shown.length === 0) {
    body = (
      <WidgetMessage>
        {t.rich('retirementPlans.empty', {
          link: (chunks) => (
            <Link href={PAGE_HREF} className="text-blue-600 hover:underline dark:text-blue-400">
              {chunks}
            </Link>
          ),
        })}
      </WidgetMessage>
    );
  } else {
    body = (
      <ul className={TABLE_BODY_CLASS}>
        {shown.map((summary) => (
          <PlanRow key={summary.planId} summary={summary} label={planLabel(summary)} onEnterFigures={goToPage} />
        ))}
      </ul>
    );
  }

  return (
    <WidgetCard
      title={t('retirementPlans.title')}
      titleHref={PAGE_HREF}
      widgetId={widgetId}
      configControls={configControls}
      configTitle={t('retirementPlans.title')}
    >
      {body}
    </WidgetCard>
  );
}

function PlanRow({
  summary,
  label,
  onEnterFigures,
}: {
  summary: RetirementPlanSummary;
  label: string;
  onEnterFigures: () => void;
}) {
  const t = useTranslations('dashboard');
  const today = useFinancialToday();
  const daysLeft = daysUntilWindowEnds(summary.window, today);
  const year = String(summary.taxYear);

  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid="retirement-plan-row">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <h3 className="truncate font-medium text-gray-900 dark:text-gray-100">{label}</h3>
          {planYearHasWarning(summary) && (
            <InfoTooltip
              usePortal
              text={t('retirementPlans.warning', { plan: summary.name, year })}
              trigger={
                <ExclamationTriangleIcon className="h-5 w-5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
              }
            />
          )}
        </div>
        <span
          className={`text-xs ${
            daysLeft !== null ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'
          }`}
        >
          {daysLeft === null
            ? t('retirementPlans.planYear', { year })
            : daysLeft === 0
              ? t('retirementPlans.endsToday', { year })
              : t('retirementPlans.endsIn', { year, days: daysLeft })}
        </span>
      </div>
      <div className="space-y-3">
        {summary.limits.map((limit) => (
          <RetirementPlanLimitBar
            key={limit.limitId}
            limit={limit}
            currencyCode={summary.currencyCode}
            taxYear={summary.taxYear}
            onEnterFigures={onEnterFigures}
            compact
            projection={summary.projection?.limits.find((p) => p.limitId === limit.limitId) ?? null}
            projectedThrough={summary.projection?.through}
          />
        ))}
        {summary.limits.length === 0 && <RetirementPlanKindTotals summary={summary} />}
      </div>
    </li>
  );
}
