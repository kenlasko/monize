'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/layout/PageHeader';
import { BudgetBackLink } from '@/components/budgets/BudgetBackLink';
import { BudgetPlanTable, type PlanLine } from '@/components/budgets/BudgetPlanTable';
import {
  BudgetPlanActionDialog,
  type PlanActionMode,
  type PlanActionRequest,
} from '@/components/budgets/BudgetPlanActionDialog';
import { budgetLineName } from '@/components/budgets/utils/budget-line-name';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { ReportError } from '@/components/reports/ReportError';
import { CARD_CLASS } from '@/components/ui/Card';
import { useReportData } from '@/hooks/useReportData';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { budgetsApi } from '@/lib/budgets';
import { getErrorMessage } from '@/lib/errors';
import { entryDecimalPlaces, moneyDecimalsForCurrency } from '@/lib/format';
import {
  budgetPlanEditable,
  copyActualsIntoPlan,
  linePlanEditable,
  planChanges,
  planMonths,
  planTotals,
  withPlanEdits,
  withoutSaved,
  type PlanDraft,
} from '@/lib/budget-plan';

interface BudgetAnnualPlanProps {
  budgetId: string;
}

/**
 * The annual plan of one budget (docs/specs/budget-monthly-plan.md): every
 * line's twelve months of a year, edited in a draft and written in one save.
 * One amount can be applied to a range of months of the selected lines, and a
 * year's actuals copied in (this year's, or last year's as a starting point).
 */
