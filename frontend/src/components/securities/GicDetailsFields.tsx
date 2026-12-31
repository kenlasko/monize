'use client';

import { useState } from 'react';
import { Controller, useWatch, type Control, type UseFormSetValue } from 'react-hook-form';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { DateInput } from '@/components/ui/DateInput';
import { Input } from '@/components/ui/Input';
import { NumericInput } from '@/components/ui/NumericInput';
import { Select } from '@/components/ui/Select';
import {
  ASSUMED_TERM_DEPOSIT_DAY_COUNT,
  TERM_DEPOSIT_COMPOUNDINGS,
  TERM_DEPOSIT_DAY_COUNTS,
  TERM_DEPOSIT_PAYMENT_DAYS,
  TERM_DEPOSIT_PAYMENT_FREQUENCIES,
  isGicSecurityType,
} from '@/lib/term-deposit';
import type { SecurityFormData, TermDepositFormValues } from './securityFormModel';

interface GicDetailsFieldsProps {
  control: Control<SecurityFormData>;
  setValue: UseFormSetValue<SecurityFormData>;
  errors?: { maturityDate?: string };
}

/**
 * The GIC section of the security form: the terms of the contract, each of them
 * optional. Rendered only for a GIC.
 *
 * A payment day belongs to interest paid during the term and compounding to
 * interest paid at maturity, so choosing one side hides and empties the other:
 * a value nobody can see must not be saved.
 */
export function GicDetailsFields({ control, setValue, errors }: GicDetailsFieldsProps) {
  const t = useTranslations('securities');
  const securityType = useWatch({ control, name: 'securityType' });
  const frequency = useWatch({ control, name: 'termDeposit.paymentFrequency' }) || '';
  const paymentDay = useWatch({ control, name: 'termDeposit.paymentDay' }) || '';
  const compounding = useWatch({ control, name: 'termDeposit.compounding' }) || '';
  const dayCount = useWatch({ control, name: 'termDeposit.dayCount' }) || '';
  // A stored day count opens the section, so it is not hidden from its owner.
  const [showMore, setShowMore] = useState(dayCount !== '');

  if (!isGicSecurityType(securityType)) return null;

  const paidAtMaturity = frequency === 'AT_MATURITY';

  const handleFrequencyChange = (next: TermDepositFormValues['paymentFrequency']) => {
    const edited = { shouldDirty: true } as const;
    setValue('termDeposit.paymentFrequency', next, edited);
    if (next === 'AT_MATURITY') {
      setValue('termDeposit.paymentDay', '', edited);
    } else if (paidAtMaturity) {
      setValue('termDeposit.compounding', '', edited);
    }
  };

  const notStated = { value: '', label: t('form.gic.notStated') };

  return (
    <fieldset className="space-y-4 rounded-md border border-gray-200 p-4 dark:border-gray-700">
      <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">
        {t('form.gic.legend')}
      </legend>
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.gic.help')}</p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Controller
          name="termDeposit.annualRate"
          control={control}
          render={({ field }) => (
            <NumericInput
              label={t('form.gic.annualRate')}
              suffix="%"
              decimalPlaces={4}
              trimZeros
              min={0}
              max={1000}
              value={field.value}
              onChange={(value) => field.onChange(value)}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
            />
          )}
        />
        <Input
          label={t('form.gic.contractNumber')}
          maxLength={100}
          autoComplete="off"
          {...control.register('termDeposit.contractNumber')}
        />
        <Controller
          name="termDeposit.issueDate"
          control={control}
          render={({ field }) => (
            <DateInput
              label={t('form.gic.issueDate')}
              value={field.value ?? ''}
              onDateChange={(date) => field.onChange(date)}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
            />
          )}
        />
        <Controller
          name="termDeposit.maturityDate"
          control={control}
          render={({ field }) => (
            <DateInput
              label={t('form.gic.maturityDate')}
              value={field.value ?? ''}
              onDateChange={(date) => field.onChange(date)}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
              error={errors?.maturityDate}
            />
          )}
        />
        <Select
          label={t('form.gic.paymentFrequency')}
          options={[
            notStated,
            ...TERM_DEPOSIT_PAYMENT_FREQUENCIES.map((value) => ({
              value,
              label: t(`form.gic.paymentFrequencies.${value}`),
            })),
          ]}
          value={frequency}
          onChange={(e) =>
            handleFrequencyChange(e.target.value as TermDepositFormValues['paymentFrequency'])
          }
        />
        {paidAtMaturity ? (
          <Select
            label={t('form.gic.compounding')}
            options={[
              notStated,
              ...TERM_DEPOSIT_COMPOUNDINGS.map((value) => ({
                value,
                label: t(`form.gic.compoundings.${value}`),
              })),
            ]}
            value={compounding}
            onChange={(e) =>
              setValue(
                'termDeposit.compounding',
                e.target.value as TermDepositFormValues['compounding'],
                { shouldDirty: true },
              )
            }
          />
        ) : (
          <Select
            label={t('form.gic.paymentDay')}
            options={[
              notStated,
              ...TERM_DEPOSIT_PAYMENT_DAYS.map((value) => ({
                value,
                label: t(`form.gic.paymentDays.${value}`),
              })),
            ]}
            value={paymentDay}
            onChange={(e) =>
              setValue(
                'termDeposit.paymentDay',
                e.target.value as TermDepositFormValues['paymentDay'],
                { shouldDirty: true },
              )
            }
          />
        )}
      </div>

      <div>
        <button
          type="button"
          onClick={() => setShowMore((open) => !open)}
          aria-expanded={showMore}
          className="flex items-center gap-1 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          <ChevronDownIcon
            className={`h-4 w-4 transition-transform motion-reduce:transition-none ${showMore ? '' : '-rotate-90'}`}
            aria-hidden="true"
          />
          {t('form.gic.moreDetails')}
        </button>
        {showMore && (
          <div className="mt-3">
            <Select
              label={t('form.gic.dayCount')}
              options={[
                // Blank saves null: the method assumed is named, not recorded.
                {
                  value: '',
                  label: t('form.gic.dayCountAssumed', {
                    method: t(`form.gic.dayCounts.${ASSUMED_TERM_DEPOSIT_DAY_COUNT}`),
                  }),
                },
                ...TERM_DEPOSIT_DAY_COUNTS.map((value) => ({
                  value,
                  label: t(`form.gic.dayCounts.${value}`),
                })),
              ]}
              value={dayCount}
              onChange={(e) =>
                setValue(
                  'termDeposit.dayCount',
                  e.target.value as TermDepositFormValues['dayCount'],
                  { shouldDirty: true },
                )
              }
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t('form.gic.dayCountHint')}
            </p>
          </div>
        )}
      </div>
    </fieldset>
  );
}
