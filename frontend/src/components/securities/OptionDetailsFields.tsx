'use client';

import { useEffect, useMemo } from 'react';
import { Controller, useWatch, type Control, type UseFormGetValues, type UseFormSetValue } from 'react-hook-form';
import { useTranslations } from 'next-intl';
import { Combobox } from '@/components/ui/Combobox';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { NumericInput } from '@/components/ui/NumericInput';
import { Select } from '@/components/ui/Select';
import { ReportError } from '@/components/reports/ReportError';
import { getCurrencySymbol } from '@/lib/format';
import { parseOptionSymbol } from '@/lib/option-symbol';
import { useForeignCurrencyLabel } from '@/hooks/useMainAccountName';
import type { Security } from '@/types/investment';
import { isOptionSecurityType, type SecurityFormData } from './securityFormModel';

interface OptionDetailsFieldsProps {
  control: Control<SecurityFormData>;
  getValues: UseFormGetValues<SecurityFormData>;
  setValue: UseFormSetValue<SecurityFormData>;
  /** The person's securities; the underlying is picked from them. */
  securities: Security[];
  /** The security being edited, never offered as its own underlying. */
  securityId?: string;
  errors?: { underlyingSecurityId?: string; strikePrice?: string; expirationDate?: string };
  /**
   * Set when the securities could not be loaded: the list is then not empty
   * but unknown, so it says so and offers a retry.
   */
  onRetrySecurities?: () => void;
}

/**
 * The option section of the security form: what the option is on, call or put,
 * strike, expiry and contract size, plus the grant date and tax kind of an
 * employee option. Rendered only for an option type, and prefilled from an OCC
 * symbol (`AVGO271217C00300000`) into fields that are still empty -- a value
 * the person or the server set is never overwritten by a parse.
 */
export function OptionDetailsFields({
  control,
  getValues,
  setValue,
  securities,
  securityId,
  errors,
  onRetrySecurities,
}: OptionDetailsFieldsProps) {
  const t = useTranslations('securities');
  const foreignCurrencyLabel = useForeignCurrencyLabel();
  const securityType = useWatch({ control, name: 'securityType' });
  const symbol = useWatch({ control, name: 'symbol' });
  const currencyCode = useWatch({ control, name: 'currencyCode' });
  const underlyingSecurityId = useWatch({ control, name: 'underlyingSecurityId' }) || '';
  const optionRight = useWatch({ control, name: 'optionRight' }) || '';
  const optionTaxKind = useWatch({ control, name: 'optionTaxKind' }) || 'NSO';
  const visible = isOptionSecurityType(securityType);
  const isEmployee = securityType === 'EMPLOYEE_OPTION';

  const underlyingOptions = useMemo(
    () =>
      securities
        .filter((s) => s.id !== securityId && !isOptionSecurityType(s.securityType))
        .map((s) => ({
          value: s.id,
          label: foreignCurrencyLabel(`${s.symbol} - ${s.name}`, s.currencyCode),
        })),
    [securities, securityId, foreignCurrencyLabel],
  );

  // An OCC symbol fills what is still empty. The current values are read at the
  // moment of the parse rather than watched, so clearing a field does not bring
  // the parse back until the symbol, the type or the securities list changes.
  useEffect(() => {
    if (securityType !== 'OPTION') return;
    const parsed = parseOptionSymbol(symbol);
    if (!parsed) return;
    const fill = { shouldDirty: true } as const;
    const current = getValues();
    if (!current.underlyingSecurityId) {
      const underlying = securities.find(
        (s) =>
          s.id !== securityId &&
          !isOptionSecurityType(s.securityType) &&
          s.symbol.toUpperCase() === parsed.underlying,
      );
      if (underlying) setValue('underlyingSecurityId', underlying.id, fill);
    }
    if (!current.optionRight) setValue('optionRight', parsed.right, fill);
    if (current.strikePrice === undefined) setValue('strikePrice', parsed.strike, fill);
    if (!current.expirationDate) setValue('expirationDate', parsed.expirationDate, fill);
  }, [securityType, symbol, securities, securityId, getValues, setValue]);

  if (!visible) return null;

  return (
    <fieldset className="space-y-4 rounded-md border border-gray-200 p-4 dark:border-gray-700">
      <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">
        {t('form.option.legend')}
      </legend>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Combobox
          label={t('form.option.underlying')}
          aria-label={t('form.option.underlying')}
          options={underlyingOptions}
          value={underlyingSecurityId}
          onChange={(value) => setValue('underlyingSecurityId', value, { shouldDirty: true })}
          placeholder={t('form.option.underlyingPlaceholder')}
          error={errors?.underlyingSecurityId}
          valueIsId
          usePortal
        />
        {onRetrySecurities && (
          <div className="sm:col-span-2">
            <ReportError inline message={t('form.option.underlyingLoadFailed')} onRetry={onRetrySecurities} />
          </div>
        )}
        <Select
          label={t('form.option.right')}
          options={[
            { value: '', label: t('form.option.rightSelect') },
            { value: 'CALL', label: t('form.option.call') },
            { value: 'PUT', label: t('form.option.put') },
          ]}
          value={optionRight}
          onChange={(e) =>
            setValue('optionRight', e.target.value as SecurityFormData['optionRight'], {
              shouldDirty: true,
            })
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Controller
          name="strikePrice"
          control={control}
          render={({ field }) => (
            <CurrencyInput
              label={t('form.option.strike')}
              prefix={currencyCode ? getCurrencySymbol(currencyCode) : undefined}
              decimalPlaces={4}
              allowNegative={false}
              value={field.value}
              onChange={(value) => field.onChange(value)}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
              error={errors?.strikePrice}
            />
          )}
        />
        <Controller
          name="expirationDate"
          control={control}
          render={({ field }) => (
            <DateInput
              label={t('form.option.expiration')}
              value={field.value ?? ''}
              onDateChange={(date) => field.onChange(date)}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
              error={errors?.expirationDate}
            />
          )}
        />
        <Controller
          name="contractSize"
          control={control}
          render={({ field }) => (
            <NumericInput
              label={t('form.option.contractSize')}
              decimalPlaces={0}
              min={1}
              value={field.value}
              onChange={(value) => field.onChange(value)}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
            />
          )}
        />
      </div>

      {isEmployee && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Controller
              name="grantDate"
              control={control}
              render={({ field }) => (
                <DateInput
                  label={t('form.option.grantDate')}
                  value={field.value ?? ''}
                  onDateChange={(date) => field.onChange(date)}
                      onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                />
              )}
            />
            <Select
              label={t('form.option.taxKind')}
              options={[
                { value: 'NSO', label: t('form.option.nso') },
                { value: 'ISO', label: t('form.option.iso') },
              ]}
              value={optionTaxKind}
              onChange={(e) =>
                setValue('optionTaxKind', e.target.value as 'NSO' | 'ISO', { shouldDirty: true })
              }
            />
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.option.taxKindHint')}</p>
        </>
      )}
    </fieldset>
  );
}
