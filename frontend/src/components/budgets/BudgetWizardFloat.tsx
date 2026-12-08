'use client';

import { useTranslations } from 'next-intl';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { NumericInput } from '@/components/ui/NumericInput';
import { Select } from '@/components/ui/Select';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { CARD_CLASS } from '@/components/ui/Card';
import { getCurrencySymbol } from '@/lib/format';
import type { RolloverType } from '@/types/budget';

const ROLLOVER_VALUES: RolloverType[] = ['NONE', 'MONTHLY', 'QUARTERLY', 'ANNUAL'];

/** The wizard's float line; `null` while the budget has none. */
export interface WizardFloat {
  amount: number;
  rolloverType: RolloverType;
}

interface BudgetWizardFloatProps {
  float: WizardFloat | null;
  currencyCode: string;
  /** Amounts are percentages of income (an income-linked budget). */
  incomeLinked: boolean;
  onChange: (float: WizardFloat | null) => void;
}

/**
 * The Configure step's float: one amount for the spending no line of the new
 * budget counts (docs/specs/budget-float-line.md). Monthly rollover is
 * pre-selected when the float is switched on.
 */
export function BudgetWizardFloat({
  float,
  currencyCode,
  incomeLinked,
  onChange,
}: BudgetWizardFloatProps) {
  const t = useTranslations('budgets');

  return (
    <div className={`${CARD_CLASS} p-6 space-y-4`}>
      <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wide flex items-center">
        {t('wizardStrategy.sections.float')}
        <InfoTooltip text={t('floatForm.hint')} learnMore="budgetFloat" />
      </h4>

      <label className="flex items-center gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={float !== null}
          onChange={(e) =>
            onChange(e.target.checked ? { amount: 0, rolloverType: 'MONTHLY' } : null)
          }
          className="rounded border-gray-300 text-blue-600 focus-visible:ring-blue-500 dark:border-gray-500 dark:bg-gray-700"
        />
        <div>
          <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {t('wizardStrategy.addFloat')}
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {t('wizardStrategy.addFloatHint')}
          </div>
        </div>
      </label>

      {float !== null && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {incomeLinked ? (
            <NumericInput
              label={t('wizardStrategy.floatPercent')}
              value={float.amount}
              onChange={(value) => onChange({ ...float, amount: value ?? 0 })}
              decimalPlaces={2}
              max={100}
              suffix="%"
            />
          ) : (
            <CurrencyInput
              label={t('floatForm.amount')}
              prefix={getCurrencySymbol(currencyCode)}
              value={float.amount}
              onChange={(value) => onChange({ ...float, amount: value ?? 0 })}
              allowNegative={false}
            />
          )}
          <Select
            id="wizard-float-rollover"
            label={t('categoryForm.rolloverType')}
            value={float.rolloverType}
            onChange={(e) =>
              onChange({ ...float, rolloverType: e.target.value as RolloverType })
            }
            options={ROLLOVER_VALUES.map((value) => ({
              value,
              label: t(`categoryForm.rolloverOptions.${value}`),
            }))}
          />
        </div>
      )}
    </div>
  );
}
