'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Sparkline } from './Sparkline';
import { getCurrencySymbol, formatAmount, getDecimalPlacesForCurrency, gainLossColor, roundToDecimals } from '@/lib/format';
import { parseLocaleNumber, formatNumberForEdit } from '@/lib/number-parse';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { WizardState } from './BudgetWizard';
import type {
  ApplyBudgetCategoryData,
  BudgetProfile,
  CategoryAnalysis,
  CategoryGroup,
  TransferAnalysis,
} from '@/types/budget';
import {
  BudgetWizardBucketSelect,
  BudgetWizardBucketTallyCard,
  BudgetWizardBucketsPanel,
  liveBucketKey,
  tallyBudgetWizardBuckets,
  withBucketKey,
} from './BudgetWizardBuckets';
import { BudgetWizardTableHead, useWizardTableSort } from './BudgetWizardTableHead';
import { CARD_CLASS } from '@/components/ui/Card';
import { transferCategoryIds, wizardEffectiveGroup, wizardPlannedTotals, wizardStartGroupField } from './utils/wizard-totals';
import {
  foldCategory,
  rollupsByParent,
  unfoldCategory,
  wizardCategoryRows,
  type WizardCategoryRow,
} from './utils/wizard-rollups';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';

function BudgetAmountInput({
  categoryId,
  amount,
  currencyCode,
  onChange,
}: {
  categoryId: string;
  amount: number;
  currencyCode: string;
  onChange: (categoryId: string, amount: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');

  const { numberSeparators } = useNumberFormat();
  const decimals = getDecimalPlacesForCurrency(currencyCode);
  const displayValue = editing ? editValue : formatAmount(amount, decimals);

  return (
    <div className="relative flex items-center">
      <span className="absolute left-1.5 sm:left-2 text-sm text-gray-500 dark:text-gray-400 pointer-events-none">
        {getCurrencySymbol(currencyCode)}
      </span>
      <input
        type="text"
        inputMode="decimal"
        value={displayValue}
        onFocus={() => {
          setEditing(true);
          setEditValue(formatNumberForEdit(amount, decimals, numberSeparators));
        }}
        onBlur={() => {
          setEditing(false);
          const parsed = parseLocaleNumber(editValue, numberSeparators);
          if (parsed !== undefined && parsed >= 0) {
            onChange(categoryId, roundToDecimals(parsed, decimals));
          }
        }}
        onChange={(e) => {
          if (editing) {
            setEditValue(e.target.value);
          }
        }}
        className="w-full h-7 text-right rounded border border-gray-300 pl-4 pr-1 sm:pl-6 sm:pr-2 py-0 text-sm leading-7 focus:ring-1 focus:ring-blue-500 focus:outline-none dark:bg-gray-700 dark:border-gray-600 dark:text-gray-100"
      />
    </div>
  );
}

interface BudgetWizardCategoriesProps {
  state: WizardState;
  updateState: (updates: Partial<WizardState>) => void;
  onNext: () => void;
  onBack: () => void;
}

const PROFILE_VALUES: BudgetProfile[] = ['COMFORTABLE', 'ON_TRACK', 'AGGRESSIVE'];

const CATEGORY_GROUP_OPTIONS: Array<{ value: CategoryGroup; activeClass: string }> = [
  { value: 'NEED', activeClass: 'bg-blue-600 text-white' },
  { value: 'WANT', activeClass: 'bg-purple-600 text-white' },
  { value: 'SAVING', activeClass: 'bg-green-600 text-white' },
];

function CategoryGroupPicker({
  value,
  onChange,
}: {
  value: CategoryGroup;
  onChange: (group: CategoryGroup) => void;
}) {
  const t = useTranslations('budgets');
  return (
    <div className="flex flex-shrink-0 rounded overflow-hidden border border-gray-300 dark:border-gray-600">
      {CATEGORY_GROUP_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          title={t(`categoryForm.groupOptions.${opt.value}`)}
          onClick={(e) => { e.preventDefault(); onChange(opt.value); }}
          className={`px-1.5 py-0.5 text-[10px] font-semibold leading-none transition-colors ${
            value === opt.value
              ? opt.activeClass
              : 'bg-white text-gray-400 hover:text-gray-600 dark:bg-gray-800 dark:text-gray-500 dark:hover:text-gray-300'
          }`}
        >
          {t(`wizardCategories.groupShort.${opt.value}`)}
        </button>
      ))}
    </div>
  );
}

