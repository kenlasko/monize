'use client';

import { useTranslations } from 'next-intl';
import { useForm, Controller } from 'react-hook-form';
import '@/lib/zodConfig';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FormActions } from '@/components/ui/FormActions';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { NumericInput } from '@/components/ui/NumericInput';
import { Select } from '@/components/ui/Select';
import { entryDecimalPlaces, getCurrencySymbol } from '@/lib/format';
import type { BudgetType, CreateFloatLineData, RolloverType } from '@/types/budget';
import { BudgetAmountPeriodNote } from './BudgetAmountPeriodNote';

const ROLLOVER_VALUES: RolloverType[] = ['NONE', 'MONTHLY', 'QUARTERLY', 'ANNUAL'];

const buildSchema = (t: (key: string) => string) =>
  z.object({
    amount: z.number().min(0, t('categoryValidation.amountMin')),
    rolloverType: z.enum(['NONE', 'MONTHLY', 'QUARTERLY', 'ANNUAL']),
  });

type FloatLineFormData = z.infer<ReturnType<typeof buildSchema>>;

interface FloatLineFormProps {
  currencyCode: string;
  /**
   * The budget is income-linked: the float's amount is a percentage of income,
   * as every expense line's is (docs/specs/budget-float-line.md decision 7).
   */
  incomeLinked?: boolean;
  /** The budget's type; an Annual or Pay Period budget names the amount's period. */
  budgetType?: BudgetType;
  onSave: (data: CreateFloatLineData) => Promise<void>;
  onCancel: () => void;
  isSaving?: boolean;
}

/**
 * Adds the budget's float line: one amount for the spending no other line
 * counts (docs/specs/budget-float-line.md). Monthly rollover is pre-selected,
 * so an overspent float starts the next period short. Alerts, flex group and
 * bucket are set afterwards on the line, as on any other.
 */
export function FloatLineForm({
  currencyCode,
  incomeLinked = false,
  budgetType,
  onSave,
  onCancel,
  isSaving = false,
}: FloatLineFormProps) {
  const t = useTranslations('budgets');
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<FloatLineFormData>({
    resolver: zodResolver(buildSchema(t)),
    defaultValues: { amount: 0, rolloverType: 'MONTHLY' },
  });

  const onSubmit = (data: FloatLineFormData) =>
    onSave({ amount: data.amount, rolloverType: data.rolloverType });

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('floatForm.hint')}</p>
      <Controller
        name="amount"
        control={control}
        render={({ field }) =>
          incomeLinked ? (
            <NumericInput
              label={t('wizardStrategy.floatPercent')}
              value={field.value}
              onChange={(value) => field.onChange(value ?? 0)}
              onBlur={field.onBlur}
              decimalPlaces={2}
              max={100}
              suffix="%"
              error={errors.amount?.message}
            />
          ) : (
            <CurrencyInput
              label={t('floatForm.amount')}
              value={field.value}
              onChange={(value) => field.onChange(value ?? 0)}
              onBlur={field.onBlur}
              allowNegative={false}
              decimalPlaces={entryDecimalPlaces(currencyCode)}
              prefix={getCurrencySymbol(currencyCode)}
              error={errors.amount?.message}
            />
          )
        }
      />
      {!incomeLinked && <BudgetAmountPeriodNote budgetType={budgetType} />}
      <div>
        <Select
          id="float-line-rollover"
          label={t('categoryForm.rolloverType')}
          {...register('rolloverType')}
          options={ROLLOVER_VALUES.map((value) => ({
            value,
            label: t(`categoryForm.rolloverOptions.${value}`),
          }))}
        />
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          {t('floatForm.rolloverHint')}
        </p>
      </div>
      <FormActions
        onCancel={onCancel}
        submitLabel={t('floatForm.submit')}
        isSubmitting={isSaving}
      />
    </form>
  );
}
