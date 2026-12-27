'use client';

import { useTranslations } from 'next-intl';
import { Controller, useForm } from 'react-hook-form';
import '@/lib/zodConfig';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { DateInput } from '@/components/ui/DateInput';
import { FormActions } from '@/components/ui/FormActions';
import { NumericInput } from '@/components/ui/NumericInput';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { SHARE_QUANTITY_MAX_FRACTION_DIGITS } from '@/hooks/useNumberFormat';
import type { SecuritySplit, SecuritySplitData } from '@/types/investment';

/** The server's bound on either side of a ratio (`create-security-split.dto.ts`). */
const MAX_SPLIT_SHARES = 1_000_000_000;

const buildSchema = (t: (key: string) => string) => {
  const shares = z
    .number({ error: t('splits.validation.sharesPositive') })
    .gt(0, t('splits.validation.sharesPositive'))
    .max(MAX_SPLIT_SHARES, t('splits.validation.sharesTooLarge'));
  return z.object({
    splitDate: z.string().min(1, t('splits.validation.dateRequired')),
    newShares: shares,
    oldShares: shares,
  });
};

type SplitFormData = z.infer<ReturnType<typeof buildSchema>>;

interface SecuritySplitFormProps {
  split?: SecuritySplit;
  onSubmit: (data: SecuritySplitData) => Promise<void>;
  onCancel: () => void;
}

/** Add or edit one entry of a security's split history. */
export function SecuritySplitForm({ split, onSubmit, onCancel }: SecuritySplitFormProps) {
  const t = useTranslations('securityDetail');
  const today = useFinancialToday();
  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<SplitFormData>({
    resolver: zodResolver(buildSchema(t)),
    defaultValues: {
      splitDate: split?.splitDate ?? today,
      newShares: split?.newShares,
      oldShares: split?.oldShares,
    },
  });

  const onFormSubmit = async (data: SplitFormData) => {
    try {
      await onSubmit(data);
    } catch {
      // The caller has already shown its own error and keeps the form open;
      // rethrowing would leave react-hook-form with an unhandled rejection.
    }
  };

  return (
    <form onSubmit={handleSubmit(onFormSubmit)} className="space-y-4">
      <DateInput
        id="splitDate"
        label={t('splits.form.date')}
        error={errors.splitDate?.message}
        onDateChange={(date) =>
          setValue('splitDate', date, { shouldDirty: true, shouldValidate: true })
        }
        {...register('splitDate')}
      />

      <div>
        <div className="grid grid-cols-2 gap-3">
          {(['newShares', 'oldShares'] as const).map((name) => (
            <Controller
              key={name}
              name={name}
              control={control}
              render={({ field }) => (
                <NumericInput
                  label={t(`splits.form.${name}`)}
                  decimalPlaces={SHARE_QUANTITY_MAX_FRACTION_DIGITS}
                  min={0}
                  error={errors[name]?.message}
                  value={field.value}
                  onChange={field.onChange}
                  name={field.name}
                  onBlur={field.onBlur}
                  ref={field.ref}
                />
              )}
            />
          ))}
        </div>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {t('splits.form.ratioHint')}
        </p>
      </div>

      <FormActions
        onCancel={onCancel}
        isSubmitting={isSubmitting}
        submitLabel={split ? t('splits.form.save') : t('splits.form.create')}
      />
    </form>
  );
}
