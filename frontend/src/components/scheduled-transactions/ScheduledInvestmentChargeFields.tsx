'use client';

import { useTranslations } from 'next-intl';
import { Combobox } from '@/components/ui/Combobox';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import { InvestmentChargesEditor } from '@/components/investments/InvestmentChargesEditor';
import type { InvestmentChargeLinesState } from '@/components/investments/useInvestmentChargeLines';
import { buildCategoryPickerOptions } from '@/lib/categoryUtils';
import type { CategoryHolder } from '@/lib/category-type';
import { actionTakesChargeLines, actionTakesIncomeCategory } from '@/lib/investment-actions';
import type { ChargeLineDraft } from '@/lib/investment-charges';
import type { Category } from '@/types/category';
import type { InvestmentAction } from '@/types/investment';

interface ScheduledInvestmentChargeFieldsProps {
  action: InvestmentAction;
  charges: InvestmentChargeLinesState;
  /** Replaces the lines; the form re-derives the totals that read them. */
  onLinesChange: (lines: ChargeLineDraft[]) => void;
  categories: Category[];
  onCreateCategory: (name: string, holder: CategoryHolder) => Promise<Category | null>;
  /** The unit every line is in: the schedule's own amounts' currency. */
  currencyCode: string;
  /** The stored income category's name, shown while the list has not answered. */
  storedIncomeCategory?: { id: string; name: string } | null;
}

/**
 * A scheduled trade's fees and taxes and its income category
 * (`docs/specs/investment-charges.md` sections 2.4 and 13): the investment
 * form's own editor and picker, mounted on the schedule. What they hold is the
 * template every occurrence posts; the Post and override dialogs show it and
 * do not edit it.
 */
export function ScheduledInvestmentChargeFields({
  action,
  charges,
  onLinesChange,
  categories,
  onCreateCategory,
  currencyCode,
  storedIncomeCategory,
}: ScheduledInvestmentChargeFieldsProps) {
  const t = useTranslations('investments');
  const takesLines = actionTakesChargeLines(action);
  const takesIncomeCategory = actionTakesIncomeCategory(action);
  if (!takesLines && !takesIncomeCategory) return null;

  const incomeOptions = buildCategoryPickerOptions(categories, 'investmentIncome', (category, label) => ({
    value: category.id,
    label,
    icon: categoryPickerIcon(category),
  }));
  const incomeName =
    (charges.incomeCategoryId &&
      (categories.find((c) => c.id === charges.incomeCategoryId)?.name ??
        (storedIncomeCategory?.id === charges.incomeCategoryId ? storedIncomeCategory.name : undefined))) ||
    '';

  return (
    <div className="space-y-4" data-testid="scheduled-investment-charges">
      {takesIncomeCategory && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Combobox
            label={t('transactionForm.incomeCategory')}
            aria-label={t('transactionForm.incomeCategory')}
            placeholder={t('transactionForm.incomeCategoryPlaceholder')}
            options={incomeOptions}
            value={charges.incomeCategoryId ?? ''}
            initialDisplayValue={incomeName}
            onChange={(id) => charges.setIncomeCategoryId(id || null)}
            onCreateNew={async (name) => {
              const created = await onCreateCategory(name, 'investmentIncome');
              if (created) charges.setIncomeCategoryId(created.id);
            }}
            allowCustomValue
            valueIsId
            usePortal
          />
        </div>
      )}
      {takesLines && (
        <InvestmentChargesEditor
          lines={charges.lines}
          onChange={onLinesChange}
          categories={categories}
          onCreateCategory={(name) => onCreateCategory(name, 'investmentCharge')}
          currencyCode={currencyCode}
        />
      )}
    </div>
  );
}
