'use client';

import { MutableRefObject, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useForm, useWatch, type UseFormHandleSubmit } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { FormActions } from '@/components/ui/FormActions';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { useFormSubmitRef } from '@/hooks/useFormSubmitRef';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { newClientId } from '@/lib/client-id';
import { exchangeRatesApi, type CurrencyInfo } from '@/lib/exchange-rates';
import { createLogger } from '@/lib/logger';
import {
  accountEntities,
  limitHasFigures,
  newPlanValues,
  planPayload,
  planValues,
  type RetirementPlanFormValues,
} from '@/lib/retirement-plan-form';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { Payee } from '@/types/payee';
import {
  RETIREMENT_PLAN_NAME_MAX,
  type CreateRetirementPlanData,
  type RetirementPlan,
} from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';
import { RetirementPlanFormAccounts } from './RetirementPlanFormAccounts';
import { RetirementPlanFormDeadline } from './RetirementPlanFormDeadline';
import { RetirementPlanFormKinds } from './RetirementPlanFormKinds';
import { RetirementPlanFormLabel } from './RetirementPlanFormLabel';
import { RetirementPlanFormLimits } from './RetirementPlanFormLimits';
import { RetirementPlanFormSection } from './RetirementPlanFormSection';
import { firstPlanErrorPath, planFieldProps, revealPlanFormError } from './retirementPlanFormErrors';
import { buildRetirementPlanSchema } from './retirementPlanFormSchema';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

const logger = createLogger('RetirementPlanForm');

export interface RetirementPlanFormProps {
  /** The plan being edited; undefined is a new plan. */
  plan?: RetirementPlan;
  accounts: Account[];
  categories: Category[];
  payees: Payee[];
  taxForms: TaxForm[];
  /** Saves the plan; rejects on failure, which keeps the form as it is. */
  onSubmit: (data: CreateRetirementPlanData) => Promise<void>;
  onCancel: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
}

/**
 * Create or edit a retirement plan (docs/specs/retirement-accounts.md section
 * 7): its name, holder and currency, the accounts contributions land in, the
 * deadline that closes each year, the limits and the contribution kinds. A
 * new plan starts with one of each, so the simple case is a name, an
 * account, a category and a deadline.
 */
