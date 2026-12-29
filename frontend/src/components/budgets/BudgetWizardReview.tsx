'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { gainLossColor } from '@/lib/format';
import { transferCategoryIds, wizardStateTotals } from './utils/wizard-totals';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { budgetsApi } from '@/lib/budgets';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { getErrorCode, getErrorMessage } from '@/lib/errors';
import {
  asBudgetDraftRefusal,
  type BudgetDraftRef,
  type BudgetDraftRefusal,
} from '@/lib/budget-wizard-draft';
import { strategyLabel, budgetTypeLabel } from './utils/budget-labels';
import { monthlyToPeriodAmount, wizardLineForBudgetType } from './utils/wizard-period-amount';
import type { WizardState } from './BudgetWizard';
import type { ApplyBudgetBucketData, ApplyBudgetCategoryData } from '@/types/budget';
import { BudgetWizardBucketReview, liveBucketKey, withBucketKey } from './BudgetWizardBuckets';
import { AnnualEquivalent, BudgetWizardAnnualNote } from './BudgetWizardAmounts';
import { CARD_CLASS } from '@/components/ui/Card';
import { wizardCategoryRows } from './utils/wizard-rollups';
import { Badge } from '@/components/ui/Badge';

interface BudgetWizardReviewProps {
  state: WizardState;
  updateState: (updates: Partial<WizardState>) => void;
  onComplete: () => void;
  onBack: () => void;
  /**
   * Saves the draft and names it, so the server creates one budget from it
   * (INV-BUDGET-008): `null` without a draft, `false` when it was not saved.
   */
  saveBeforeCreate?: () => Promise<BudgetDraftRef | null | false>;
  /** The draft can create no budget: it is gone, or another tab changed it. */
  onDraftRefused?: (refusal: BudgetDraftRefusal) => void;
  /** Lines name a category or account that is gone; the wizard lists them. */
  blockedByStaleLines?: boolean;
  disabled?: boolean;
}

