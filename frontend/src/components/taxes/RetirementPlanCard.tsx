'use client';

import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, TrashIcon } from '@heroicons/react/24/outline';
import { RetirementPlanKindRows } from '@/components/taxes/RetirementPlanKindRows';
import { RetirementPlanLimitBar } from '@/components/taxes/RetirementPlanLimitBar';
import { RetirementPlanUnmatchedTransfers } from '@/components/taxes/RetirementPlanUnmatchedTransfers';
import { RetirementPlanYearForm } from '@/components/taxes/RetirementPlanYearForm';
import { useRetirementPlanYear } from '@/components/taxes/useRetirementPlanYear';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useFormModal } from '@/hooks/useFormModal';
import { retirementPlansApi } from '@/lib/retirement-plans';
import { daysUntilWindowEnds } from '@/lib/retirement-plan-window';
import type { PutRetirementPlanYearData, RetirementPlan, RetirementPlanSummary } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';

interface RetirementPlanCardProps {
  plan: RetirementPlan;
  /** The summary for the plan year today falls in, as the page loaded it. */
  initialSummary: RetirementPlanSummary;
  taxForms: TaxForm[];
  /** The brokerage accounts, which the register has no rows for. */
  brokerageIds: ReadonlySet<string>;
  /** The page's counter: a change re-reads the year this card is showing. */
  refreshVersion: number;
  onEdit: (plan: RetirementPlan) => void;
  onDelete: (plan: RetirementPlan) => void;
  /** A year's figures were saved: the plan as the server now holds it. */
  onPlanChange: (plan: RetirementPlan) => void;
}

const ICON_BUTTON =
  'rounded p-1.5 text-gray-500 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-400 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40 disabled:hover:text-gray-500';
const DANGER_ICON_BUTTON =
  'rounded p-1.5 text-gray-500 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 focus-visible:ring-2 focus-visible:ring-red-500';

/** One plan: its year with a stepper, the window, a bar per limit, a row per kind and the transfers not counted. */
export function RetirementPlanCard({
  plan,
  initialSummary,
  taxForms,
  brokerageIds,
  refreshVersion,
  onEdit,
  onDelete,
  onPlanChange,
}: RetirementPlanCardProps) {
  const t = useTranslations('taxes.retirement');
  const { formatDate } = useDateFormat();
  const today = useFinancialToday();
  const { year, summary, failed, refreshFailed, canStepBack, canStepForward, step, retry, refresh } = useRetirementPlanYear(
    plan.id,
    initialSummary,
    refreshVersion,
  );
  // The plan year the form is open on: the card's own, or the year a gap in a cumulative span names.
  const yearForm = useFormModal<number>();
  const formYear = yearForm.editingItem ?? year;

  const handleYearSubmit = async (data: PutRetirementPlanYearData) => {
    const saved = await retirementPlansApi.putYear(plan.id, formYear, data);
    toast.success(t('toasts.yearSaved', { year: String(formYear) }));
    yearForm.close();
    onPlanChange(saved);
    await refresh();
  };

  const daysLeft = summary ? daysUntilWindowEnds(summary.window, today) : null;
  const titleId = `retirement-plan-${plan.id}`;

  return (
    <section className={`${CARD_CLASS} p-4 sm:p-5`} aria-labelledby={titleId} data-testid="retirement-plan-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {plan.name}
          </h2>
          {plan.holderName && (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('card.holder', { holder: plan.holderName })}</p>
          )}
        </div>
        <div className="flex gap-1">
          <button type="button" className={ICON_BUTTON} onClick={() => onEdit(plan)} aria-label={t('card.editAria', { plan: plan.name })}>
            <PencilIcon className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={DANGER_ICON_BUTTON}
            onClick={() => onDelete(plan)}
            aria-label={t('card.deleteAria', { plan: plan.name })}
          >
            <TrashIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={() => step(-1)}
            disabled={!canStepBack}
            aria-label={t('card.previousYear', { plan: plan.name })}
          >
            <ChevronLeftIcon className="h-5 w-5" aria-hidden="true" />
          </button>
          <span className="min-w-28 text-center font-medium text-gray-900 dark:text-gray-100" aria-live="polite">
            {t('card.planYear', { year: String(year) })}
          </span>
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={() => step(1)}
            disabled={!canStepForward}
            aria-label={t('card.nextYear', { plan: plan.name })}
          >
            <ChevronRightIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {summary && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('card.window', { start: formatDate(summary.window.startDate), end: formatDate(summary.window.endDate) })}
            {daysLeft !== null && (
              <span className="ml-2 font-medium text-amber-700 dark:text-amber-400">
                {daysLeft === 0 ? t('card.endsToday') : t('card.endsIn', { days: daysLeft })}
              </span>
            )}
          </p>
        )}
      </div>

      <div className="mt-4 space-y-5">
        {summary === null && !failed && (
          <div role="status" aria-label={t('card.loadingYear', { year: String(year) })} className="space-y-3">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        )}
        {failed && (
          <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
            <p>{t('card.yearFailed', { year: String(year) })}</p>
            <Button variant="outline" size="sm" className="mt-2 w-full sm:w-auto" onClick={retry}>
              {t('card.retry')}
            </Button>
          </div>
        )}
        {refreshFailed && (
          <div role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
            <p>{t('card.refreshFailed', { year: String(year) })}</p>
            <Button variant="outline" size="sm" className="mt-2 w-full sm:w-auto" onClick={retry}>
              {t('card.retry')}
            </Button>
          </div>
        )}
        {summary && (
          <>
            {plan.accounts.length === 0 && (
              <div className="rounded-md bg-gray-50 p-3 text-sm text-gray-700 dark:bg-gray-700/40 dark:text-gray-300">
                <p>{t('card.noAccounts')}</p>
                <Button variant="outline" size="sm" className="mt-2 w-full sm:w-auto" onClick={() => onEdit(plan)}>
                  {t('card.editPlan')}
                </Button>
              </div>
            )}
            {summary.limits.map((limit) => (
              <RetirementPlanLimitBar
                key={limit.limitId}
                limit={limit}
                currencyCode={summary.currencyCode}
                taxYear={year}
                onEnterFigures={yearForm.openEdit}
              />
            ))}
            <RetirementPlanKindRows
              plan={plan}
              summary={summary}
              taxForms={taxForms}
              brokerageIds={brokerageIds}
              onEditPlan={() => onEdit(plan)}
            />
            <RetirementPlanUnmatchedTransfers
              plan={plan}
              summary={summary}
              brokerageIds={brokerageIds}
              onEditPlan={() => onEdit(plan)}
            />
          </>
        )}
      </div>

      <div className="mt-4">
        <Button variant="outline" className="w-full sm:w-auto" onClick={() => yearForm.openEdit(year)}>
          {t('card.enterFigures', { year: String(year) })}
        </Button>
      </div>

      <Modal
        isOpen={yearForm.showForm}
        onClose={yearForm.close}
        {...yearForm.modalProps}
        maxWidth="lg"
        padding="md"
        title={t('modal.yearTitle', { plan: plan.name, year: String(formYear) })}
      >
        <RetirementPlanYearForm
          key={formYear}
          plan={plan}
          taxYear={formYear}
          onSubmit={handleYearSubmit}
          onCancel={yearForm.close}
          onDirtyChange={yearForm.setFormDirty}
          submitRef={yearForm.formSubmitRef}
        />
      </Modal>
      <UnsavedChangesDialog {...yearForm.unsavedChangesDialog} />
    </section>
  );
}