export function BudgetWizardCategories({
  state,
  updateState,
  onNext,
  onBack,
}: BudgetWizardCategoriesProps) {
  const t = useTranslations('budgets');
  const tc = useTranslations('common');
  const { formatCurrency, formatPercentTrimmed } = useNumberFormat();
  const {
    analysisResult,
    selectedCategories,
    selectedTransfers = new Map(),
    selectedIncomeTransfers = new Map(),
    buckets = [],
    profile,
    strategy,
    currencyCode,
    analysisSkipped,
    foldedCategoryIds,
    defaultRolloverType,
  } = state;
  const showHistory = !analysisSkipped;
  const is503020 = strategy === 'FIFTY_THIRTY_TWENTY';
  const isBucket = strategy === 'BUCKET';

  // The analysed categories with each folded parent as one row, its roll-up
  // (docs/specs/budget-subcategory-rollup.md section 7).
  const categoryRows = useMemo(
    () => wizardCategoryRows(analysisResult, foldedCategoryIds),
    [analysisResult, foldedCategoryIds],
  );
  const rollups = useMemo(() => rollupsByParent(analysisResult), [analysisResult]);

  const incomeCategories = useMemo(
    () => categoryRows.filter((c) => c.isIncome),
    [categoryRows],
  );

  // A Transfer category's outgoing line is a transfer, listed with the
  // transfers and never with the expenses (docs/specs/transfer-categories.md
  // section 6.1).
  const transferCategoryIdSet = useMemo(
    () => transferCategoryIds(categoryRows),
    [categoryRows],
  );

  const expenseCategories = useMemo(
    () =>
      categoryRows
        .filter((c) => !c.isIncome && !transferCategoryIdSet.has(c.categoryId))
        .sort((a, b) => b.suggested - a.suggested),
    [categoryRows, transferCategoryIdSet],
  );

  const transferTypeCategories = useMemo(
    () =>
      categoryRows
        .filter((c) => !c.isIncome && transferCategoryIdSet.has(c.categoryId))
        .sort((a, b) => b.suggested - a.suggested),
    [categoryRows, transferCategoryIdSet],
  );

  const transferAnalysis = useMemo(
    () => analysisResult?.transfers ?? [],
    [analysisResult],
  );

  const incomeTransferAnalysis = useMemo(
    () => analysisResult?.incomeTransfers ?? [],
    [analysisResult],
  );

  const categoryAccessors = {
    name: (c: CategoryAnalysis) => c.categoryName,
    median: (c: CategoryAnalysis) => c.median,
    amount: (c: CategoryAnalysis) => selectedCategories.get(c.categoryId)?.amount ?? null,
  };
  const transferAccessors = (selected: Map<string, ApplyBudgetCategoryData>) => ({
    name: (tr: TransferAnalysis) => tr.accountName,
    median: (tr: TransferAnalysis) => tr.median,
    amount: (tr: TransferAnalysis) => selected.get(tr.accountId)?.amount ?? null,
  });
  const incomeTable = useWizardTableSort(incomeCategories, categoryAccessors);
  const incomeTransferTable = useWizardTableSort(incomeTransferAnalysis, transferAccessors(selectedIncomeTransfers));
  const expenseTable = useWizardTableSort(expenseCategories, categoryAccessors);
  const transferCategoryTable = useWizardTableSort(transferTypeCategories, categoryAccessors);
  const transferTable = useWizardTableSort(transferAnalysis, transferAccessors(selectedTransfers));

  const totals = useMemo(
    () =>
      wizardPlannedTotals({
        selectedCategories,
        selectedTransfers,
        selectedIncomeTransfers,
        transferCategoryIds: transferCategoryIdSet,
      }),
    [selectedCategories, selectedTransfers, selectedIncomeTransfers, transferCategoryIdSet],
  );

  const handleProfileChange = (newProfile: BudgetProfile) => {
    if (!analysisResult) return;

    const updated = new Map(selectedCategories);
    for (const cat of categoryRows) {
      const existing = updated.get(cat.categoryId);
      if (!existing) continue;

      let amount: number;
      switch (newProfile) {
        case 'COMFORTABLE':
          amount = cat.p75;
          break;
        case 'AGGRESSIVE':
          amount = cat.p25;
          break;
        default:
          amount = cat.median;
      }

      // Fall back to average for categories that don't occur every month
      if (amount === 0 && cat.average > 0) {
        amount = cat.average;
      }

      updated.set(cat.categoryId, { ...existing, amount });
    }

    const reprice = (
      selected: Map<string, ApplyBudgetCategoryData>,
      analyses: TransferAnalysis[],
    ) => {
      const repriced = new Map(selected);
      for (const t of analyses) {
        const existing = repriced.get(t.accountId);
        if (!existing) continue;

        let tAmount: number;
        switch (newProfile) {
          case 'COMFORTABLE':
            tAmount = t.p75;
            break;
          case 'AGGRESSIVE':
            tAmount = t.p25;
            break;
          default:
            tAmount = t.median;
        }

        if (tAmount === 0 && t.average > 0) {
          tAmount = t.average;
        }

        repriced.set(t.accountId, { ...existing, amount: tAmount });
      }
      return repriced;
    };

    updateState({
      profile: newProfile,
      selectedCategories: updated,
      selectedTransfers: reprice(selectedTransfers, analysisResult.transfers ?? []),
      selectedIncomeTransfers: reprice(
        selectedIncomeTransfers,
        analysisResult.incomeTransfers ?? [],
      ),
    });
  };

  const handleAmountChange = (categoryId: string, amount: number) => {
    const updated = new Map(selectedCategories);
    const existing = updated.get(categoryId);
    if (existing) {
      updated.set(categoryId, { ...existing, amount });
      updateState({ selectedCategories: updated });
    }
  };

  const handleToggleCategory = (categoryId: string, checked: boolean) => {
    const updated = new Map(selectedCategories);
    if (checked) {
      const cat = categoryRows.find((c) => c.categoryId === categoryId);
      if (cat) {
        updated.set(categoryId, {
          categoryId: cat.categoryId,
          amount: cat.suggested,
          isIncome: cat.isIncome,
          rolloverType: defaultRolloverType,
          ...(is503020 && !cat.isIncome ? wizardStartGroupField(cat) : {}),
          ...(cat.includesSubcategories ? { includeSubcategories: true } : {}),
        });
      }
    } else {
      updated.delete(categoryId);
    }
    updateState({ selectedCategories: updated });
  };

  // The line a fresh analysis selects for a row (`initCategoriesFromAnalysis`):
  // none for an expense row with nothing suggested.
  const freshLine = (cat: CategoryAnalysis): ApplyBudgetCategoryData | null =>
    cat.suggested <= 0 && !cat.isIncome
      ? null
      : {
          categoryId: cat.categoryId,
          amount: cat.suggested,
          isIncome: cat.isIncome,
          rolloverType: defaultRolloverType,
          ...(is503020 && !cat.isIncome ? wizardStartGroupField(cat) : {}),
        };

  const handleIncludeSubcategories = (parentId: string, include: boolean) => {
    if (!analysisResult) return;
    const folded = foldedCategoryIds ?? new Set<string>();
    const next = include
      ? foldCategory(analysisResult, folded, selectedCategories, parentId, (cat) => ({
          categoryId: cat.categoryId,
          amount: cat.suggested,
          isIncome: cat.isIncome,
          rolloverType: defaultRolloverType,
          ...(is503020 && !cat.isIncome ? wizardStartGroupField(cat) : {}),
        }))
      : unfoldCategory(analysisResult, folded, selectedCategories, parentId, freshLine);
    updateState(next);
  };

  const handleCategoryGroupChange = (categoryId: string, group: CategoryGroup) => {
    const updated = new Map(selectedCategories);
    const existing = updated.get(categoryId);
    if (existing) {
      updated.set(categoryId, { ...existing, categoryGroup: group });
      updateState({ selectedCategories: updated });
    }
  };

  const handleTransferAmountChange = (accountId: string, amount: number) => {
    const updated = new Map(selectedTransfers);
    const existing = updated.get(accountId);
    if (existing) {
      updated.set(accountId, { ...existing, amount });
      updateState({ selectedTransfers: updated });
    }
  };

  // One transfer line per account (issue #2141): choosing a direction for an
  // account drops the other.
  const handleToggleTransfer = (accountId: string, checked: boolean) => {
    const updated = new Map(selectedTransfers);
    const updatedIncome = new Map(selectedIncomeTransfers);
    if (checked) {
      const t = analysisResult?.transfers?.find(
        (tr) => tr.accountId === accountId,
      );
      if (t) {
        updated.set(accountId, {
          transferAccountId: t.accountId,
          isTransfer: true,
          amount: t.suggested,
          rolloverType: defaultRolloverType,
          ...(is503020 ? { categoryGroup: 'SAVING' as CategoryGroup } : {}),
        });
        updatedIncome.delete(accountId);
      }
    } else {
      updated.delete(accountId);
    }
    updateState({
      selectedTransfers: updated,
      selectedIncomeTransfers: updatedIncome,
    });
  };

  const handleToggleIncomeTransfer = (accountId: string, checked: boolean) => {
    const updated = new Map(selectedTransfers);
    const updatedIncome = new Map(selectedIncomeTransfers);
    if (checked) {
      const t = analysisResult?.incomeTransfers?.find(
        (tr) => tr.accountId === accountId,
      );
      if (t) {
        updatedIncome.set(accountId, {
          transferAccountId: t.accountId,
          isTransfer: true,
          isIncome: true,
          amount: t.suggested,
          rolloverType: defaultRolloverType,
        });
        updated.delete(accountId);
      }
    } else {
      updatedIncome.delete(accountId);
    }
    updateState({
      selectedTransfers: updated,
      selectedIncomeTransfers: updatedIncome,
    });
  };

  const handleIncomeTransferAmountChange = (accountId: string, amount: number) => {
    const updated = new Map(selectedIncomeTransfers);
    const existing = updated.get(accountId);
    if (existing) {
      updated.set(accountId, { ...existing, amount });
      updateState({ selectedIncomeTransfers: updated });
    }
  };

  const handleTransferGroupChange = (accountId: string, group: CategoryGroup) => {
    const updated = new Map(selectedTransfers);
    const existing = updated.get(accountId);
    if (existing) {
      updated.set(accountId, { ...existing, categoryGroup: group });
      updateState({ selectedTransfers: updated });
    }
  };

  const handleCategoryBucketChange = (categoryId: string, key: string | null) => {
    const existing = selectedCategories.get(categoryId);
    if (!existing || existing.isIncome) return;
    const updated = new Map(selectedCategories);
    updated.set(categoryId, withBucketKey(existing, key));
    updateState({ selectedCategories: updated });
  };

  const handleTransferBucketChange = (accountId: string, key: string | null) => {
    const existing = selectedTransfers.get(accountId);
    if (!existing) return;
    const updated = new Map(selectedTransfers);
    updated.set(accountId, withBucketKey(existing, key));
    updateState({ selectedTransfers: updated });
  };

  const renderTransferRow = (transfer: TransferAnalysis, incoming = false) => {
    const selected = incoming ? selectedIncomeTransfers : selectedTransfers;
    const isSelected = selected.has(transfer.accountId);
    const currentAmount = selected.get(transfer.accountId)?.amount ?? 0;
    const currentGroup = selected.get(transfer.accountId)?.categoryGroup ?? 'SAVING';
    const onToggle = incoming ? handleToggleIncomeTransfer : handleToggleTransfer;

    return (
      <tr
        key={transfer.accountId}
        className="border-b border-gray-100 dark:border-gray-700 last:border-0"
      >
        <td className="py-1 pl-1 pr-0 sm:py-2 sm:px-4">
          <div className={`flex items-center gap-1 sm:gap-2${isBucket ? ' flex-wrap' : ''}`}>
            <label className="flex flex-1 items-center gap-1 sm:gap-2 cursor-pointer min-w-0">
              <input
                type="checkbox"
                checked={isSelected}
                onChange={(e) => onToggle(transfer.accountId, e.target.checked)}
                className="flex-shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500 dark:border-gray-500 dark:bg-gray-700"
              />
              <span className="text-sm text-gray-900 dark:text-gray-100 truncate">
                {transfer.accountName}
              </span>
              <span className="text-xs bg-blue-100 text-blue-600 dark:bg-blue-900 dark:text-blue-300 px-1.5 py-0.5 rounded hidden sm:inline flex-shrink-0">
                {tc(`accountTypes.${transfer.accountType}`)}
              </span>
              {transfer.isFixed && (
                <span className="hidden sm:inline text-xs bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400 px-1.5 py-0.5 rounded flex-shrink-0">
                  {t('wizardCategories.fixedBadge')}
                </span>
              )}
            </label>
            {is503020 && isSelected && !incoming && (
              <CategoryGroupPicker
                value={currentGroup}
                onChange={(group) => handleTransferGroupChange(transfer.accountId, group)}
              />
            )}
            {isBucket && isSelected && !incoming && (
              <BudgetWizardBucketSelect
                id={`wizard-bucket-transfer-${transfer.accountId}`}
                lineName={transfer.accountName}
                value={liveBucketKey(selectedTransfers.get(transfer.accountId), buckets)}
                buckets={buckets}
                onChange={(key) => handleTransferBucketChange(transfer.accountId, key)}
              />
            )}
          </div>
        </td>
        {showHistory && (
          <td className="hidden sm:table-cell py-2 px-4">
            <div className="flex items-center justify-end gap-2">
              <Sparkline
                data={transfer.monthlyAmounts}
                className={`${incoming ? 'text-green-400 dark:text-green-500' : 'text-blue-400 dark:text-blue-500'} flex-shrink-0`}
                strokeColor="currentColor"
                fillColor="currentColor"
              />
              <span className="text-sm text-gray-500 dark:text-gray-400">
                {formatCurrency(transfer.median, currencyCode)}
              </span>
            </div>
          </td>
        )}
        <td className="py-1 pl-0.5 pr-1 sm:py-2 sm:px-4 text-right h-11">
          {isSelected ? (
            <BudgetAmountInput
              categoryId={transfer.accountId}
              amount={currentAmount}
              currencyCode={currencyCode}
              onChange={incoming ? handleIncomeTransferAmountChange : handleTransferAmountChange}
            />
          ) : (
            <div className="h-7" />
          )}
        </td>
      </tr>
    );
  };

  const renderCategoryRow = (cat: WizardCategoryRow) => {
    // A row with a roll-up offers to include its subcategories; a row whose
    // parent has one but no row of its own offers to join it.
    const parentRollup =
      cat.parentId && !categoryRows.some((r) => r.categoryId === cat.parentId)
        ? rollups.get(cat.parentId)
        : undefined;
    const isSelected = selectedCategories.has(cat.categoryId);
    const currentAmount = selectedCategories.get(cat.categoryId)?.amount ?? 0;
    const selectedLine = selectedCategories.get(cat.categoryId);
    const currentGroup = selectedLine ? wizardEffectiveGroup(selectedLine, cat) : 'NEED';
    const sparklineColor = cat.isIncome ? 'text-green-400 dark:text-green-500' : 'text-red-400 dark:text-red-500';

    return (
      <tr
        key={cat.categoryId}
        className="border-b border-gray-100 dark:border-gray-700 last:border-0"
      >
        <td className="py-1 pl-1 pr-0 sm:py-2 sm:px-4">
          <div className={`flex items-center gap-1 sm:gap-2${isBucket ? ' flex-wrap' : ''}`}>
            <label className="flex flex-1 items-center gap-1 sm:gap-2 cursor-pointer min-w-0">
              <input
                type="checkbox"
                checked={isSelected}
                onChange={(e) =>
                  handleToggleCategory(cat.categoryId, e.target.checked)
                }
                className="flex-shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500 dark:border-gray-500 dark:bg-gray-700"
              />
              <span className="text-sm text-gray-900 dark:text-gray-100 truncate">
                {cat.categoryName}
              </span>
              {cat.isFixed && (
                <span className="hidden sm:inline text-xs bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400 px-1.5 py-0.5 rounded flex-shrink-0">
                  {t('wizardCategories.fixedBadge')}
                </span>
              )}
            </label>
            {(cat.includesSubcategories || rollups.has(cat.categoryId)) && (
              <span className="flex flex-shrink-0 items-center gap-1">
                <ToggleSwitch
                  size="sm"
                  checked={cat.includesSubcategories === true}
                  label={t('wizardCategories.includeSubcategoriesOf', { name: cat.categoryName })}
                  onChange={(next) => handleIncludeSubcategories(cat.categoryId, next)}
                />
                <span className="hidden sm:inline text-xs text-gray-500 dark:text-gray-400">
                  {t('wizardCategories.includeSubcategories')}
                </span>
              </span>
            )}
            {parentRollup && (
              <button
                type="button"
                onClick={() => handleIncludeSubcategories(parentRollup.categoryId, true)}
                className="flex-shrink-0 text-xs text-blue-600 hover:underline dark:text-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
              >
                {t('wizardCategories.combineInto', { name: parentRollup.categoryName })}
              </button>
            )}
            {is503020 && isSelected && !cat.isIncome && (
              <CategoryGroupPicker
                value={currentGroup}
                onChange={(group) => handleCategoryGroupChange(cat.categoryId, group)}
              />
            )}
            {isBucket && isSelected && !cat.isIncome && (
              <BudgetWizardBucketSelect
                id={`wizard-bucket-category-${cat.categoryId}`}
                lineName={cat.categoryName}
                value={liveBucketKey(selectedCategories.get(cat.categoryId), buckets)}
                buckets={buckets}
                onChange={(key) => handleCategoryBucketChange(cat.categoryId, key)}
              />
            )}
          </div>
        </td>
        {showHistory && (
          <td className="hidden sm:table-cell py-2 px-4">
            <div className="flex items-center justify-end gap-2">
              <Sparkline
                data={cat.monthlyAmounts}
                className={`${sparklineColor} flex-shrink-0`}
                strokeColor="currentColor"
                fillColor="currentColor"
              />
              <span className="text-sm text-gray-500 dark:text-gray-400">
                {formatCurrency(cat.median, currencyCode)}
              </span>
            </div>
          </td>
        )}
        <td className="py-1 pl-0.5 pr-1 sm:py-2 sm:px-4 text-right h-11">
          {isSelected ? (
            <BudgetAmountInput
              categoryId={cat.categoryId}
              amount={currentAmount}
              currencyCode={currencyCode}
              onChange={handleAmountChange}
            />
          ) : (
            <div className="h-7" />
          )}
        </td>
      </tr>
    );
  };

  const analysedById = useMemo(
    () => new Map(categoryRows.map((c) => [c.categoryId, c])),
    [categoryRows],
  );

  const allocation503020 = useMemo(() => {
    if (!is503020) return null;
    const groups = { NEED: 0, WANT: 0, SAVING: 0 };

    for (const [, cat] of selectedCategories) {
      if (cat.isIncome) continue;
      const group = wizardEffectiveGroup(cat, analysedById.get(cat.categoryId ?? ''));
      groups[group] += cat.amount;
    }

    for (const [, t] of selectedTransfers) {
      const group = t.categoryGroup as keyof typeof groups | undefined;
      if (group && group in groups) {
        groups[group] += t.amount;
      }
    }

    const income = totals.totalIncome;
    return [
      { key: 'NEED', label: t('summary503020.groups.NEED'), target: 50, amount: groups.NEED, percent: income > 0 ? Math.round((groups.NEED / income) * 100) : 0, color: 'bg-blue-500' },
      { key: 'WANT', label: t('summary503020.groups.WANT'), target: 30, amount: groups.WANT, percent: income > 0 ? Math.round((groups.WANT / income) * 100) : 0, color: 'bg-purple-500' },
      { key: 'SAVING', label: t('summary503020.groups.SAVING'), target: 20, amount: groups.SAVING, percent: income > 0 ? Math.round((groups.SAVING / income) * 100) : 0, color: 'bg-green-500' },
    ];
  }, [is503020, selectedCategories, selectedTransfers, analysedById, totals.totalIncome, t]);

  const bucketTally = isBucket
    ? tallyBudgetWizardBuckets(buckets, selectedCategories, selectedTransfers, currencyCode)
    : null;

  if (!analysisResult) {
    return (
      <div className="text-center text-gray-500 dark:text-gray-400 py-12">
        {t('wizardCategories.noAnalysis')}
      </div>
    );
  }

  return (
    <div className="space-y-3 sm:space-y-6">
      {/* Profile toggle */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('wizardCategories.title')}
        </h3>
        {showHistory && (
          <div className="flex rounded-md shadow-sm">
            {PROFILE_VALUES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => handleProfileChange(value)}
                className={`px-3 py-1.5 text-sm font-medium border first:rounded-l-md last:rounded-r-md transition-colors ${
                  profile === value
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-600 dark:hover:bg-gray-700'
                }`}
              >
                {t(`wizardCategories.profiles.${value}`)}
              </button>
            ))}
          </div>
        )}
      </div>

      {analysisSkipped && (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {t('wizardCategories.skippedHint')}
        </p>
      )}

      {isBucket && <BudgetWizardBucketsPanel state={state} updateState={updateState} />}

      {/* Income categories */}
      {incomeCategories.length > 0 && (
        <div>
          <div className={`${CARD_CLASS} overflow-hidden`}>
            <table className="w-full table-fixed sm:table-auto">
              <BudgetWizardTableHead
                tone="income"
                nameLabel={t('wizardCategories.tableHeaders.income')}
                showHistory={showHistory}
                table={incomeTable}
              />
              <tbody>
                {incomeTable.rows.map(renderCategoryRow)}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Transfers in counted as income (issue #2141) */}
      {incomeTransferAnalysis.length > 0 && (
        <div>
          <div className={`${CARD_CLASS} overflow-hidden`}>
            <table className="w-full table-fixed sm:table-auto">
              <BudgetWizardTableHead
                tone="income"
                nameLabel={t('wizardCategories.tableHeaders.transfersIn')}
                showHistory={showHistory}
                table={incomeTransferTable}
              />
              <tbody>
                {incomeTransferTable.rows.map((transfer) => renderTransferRow(transfer, true))}
              </tbody>
            </table>
            <p className="px-2 py-2 sm:px-4 text-xs text-gray-500 dark:text-gray-400 border-t border-gray-100 dark:border-gray-700">
              {t('wizardCategories.transfersInHint')}
            </p>
          </div>
        </div>
      )}

      {/* Expense categories */}
      <div>
        <div className={`${CARD_CLASS} overflow-hidden`}>
          <table className="w-full table-fixed sm:table-auto">
            <BudgetWizardTableHead
              tone="expense"
              nameLabel={t('wizardCategories.tableHeaders.expenses')}
              showHistory={showHistory}
              table={expenseTable}
            />
            <tbody>
              {expenseTable.rows.map(renderCategoryRow)}
            </tbody>
          </table>
        </div>
      </div>

      {/* Transfer categories' outgoing lines */}
      {transferTypeCategories.length > 0 && (
        <div>
          <div className={`${CARD_CLASS} overflow-hidden`}>
            <table className="w-full table-fixed sm:table-auto">
              <BudgetWizardTableHead
                tone="transfer"
                nameLabel={t('wizardCategories.tableHeaders.transferCategories')}
                showHistory={showHistory}
                table={transferCategoryTable}
              />
              <tbody>
                {transferCategoryTable.rows.map(renderCategoryRow)}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Per-account outgoing transfers */}
      {transferAnalysis.length > 0 && (
        <div>
          <div className={`${CARD_CLASS} overflow-hidden`}>
            <table className="w-full table-fixed sm:table-auto">
              <BudgetWizardTableHead
                tone="transfer"
                nameLabel={t('wizardCategories.tableHeaders.transfers')}
                showHistory={showHistory}
                table={transferTable}
              />
              <tbody>
                {transferTable.rows.map((transfer) => renderTransferRow(transfer))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Totals */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-gray-200 dark:border-gray-700">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 text-center">
          <div>
            <div className="text-sm text-gray-500 dark:text-gray-400">
              {t('funding.totalFunding')}
            </div>
            <div className="text-lg font-semibold text-green-600 dark:text-green-400">
              {formatCurrency(totals.totalIncome, currencyCode)}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {t('funding.parts', {
                income: formatCurrency(totals.categoryIncome, currencyCode),
                transfers: formatCurrency(totals.transferFunding, currencyCode),
              })}
            </div>
          </div>
          <div>
            <div className="text-sm text-gray-500 dark:text-gray-400">
              {t('wizardCategories.totals.totalExpenses')}
            </div>
            <div className="text-lg font-semibold text-red-600 dark:text-red-400">
              {formatCurrency(totals.totalExpenses, currencyCode)}
            </div>
          </div>
          <div>
            <div className="text-sm text-gray-500 dark:text-gray-400">
              {t('wizardCategories.totals.transfers')}
            </div>
            <div className="text-lg font-semibold text-blue-600 dark:text-blue-400">
              {formatCurrency(totals.totalTransfers, currencyCode)}
            </div>
          </div>
          <div>
            <div className="text-sm text-gray-500 dark:text-gray-400">
              {t('wizardCategories.totals.remaining')}
            </div>
            <div
              className={`text-lg font-semibold ${
                gainLossColor(totals.net)
              }`}
            >
              {formatCurrency(totals.net, currencyCode)}
            </div>
          </div>
        </div>
      </div>

      {/* 50/30/20 allocation summary */}
      {allocation503020 && (
        <div className={`${CARD_CLASS} p-4`}>
          <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">
            {t('wizardCategories.allocation503020')}
          </h4>
          <div className="space-y-2.5">
            {allocation503020.map((g) => {
              const diff = g.percent - g.target;
              const statusColor = Math.abs(diff) <= 5
                ? 'text-green-600 dark:text-green-400'
                : Math.abs(diff) <= 10
                  ? 'text-yellow-600 dark:text-yellow-400'
                  : 'text-red-600 dark:text-red-400';

              return (
                <div key={g.key}>
                  <div className="flex items-center justify-between text-xs mb-0.5">
                    <span className="font-medium text-gray-700 dark:text-gray-300">
                      {g.label} <span className="text-gray-400">{t('wizardCategories.allocationTarget', { percent: String(g.target) })}</span>
                    </span>
                    <span className={`font-medium ${statusColor}`}>
                      {formatPercentTrimmed(g.percent)} &middot; {formatCurrency(g.amount, currencyCode)}
                    </span>
                  </div>
                  <div className="relative w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${g.color}`}
                      style={{ width: `${Math.min(g.percent, 100)}%` }}
                    />
                    <div
                      className="absolute top-0 h-full w-px bg-gray-500/60"
                      style={{ left: `${g.target}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {bucketTally && <BudgetWizardBucketTallyCard tally={bucketTally} currencyCode={currencyCode} />}

      {/* Actions */}
      <div className="flex justify-between pt-4 border-t border-gray-200 dark:border-gray-700">
        <Button variant="outline" onClick={onBack}>
          {t('wizard.back')}
        </Button>
        <Button
          onClick={onNext}
          disabled={
            selectedCategories.size === 0 &&
            selectedTransfers.size === 0 &&
            selectedIncomeTransfers.size === 0
          }
        >
          {t('wizardCategories.nextButton')}
        </Button>
      </div>
    </div>
  );
}
