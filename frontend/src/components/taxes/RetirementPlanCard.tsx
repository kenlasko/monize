'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { ChevronDownIcon, ExclamationTriangleIcon, PencilIcon, TrashIcon } from '@heroicons/react/24/outline';
import { RetirementPlanYearForm } from '@/components/taxes/RetirementPlanYearForm';
import { RetirementPlanYearRow } from '@/components/taxes/RetirementPlanYearRow';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useFormModal } from '@/hooks/useFormModal';
import { earlierPlanYears, nextPlanYear } from '@/lib/retirement-plan-window';
import { planYearHasWarning } from '@/lib/retirement-plan-warnings';
import { retirementPlansApi } from '@/lib/retirement-plans';
import { isPlanYearOpen, useRetirementPlanYearsStore } from '@/store/retirementPlanYearsStore';
import type { Account } from '@/types/account';
import type { PutRetirementPlanYearData, RetirementPlan, RetirementPlanYears } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';

interface RetirementPlanCardProps {
  plan: RetirementPlan;
  /** The plan's years, as the page's latest load answers them. */
  planYears: RetirementPlanYears;
  taxForms: TaxForm[];
  /** The brokerage accounts, which the register has no rows for. */
  brokerageIds: ReadonlySet<string>;
  onEdit: (plan: RetirementPlan) => void;
  onDelete: (plan: RetirementPlan) => void;
  /** A year's figures were saved: the plan as the server now holds it. The page re-reads the years. */
  onYearSaved: (plan: RetirementPlan) => void;
  /** The owner's accounts, to name a scheduled contribution's. */
  accounts?: readonly Account[];
  /** A scheduled contribution was changed from the plan: the page re-reads the years. */
  onScheduleChanged?: () => void;
}

const ICON_BUTTON =
  'rounded p-1.5 text-gray-500 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-400 focus-visible:ring-2 focus-visible:ring-blue-500';
const DANGER_ICON_BUTTON =
  'rounded p-1.5 text-gray-500 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 focus-visible:ring-2 focus-visible:ring-red-500';

/**
 * One plan. It shows the current plan year alone until the reader asks for the
 * others: then a row for each year, newest first, and the figures of a year
 * before the first one. Next year's figures are entered from the current year.
 */
export function RetirementPlanCard({
  plan,
  planYears,
  taxForms,
  brokerageIds,
  onEdit,
  onDelete,
  onYearSaved,
  accounts = [],
  onScheduleChanged,
}: RetirementPlanCardProps) {
  const t = useTranslations('taxes.retirement');
  const { currentYear, years } = planYears;
  const choices = useRetirementPlanYearsStore((state) => state.choices);
  const setYearOpen = useRetirementPlanYearsStore((state) => state.setYearOpen);
  const othersShown = useRetirementPlanYearsStore((state) => state.othersShown[plan.id] === true);
  const setOthersShown = useRetirementPlanYearsStore((state) => state.setOthersShown);
  const yearsId = useId();
  const shownYears = othersShown ? years : years.filter((summary) => summary.taxYear === currentYear);
  const hiddenWarning = !othersShown && years.some((year) => year.taxYear !== currentYear && planYearHasWarning(year));
  const toggleOthers = () => setOthersShown(plan.id, !othersShown);
  const nextYear = nextPlanYear(currentYear);
  // Once next year has a row of its own on screen, its figures are entered there.
  const nextYearToEnter = shownYears.some((year) => year.taxYear === nextYear) ? null : nextYear;
  // The plan year the form is open on.
  const yearForm = useFormModal<number>();
  const formYear = yearForm.editingItem ?? currentYear;

  const earlierYears = earlierPlanYears(
    years.map((summary) => summary.taxYear),
    currentYear,
  );
  const [chosenYear, setChosenYear] = useState<number | null>(null);
  // A year saved or contributed to since it was chosen may now be listed above.
  const earlierYear = chosenYear !== null && earlierYears.includes(chosenYear) ? chosenYear : (earlierYears[0] ?? null);

  const handleYearSubmit = async (data: PutRetirementPlanYearData) => {
    const saved = await retirementPlansApi.putYear(plan.id, formYear, data);
    toast.success(t('toasts.yearSaved', { year: String(formYear) }));
    yearForm.close();
    onYearSaved(saved);
  };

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
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={toggleOthers}
            aria-expanded={othersShown}
            aria-controls={yearsId}
            aria-label={t(othersShown ? 'card.hideOthersAria' : 'card.showOthersAria', { plan: plan.name })}
          >
            <ChevronDownIcon
              className={`h-5 w-5 transition-transform motion-reduce:transition-none ${othersShown ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {plan.accounts.length === 0 && (
        <div className="mt-3 rounded-md bg-gray-50 p-3 text-sm text-gray-700 dark:bg-gray-700/40 dark:text-gray-300">
          <p>{t('card.noAccounts')}</p>
          <Button variant="outline" size="sm" className="mt-2 w-full sm:w-auto" onClick={() => onEdit(plan)}>
            {t('card.editPlan')}
          </Button>
        </div>
      )}

      <ul id={yearsId} className={`${TABLE_BODY_CLASS} mt-4`}>
        {shownYears.map((summary) => {
          const open = isPlanYearOpen(choices, plan.id, summary.taxYear, currentYear);
          return (
            <RetirementPlanYearRow
              key={summary.taxYear}
              plan={plan}
              summary={summary}
              open={open}
              onToggle={() => setYearOpen(plan.id, summary.taxYear, !open)}
              taxForms={taxForms}
              brokerageIds={brokerageIds}
              onEnterFigures={yearForm.openEdit}
              nextYear={summary.taxYear === currentYear ? nextYearToEnter : null}
              onEditPlan={() => onEdit(plan)}
              accounts={accounts}
              onScheduleChanged={onScheduleChanged}
            />
          );
        })}
      </ul>

      <div className="flex items-center gap-2 border-t border-gray-200 pt-3 dark:border-gray-700">
        <Button
          variant="outline"
          size="sm"
          className="w-full gap-1 sm:w-auto"
          aria-expanded={othersShown}
          aria-controls={yearsId}
          onClick={toggleOthers}
        >
          <ChevronDownIcon
            className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${othersShown ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
          {othersShown ? t('card.hideOtherYears') : t('card.showOtherYears')}
        </Button>
        {hiddenWarning && (
          <InfoTooltip
            usePortal
            text={t('card.otherYearsWarning')}
            trigger={<ExclamationTriangleIcon className="h-5 w-5 text-amber-500 dark:text-amber-400" aria-hidden="true" />}
          />
        )}
      </div>

      {othersShown && earlierYear !== null && (
        <div className="pt-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-full sm:w-40">
              <Select
                id={`retirement-plan-earlier-year-${plan.id}`}
                label={t('card.earlierYear')}
                options={earlierYears.map((year) => ({ value: String(year), label: String(year) }))}
                value={String(earlierYear)}
                onChange={(event) => setChosenYear(Number(event.target.value))}
              />
            </div>
            <Button variant="outline" className="w-full sm:w-auto" onClick={() => yearForm.openEdit(earlierYear)}>
              {t('card.enterFigures', { year: String(earlierYear) })}
            </Button>
          </div>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('card.earlierYearHelp')}</p>
        </div>
      )}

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