export function BudgetWizardReview({
  state,
  onComplete,
  onBack,
  saveBeforeCreate,
  onDraftRefused,
  blockedByStaleLines = false,
  disabled = false,
}: BudgetWizardReviewProps) {
  const t = useTranslations('budgets');
  const { formatCurrency } = useNumberFormat();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const incomeCategories = Array.from(state.selectedCategories.values()).filter(
    (c) => c.isIncome,
  );
  const expenseCategories = Array.from(
    state.selectedCategories.values(),
  ).filter((c) => !c.isIncome);

  const transferEntries = Array.from(state.selectedTransfers.values());
  const incomeTransferEntries = Array.from(
    state.selectedIncomeTransfers?.values() ?? [],
  );

  // A Transfer category's outgoing line counts with the transfers, and an
  // income line's funding is split as the budget splits its actuals
  // (docs/specs/transfer-categories.md sections 6.1 and 6.2).
  // The rows the categories step listed: a folded parent is named by its roll-up.
  const categoryRows = wizardCategoryRows(state.analysisResult, state.foldedCategoryIds);
  const transferTypeIds = transferCategoryIds(categoryRows);
  const isTransferType = (c: ApplyBudgetCategoryData) =>
    c.categoryId !== undefined && transferTypeIds.has(c.categoryId);
  const {
    categoryIncome,
    transferFunding,
    totalIncome,
    totalExpenses,
    totalTransfers,
    net,
  } = wizardStateTotals(state);
  const expenseLineCount = expenseCategories.filter((c) => !isTransferType(c)).length;

  // Every money amount below is monthly. Linked to income, the outgoing lines
  // and the float are percentages, with no period to name and no yearly figure
  // (`wizardLineForBudgetType`); the income lines stay monthly money. The totals
  // mix the two, so they name no period either.
  const isMonthly = !state.incomeLinked;
  const showAnnualColumn = state.budgetType === 'ANNUAL';
  const annualEquivalent = (amount: number) =>
    isMonthly ? <AnnualEquivalent amount={amount} currencyCode={state.currencyCode} /> : null;
  // A phone has no room for the annual column: there the figure sits under the
  // monthly one.
  const annualBelow = (amount: number, isIncome = false) =>
    showAnnualColumn && (isMonthly || isIncome) ? (
      <div className="sm:hidden">
        <AnnualEquivalent amount={amount} currencyCode={state.currencyCode} />
      </div>
    ) : null;
  const annualCell = (amount: number, color: string, isIncome = false) =>
    showAnnualColumn ? (
      <td className={`hidden sm:table-cell py-2 px-4 text-sm text-right ${color}`}>
        {(isMonthly || isIncome) &&
          formatCurrency(
            monthlyToPeriodAmount(amount, state.budgetType, state.currencyCode),
            state.currencyCode,
          )}
      </td>
    ) : null;
  // The column header cannot name the period of a linked budget's income lines,
  // because the percentages share it, so each figure does.
  const incomeAmount = (amount: number) => {
    const formatted = formatCurrency(amount, state.currencyCode);
    return isMonthly ? formatted : t('wizardReview.perMonth', { amount: formatted });
  };

  const unknownLabel = 'Unknown';

  const getCategoryName = (categoryId?: string): string => {
    if (!categoryId) return unknownLabel;
    const cat = categoryRows.find((c) => c.categoryId === categoryId);
    return cat?.categoryName ?? unknownLabel;
  };

  const getTransferName = (accountId?: string): string => {
    if (!accountId) return t('wizardReview.categoryTypes.transfer');
    const transfer = state.analysisResult?.transfers?.find(
      (tr) => tr.accountId === accountId,
    );
    return transfer?.accountName ?? t('wizardReview.categoryTypes.transfer');
  };

  const getIncomeTransferName = (accountId?: string): string => {
    const transfer = state.analysisResult?.incomeTransfers?.find(
      (tr) => tr.accountId === accountId,
    );
    return transfer
      ? t('lineNames.transfersFrom', { name: transfer.accountName })
      : t('wizardReview.categoryTypes.transferIn');
  };
  const isBucket = state.strategy === 'BUCKET';
  const buckets = state.buckets ?? [];

  // Only a Bucket budget sends buckets; a line names its bucket only while that
  // bucket still exists, and an income line never does (the server refuses it).
  const requestLine = (line: ApplyBudgetCategoryData): ApplyBudgetCategoryData =>
    line.bucketKey === undefined
      ? line
      : withBucketKey(line, isBucket ? liveBucketKey(line, buckets) : null);

  const requestBuckets = (): ApplyBudgetBucketData[] =>
    buckets.map((row, index) => ({
      key: row.key,
      name: row.name,
      targetType: row.targetType,
      // An amount target is per budget period, as a line's amount is.
      targetValue:
        row.targetType === 'AMOUNT'
          ? monthlyToPeriodAmount(row.targetValue, state.budgetType, state.currencyCode)
          : row.targetValue,
      carryOver: row.carryOver,
      ...(row.carryCap !== null ? { carryCap: row.carryCap } : {}),
      sortOrder: index,
    }));

  const handleCreate = async () => {
    setIsSubmitting(true);
    try {
      const draft = (await saveBeforeCreate?.()) ?? null;
      if (draft === false) {
        toast.error(t('wizardDraft.createNeedsSave'));
        return;
      }
      const allCategories = [
        ...Array.from(state.selectedCategories.values()),
        ...incomeTransferEntries,
        ...transferEntries,
      ]
        .map(requestLine)
        .map((line) =>
          wizardLineForBudgetType(line, state.budgetType, state.incomeLinked, state.currencyCode),
        );

      const config: Record<string, unknown> = {};
      if (state.excludedAccountIds.length > 0) {
        config.excludedAccountIds = state.excludedAccountIds;
      }
      if (state.transfersInAsIncome) {
        config.transfersInAsIncome = true;
      }

      await budgetsApi.applyGenerated({
        ...(draft ? { draft } : {}),
        name: state.budgetName,
        budgetType: state.budgetType,
        periodStart: state.periodStart,
        strategy: state.strategy ?? undefined,
        currencyCode: state.currencyCode,
        baseIncome: state.baseIncome ?? undefined,
        incomeLinked: state.incomeLinked,
        config: Object.keys(config).length > 0 ? config : undefined,
        categories: allCategories,
        ...(isBucket ? { buckets: requestBuckets() } : {}),
        ...(state.float
          ? {
              // The wizard's thresholds apply to the float as to every line.
              float: {
                // A percentage of income on an income-linked budget.
                amount: state.incomeLinked
                  ? state.float.amount
                  : monthlyToPeriodAmount(state.float.amount, state.budgetType, state.currencyCode),
                rolloverType: state.float.rolloverType,
                alertWarnPercent: state.alertWarnPercent,
                alertCriticalPercent: state.alertCriticalPercent,
              },
            }
          : {}),
      });
      toast.success(t('wizardReview.toasts.created'));
      onComplete();
    } catch (error) {
      const refusal = asBudgetDraftRefusal(getErrorCode(error));
      if (refusal && onDraftRefused) onDraftRefused(refusal);
      else toast.error(getErrorMessage(error, t('wizardReview.toasts.failed')));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
        {t('wizardReview.title')}
      </h3>

      {/* Budget details */}
      <div className={`${CARD_CLASS} p-6`}>
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div>
            <dt className="text-sm text-gray-500 dark:text-gray-400">{t('wizardReview.fields.name')}</dt>
            <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {state.budgetName}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-gray-500 dark:text-gray-400">{t('wizardReview.fields.type')}</dt>
            <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {budgetTypeLabel(t, state.budgetType)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-gray-500 dark:text-gray-400">
              {t('wizardReview.fields.strategy')}
            </dt>
            <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {state.strategy ? strategyLabel(t, state.strategy) : t('wizardReview.strategyNotSelected')}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-gray-500 dark:text-gray-400">
              {t('wizardReview.fields.startDate')}
            </dt>
            <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {state.periodStart}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-gray-500 dark:text-gray-400">
              {t('wizardReview.fields.rollover')}
            </dt>
            <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {state.defaultRolloverType === 'NONE' ? t('wizardReview.rolloverOff') : state.defaultRolloverType.charAt(0) + state.defaultRolloverType.slice(1).toLowerCase()}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-gray-500 dark:text-gray-400">
              {t('wizardReview.fields.alerts')}
            </dt>
            <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {t('wizardReview.alertsValue', { warn: String(state.alertWarnPercent), critical: String(state.alertCriticalPercent) })}
            </dd>
          </div>
          {state.incomeLinked && state.baseIncome && (
            <div>
              <dt className="text-sm text-gray-500 dark:text-gray-400">
                {t('wizardReview.fields.incomeLinked')}
              </dt>
              <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
                {t('wizardReview.perMonth', { amount: formatCurrency(state.baseIncome, state.currencyCode) })}
              </dd>
            </div>
          )}
          {state.excludedAccountIds.length > 0 && (
            <div>
              <dt className="text-sm text-gray-500 dark:text-gray-400">
                {t('wizardReview.fields.excludedAccounts')}
              </dt>
              <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
                {t('wizardReview.accountCount', { count: state.excludedAccountIds.length })}
              </dd>
            </div>
          )}
          {state.transfersInAsIncome && (
            <div>
              <dt className="text-sm text-gray-500 dark:text-gray-400">
                {t('wizardReview.fields.transfersInAsIncome')}
              </dt>
              <dd className="text-sm font-medium text-gray-900 dark:text-gray-100">
                {t('wizardReview.transfersInAsIncomeOn')}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <BudgetWizardAnnualNote state={state} />

      {/* Summary cards */}
      {isMonthly && (
        <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          {t('wizardAmounts.monthlyTotals')}
        </h4>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <div className={`${CARD_CLASS} p-4 text-center`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">
            {t('wizardReview.summaryCards.estIncome')}
          </div>
          <div className="text-lg sm:text-xl font-bold text-green-600 dark:text-green-400">
            {formatCurrency(totalIncome, state.currencyCode)}
          </div>
          {annualEquivalent(totalIncome)}
          <div className="text-xs text-gray-400 dark:text-gray-500">
            {t('funding.parts', {
              income: formatCurrency(categoryIncome, state.currencyCode),
              transfers: formatCurrency(transferFunding, state.currencyCode),
            })}
          </div>
        </div>
        <div className={`${CARD_CLASS} p-4 text-center`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">
            {t('wizardReview.summaryCards.totalExpenses')}
          </div>
          <div className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100">
            {formatCurrency(totalExpenses, state.currencyCode)}
          </div>
          {annualEquivalent(totalExpenses)}
          <div className="text-xs text-gray-400 dark:text-gray-500">
            {t('wizardReview.categoryCount', { count: expenseLineCount })}
          </div>
        </div>
        <div className={`${CARD_CLASS} p-4 text-center`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">
            {t('wizardReview.summaryCards.transfers')}
          </div>
          <div className="text-lg sm:text-xl font-bold text-blue-600 dark:text-blue-400">
            {formatCurrency(totalTransfers, state.currencyCode)}
          </div>
          {annualEquivalent(totalTransfers)}
          <div className="text-xs text-gray-400 dark:text-gray-500">
            {t('wizardReview.accountsCount', { count: transferEntries.length })}
          </div>
        </div>
        <div className={`${CARD_CLASS} p-4 text-center`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">
            {t('wizardReview.summaryCards.remaining')}
          </div>
          <div
            className={`text-lg sm:text-xl font-bold ${
              gainLossColor(net)
            }`}
          >
            {formatCurrency(net, state.currencyCode)}
          </div>
          {annualEquivalent(net)}
        </div>
      </div>

      {isBucket && <BudgetWizardBucketReview state={state} />}

      {/* Category list */}
      <div className={`${CARD_CLASS} overflow-hidden`}>
        <table className="w-full">
          <thead>
            <tr className="bg-gray-100 dark:bg-gray-700/50 border-b border-gray-200 dark:border-gray-700">
              <th className="text-left py-2 px-2 sm:px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                {t('wizardReview.tableHeaders.category')}
              </th>
              <th className="text-right py-2 px-2 sm:px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                {isMonthly ? t('wizardAmounts.monthlyAmount') : t('wizardReview.tableHeaders.amount')}
              </th>
              {showAnnualColumn && (
                <th className="hidden sm:table-cell text-right py-2 px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  {t('wizardAmounts.annualAmount')}
                </th>
              )}
              <th className="hidden sm:table-cell text-right py-2 px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                {t('wizardReview.tableHeaders.type')}
              </th>
            </tr>
          </thead>
          <tbody>
            {incomeCategories.map((cat) => (
              <tr
                key={cat.categoryId}
                className="border-b border-gray-100 dark:border-gray-700 last:border-0"
              >
                <td className="py-2 px-2 sm:px-4 text-sm text-gray-900 dark:text-gray-100">
                  {getCategoryName(cat.categoryId)}
                  {cat.includeSubcategories && (
                    <Badge variant="gray" className="ml-2">{t('categoryRow.includesSubcategories')}</Badge>
                  )}
                </td>
                <td className="py-2 px-2 sm:px-4 text-sm text-right text-green-600 dark:text-green-400">
                  {incomeAmount(cat.amount)}
                  {annualBelow(cat.amount, true)}
                </td>
                {annualCell(cat.amount, 'text-green-600 dark:text-green-400', true)}
                <td className="hidden sm:table-cell py-2 px-4 text-sm text-right text-gray-500 dark:text-gray-400">
                  {t('wizardReview.categoryTypes.income')}
                </td>
              </tr>
            ))}
            {incomeTransferEntries.map((entry) => (
              <tr
                key={`in-${entry.transferAccountId}`}
                className="border-b border-gray-100 dark:border-gray-700 last:border-0"
              >
                <td className="py-2 px-2 sm:px-4 text-sm text-gray-900 dark:text-gray-100">
                  {getIncomeTransferName(entry.transferAccountId)}
                </td>
                <td className="py-2 px-2 sm:px-4 text-sm text-right text-green-600 dark:text-green-400">
                  {incomeAmount(entry.amount)}
                  {annualBelow(entry.amount, true)}
                </td>
                {annualCell(entry.amount, 'text-green-600 dark:text-green-400', true)}
                <td className="hidden sm:table-cell py-2 px-4 text-sm text-right text-gray-500 dark:text-gray-400">
                  {t('wizardReview.categoryTypes.transferIn')}
                </td>
              </tr>
            ))}
            {expenseCategories
              .sort((a, b) => b.amount - a.amount)
              .map((cat, idx) => (
                <tr
                  key={cat.categoryId ?? `__expense-${idx}`}
                  className="border-b border-gray-100 dark:border-gray-700 last:border-0"
                >
                  <td className="py-2 px-2 sm:px-4 text-sm text-gray-900 dark:text-gray-100">
                    {getCategoryName(cat.categoryId)}
                    {cat.includeSubcategories && (
                      <Badge variant="gray" className="ml-2">{t('categoryRow.includesSubcategories')}</Badge>
                    )}
                  </td>
                  <td className={`py-2 px-2 sm:px-4 text-sm text-right ${isTransferType(cat) ? 'text-blue-600 dark:text-blue-400' : 'text-gray-900 dark:text-gray-100'}`}>
                    {formatCurrency(cat.amount, state.currencyCode)}
                    {annualBelow(cat.amount)}
                  </td>
                  {annualCell(cat.amount, isTransferType(cat) ? 'text-blue-600 dark:text-blue-400' : 'text-gray-900 dark:text-gray-100')}
                  <td className={`hidden sm:table-cell py-2 px-4 text-sm text-right ${isTransferType(cat) ? 'text-blue-500 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400'}`}>
                    {isTransferType(cat)
                      ? t('wizardReview.categoryTypes.transfer')
                      : t('wizardReview.categoryTypes.expense')}
                  </td>
                </tr>
              ))}
            {state.float && (
              <tr className="border-b border-gray-100 dark:border-gray-700 last:border-0">
                <td className="py-2 px-2 sm:px-4 text-sm text-gray-900 dark:text-gray-100">
                  {t('lineNames.float')}
                </td>
                <td className="py-2 px-2 sm:px-4 text-sm text-right text-gray-900 dark:text-gray-100">
                  {formatCurrency(state.float.amount, state.currencyCode)}
                  {annualBelow(state.float.amount)}
                </td>
                {annualCell(state.float.amount, 'text-gray-900 dark:text-gray-100')}
                <td className="hidden sm:table-cell py-2 px-4 text-sm text-right text-gray-500 dark:text-gray-400">
                  {t('wizardReview.categoryTypes.expense')}
                </td>
              </tr>
            )}
            {transferEntries
              .sort((a, b) => b.amount - a.amount)
              .map((entry) => (
                <tr
                  key={entry.transferAccountId}
                  className="border-b border-gray-100 dark:border-gray-700 last:border-0"
                >
                  <td className="py-2 px-2 sm:px-4 text-sm text-gray-900 dark:text-gray-100">
                    {getTransferName(entry.transferAccountId)}
                  </td>
                  <td className="py-2 px-2 sm:px-4 text-sm text-right text-blue-600 dark:text-blue-400">
                    {formatCurrency(entry.amount, state.currencyCode)}
                    {annualBelow(entry.amount)}
                  </td>
                  {annualCell(entry.amount, 'text-blue-600 dark:text-blue-400')}
                  <td className="hidden sm:table-cell py-2 px-4 text-sm text-right text-blue-500 dark:text-blue-400">
                    {t('wizardReview.categoryTypes.transfer')}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {/* Actions */}
      <div className="flex justify-between pt-4 border-t border-gray-200 dark:border-gray-700">
        <Button variant="outline" onClick={onBack} disabled={isSubmitting}>
          {t('wizard.back')}
        </Button>
        <Button
          onClick={handleCreate}
          isLoading={isSubmitting}
          disabled={disabled || blockedByStaleLines}
        >
          {t('wizardReview.createButton')}
        </Button>
      </div>
    </div>
  );
}