export function BudgetAnnualPlan({ budgetId }: BudgetAnnualPlanProps) {
  const t = useTranslations('budgets');
  const router = useRouter();
  const { formatCurrency } = useNumberFormat();
  const today = useFinancialToday();
  const [year, setYear] = useState(() => Number(today.slice(0, 4)));
  const [draft, setDraft] = useState<PlanDraft>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<PlanActionMode | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const {
    data: budget,
    isLoading,
    error,
    reload,
    setData: adoptBudget,
  } = useReportData(() => budgetsApi.getById(budgetId), [budgetId]);

  const months = useMemo(() => planMonths(year), [year]);
  const lines = useMemo(() => budget?.categories ?? [], [budget]);
  const currencyCode = budget?.currencyCode ?? '';
  const decimals = moneyDecimalsForCurrency(currencyCode);

  const planLines = useMemo(() => {
    if (!budget) return { income: [] as PlanLine[], expense: [] as PlanLine[] };
    const labels = {
      transfersFrom: (name: string) => t('lineNames.transfersFrom', { name }),
      unknown: t('lineNames.unknown'),
      float: t('lineNames.float'),
    };
    const rows: PlanLine[] = lines
      .map((line) => ({
        line,
        name: budgetLineName(line, labels),
        editable: linePlanEditable(budget, line),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      income: rows.filter((r) => r.line.isIncome),
      expense: rows.filter((r) => !r.line.isIncome),
    };
  }, [budget, lines, t]);

  const totals = useMemo(
    () => planTotals(lines, draft, months, decimals),
    [lines, draft, months, decimals],
  );
  const changes = useMemo(() => planChanges(lines, draft), [lines, draft]);

  const formatAmount = (amount: number) => formatCurrency(amount, currencyCode);

  const toggle = (lineId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });
  const toggleAll = (lineIds: readonly string[], select: boolean) =>
    setSelected(select ? new Set(lineIds) : new Set());

  const applyAction = async (request: PlanActionRequest) => {
    const lineIds = [...selected];
    if (request.mode === 'fill') {
      const values = Object.fromEntries(request.months.map((m) => [m, request.amount ?? 0]));
      setDraft((prev) => lineIds.reduce((acc, id) => withPlanEdits(acc, id, values), prev));
      setDialog(null);
      return;
    }
    setIsApplying(true);
    try {
      const sourceYear = request.source === 'lastYear' ? year - 1 : year;
      const report = await budgetsApi.getAnnualReport(budgetId, sourceYear);
      const { draft: next, skippedUnknown, skippedFuture } = copyActualsIntoPlan(
        draft,
        report,
        lineIds,
        request.months,
        today.slice(0, 7),
      );
      setDraft(next);
      if (skippedUnknown > 0) {
        toast(t('plan.copySkippedUnknown', { count: skippedUnknown }));
      }
      if (skippedFuture > 0) {
        toast(t('plan.copySkippedFuture', { count: skippedFuture }));
      }
      setDialog(null);
    } catch (err) {
      toast.error(getErrorMessage(err, t('plan.copyFailed')));
    } finally {
      setIsApplying(false);
    }
  };

  const save = async () => {
    if (changes.length === 0) return;
    setIsSaving(true);
    try {
      const sent = changes;
      const saved = await budgetsApi.savePlan(budgetId, sent);
      adoptBudget(saved);
      // Only what was sent: a cell typed while the save was in flight stays.
      setDraft((prev) => withoutSaved(prev, sent));
      toast.success(t('plan.saved'));
    } catch (err) {
      toast.error(getErrorMessage(err, t('plan.saveFailed')));
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading && !budget) return <LoadingSpinner />;
  if (error || !budget) return <ReportError onRetry={reload} />;

  const editable = budgetPlanEditable(budget);

  return (
    <>
      <BudgetBackLink href={`/budgets/${budgetId}`} label={t('plan.backToBudget')} />
      <PageHeader
        title={t('plan.title')}
        subtitle={t('plan.subtitle', { name: budget.name, currency: currencyCode })}
        help="budgetPlan"
        actions={
          editable ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1" role="group" aria-label={t('plan.yearLabel')}>
                <Button variant="outline" size="sm" onClick={() => setYear((y) => y - 1)} aria-label={t('plan.previousYear')}>
                  &lsaquo;
                </Button>
                <span className="min-w-[4rem] text-center text-sm font-medium text-gray-900 dark:text-gray-100">
                  {year}
                </span>
                <Button variant="outline" size="sm" onClick={() => setYear((y) => y + 1)} aria-label={t('plan.nextYear')}>
                  &rsaquo;
                </Button>
              </div>
              <Button variant="outline" disabled={selected.size === 0} onClick={() => setDialog('fill')}>
                {t('plan.fill')}
              </Button>
              <Button variant="outline" disabled={selected.size === 0} onClick={() => setDialog('copy')}>
                {t('plan.copyActuals')}
              </Button>
              <Button variant="outline" disabled={changes.length === 0 || isSaving} onClick={() => setDraft({})}>
                {t('plan.discard')}
              </Button>
              <Button onClick={save} isLoading={isSaving} disabled={changes.length === 0}>
                {t('plan.save')}
              </Button>
            </div>
          ) : undefined
        }
      />
      {!editable ? (
        <div className={`${CARD_CLASS} p-6`}>
          <EmptyState
            title={t('plan.notFixedTitle')}
            description={t('plan.notFixedDescription')}
            action={
              <Button variant="outline" onClick={() => router.push(`/budgets/${budgetId}/edit`)}>
                {t('plan.editBudget')}
              </Button>
            }
          />
        </div>
      ) : (
        <div className={`${CARD_CLASS} p-2 sm:p-4`}>
          <p className="mb-3 px-2 text-xs text-gray-500 dark:text-gray-400">{t('plan.hint')}</p>
          <BudgetPlanTable
            months={months}
            income={planLines.income}
            expense={planLines.expense}
            draft={draft}
            totals={totals}
            decimalPlaces={entryDecimalPlaces(currencyCode)}
            selected={selected}
            onToggle={toggle}
            onToggleAll={toggleAll}
            onCellChange={(lineId, month, amount) =>
              setDraft((prev) => withPlanEdits(prev, lineId, { [month]: amount }))
            }
            formatCurrency={formatAmount}
          />
          {changes.length > 0 && (
            <p className="mt-3 px-2 text-xs text-gray-500 dark:text-gray-400" role="status">
              {t('plan.unsaved', { count: changes.length })}
            </p>
          )}
        </div>
      )}
      {dialog && (
        <BudgetPlanActionDialog
          mode={dialog}
          months={months}
          lineCount={selected.size}
          decimalPlaces={entryDecimalPlaces(currencyCode)}
          isApplying={isApplying}
          onApply={applyAction}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