export function RetirementPlanForm({
  plan,
  accounts,
  categories,
  payees,
  taxForms,
  onSubmit,
  onCancel,
  onDirtyChange,
  submitRef,
}: RetirementPlanFormProps) {
  const t = useTranslations('taxes.retirementForm');
  const { defaultCurrency } = useNumberFormat();
  const stripName = useMainAccountName();
  const entities = useMemo(() => accountEntities(accounts, stripName), [accounts, stripName]);
  // Built once: a new plan's limit key must stay the one its kind names.
  const [defaultValues] = useState(() =>
    plan
      ? planValues(plan, entities)
      : newPlanValues({
          currencyCode: defaultCurrency,
          limitKey: newClientId(),
          limitName: t('limits.defaultName'),
          kindName: t('kinds.defaultName'),
        }),
  );
  const schema = useMemo(
    () => buildRetirementPlanSchema(t, plan, defaultValues.accounts),
    [t, plan, defaultValues.accounts],
  );
  const form = useForm<RetirementPlanFormValues>({
    resolver: zodResolver(schema),
    defaultValues,
    // `revealPlanFormError` does it: the library reaches registered inputs only.
    shouldFocusError: false,
  });
  const formId = useId();
  const {
    register,
    handleSubmit,
    control,
    setValue,
    trigger,
    formState: { errors, isSubmitting, isDirty, isSubmitted },
  } = form;

  useFormDirtyNotify(isDirty, onDirtyChange);

  // Names and account dates are checked against other rows, so a fix in one
  // row has to clear the error on another.
  const revalidate = useCallback(() => {
    if (isSubmitted) void trigger();
  }, [isSubmitted, trigger]);

  const submit = useCallback(
    async (values: RetirementPlanFormValues) => {
      try {
        await onSubmit(planPayload(values, plan, entities));
      } catch (error) {
        // The page has said why; the form stays open with what was typed.
        logger.error('Failed to save the retirement plan', error);
      }
    },
    [onSubmit, plan, entities],
  );
  const submitOrReveal: UseFormHandleSubmit<RetirementPlanFormValues> = useCallback(
    (onValid) =>
      handleSubmit(onValid, (refused) => {
        const path = firstPlanErrorPath(refused);
        // After the messages are drawn, which can open a folded row.
        if (path) requestAnimationFrame(() => revealPlanFormError(formId, path));
      }),
    [handleSubmit, formId],
  );
  // The unsaved-changes dialog's Save runs the same mapping as the Save button.
  useFormSubmitRef(submitRef, submitOrReveal, submit);

  const currencyCode = useWatch({ control, name: 'currencyCode' });
  const limits = useWatch({ control, name: 'limits' });
  // The figures are in the plan's currency, so the server refuses a change
  // while a limit this save keeps has one (spec section 6.7).
  const currencyLocked = limits.some((limit) => limitHasFigures(plan, limit.storedId));

  const [currencies, setCurrencies] = useState<CurrencyInfo[]>([]);
  useEffect(() => {
    let cancelled = false;
    exchangeRatesApi
      .getCurrencies()
      .then((list) => {
        if (!cancelled) setCurrencies(list);
      })
      .catch((error) => logger.warn('Failed to load currencies', error));
    return () => {
      cancelled = true;
    };
  }, []);
  // Until the list answers, and if it fails, the plan's own code is offered.
  const currencyOptions = useMemo(() => {
    const offered = currencies.filter((currency) => currency.kind !== 'CRYPTO' || currency.code === currencyCode);
    const options = [...offered]
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((currency) => ({ value: currency.code, label: t('currencyOption', { code: currency.code, name: currency.name }) }));
    return offered.some((currency) => currency.code === currencyCode)
      ? options
      : [{ value: currencyCode, label: currencyCode }, ...options];
  }, [currencies, currencyCode, t]);

  return (
    <form id={formId} onSubmit={submitOrReveal(submit)} className="space-y-6">
      <div className="space-y-4">
        <div {...planFieldProps('name')}>
          <Input
            id="retirement-plan-name"
            label={t('name')}
            placeholder={t('namePlaceholder')}
            maxLength={RETIREMENT_PLAN_NAME_MAX}
            error={errors.name?.message}
            {...register('name')}
          />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <RetirementPlanFormLabel htmlFor="retirement-plan-holder" text={t('holder')} help={t('holderHelp')} />
            <Input id="retirement-plan-holder" maxLength={RETIREMENT_PLAN_NAME_MAX} {...register('holderName')} />
          </div>
          <div {...planFieldProps('currencyCode')}>
            <RetirementPlanFormLabel
              htmlFor="retirement-plan-currency"
              text={t('currency')}
              help={t('currencyHelp')}
              align="right"
            />
            <Select
              id="retirement-plan-currency"
              options={currencyOptions}
              value={currencyCode}
              disabled={currencyLocked}
              aria-describedby={currencyLocked ? 'retirement-plan-currency-locked' : undefined}
              className={currencyLocked ? 'opacity-60' : undefined}
              onChange={(event) => setValue('currencyCode', event.target.value, { shouldDirty: true })}
              error={errors.currencyCode?.message}
            />
            {currencyLocked && (
              <p id="retirement-plan-currency-locked" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {t('currencyLocked')}
              </p>
            )}
          </div>
        </div>
      </div>

      <RetirementPlanFormAccounts form={form} entities={entities} revalidate={revalidate} />

      <RetirementPlanFormSection
        title={t('deadline.title')}
        help={t('deadline.help')}
        anchorProps={tourAnchor(TOUR_ANCHORS.retirementPlanDeadline)}
      >
        <RetirementPlanFormDeadline form={form} plan={plan} />
      </RetirementPlanFormSection>

      <RetirementPlanFormLimits form={form} plan={plan} revalidate={revalidate} />

      <RetirementPlanFormKinds
        form={form}
        storedKinds={plan?.kinds ?? []}
        categories={categories}
        payees={payees}
        taxForms={taxForms}
        revalidate={revalidate}
      />

      <FormActions
        onCancel={onCancel}
        isSubmitting={isSubmitting}
        submitLabel={plan ? t('saveChanges') : undefined}
        anchorProps={tourAnchor(TOUR_ANCHORS.retirementPlanFormActions)}
      />
    </form>
  );
}
