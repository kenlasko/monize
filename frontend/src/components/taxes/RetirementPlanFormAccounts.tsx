'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { RemoveSplitLineButton } from '@/components/transactions/SplitLineButtons';
import { DateInput } from '@/components/ui/DateInput';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import { accountTypeTakesTaxAdvantaged } from '@/lib/account-tax-advantaged';
import { buildAccountDropdownOptions } from '@/lib/account-utils';
import {
  emptyAccount,
  type AccountEntities,
  type PlanAccountValues,
  type RetirementPlanFormValues,
} from '@/lib/retirement-plan-form';
import type { Account } from '@/types/account';
import { MAX_RETIREMENT_PLAN_ACCOUNTS } from '@/types/retirement-plan';
import { RetirementPlanFormDetails } from './RetirementPlanFormDetails';
import { PLAN_FORM_ROW_CLASS, RetirementPlanFormSection } from './RetirementPlanFormSection';
import { planFieldProps } from './retirementPlanFormErrors';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

interface RetirementPlanFormAccountsProps {
  form: UseFormReturn<RetirementPlanFormValues>;
  entities: AccountEntities;
  /** Checks the form again after a change, once a save was tried. */
  revalidate: () => void;
}

/** The reader's own account that holds money: the server refuses anyone else's. */
const takesContributions = (account: Account) =>
  accountTypeTakesTaxAdvantaged(account.accountType) && !account.isJoint && !account.managedPurpose;

/**
 * The accounts a plan's contributions land in, each with the dates it was in
 * use (spec section 6.2). An investment pair is one choice and one row.
 */
export function RetirementPlanFormAccounts({ form, entities, revalidate }: RetirementPlanFormAccountsProps) {
  const t = useTranslations('taxes.retirementForm.accounts');
  const { formatDate } = useDateFormat();
  const accountLabel = useAccountOptionLabel();
  const { control, setValue, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'accounts' });
  const rows = useWatch({ control, name: 'accounts' });

  const primaries = useMemo(
    () => Array.from(new Set(entities.values())).map((entity) => entity.primary),
    [entities],
  );
  // An account the plan already holds stays offered even where its type no
  // longer qualifies, so its row never reads as blank.
  const optionsFor = (heldId: string) => {
    const options = buildAccountDropdownOptions(
      primaries,
      (account) => takesContributions(account) || account.id === heldId,
      accountLabel,
    );
    return [
      { value: '', label: t('placeholder') },
      ...options,
      ...(heldId !== '' && !entities.has(heldId) ? [{ value: heldId, label: t('unknown') }] : []),
    ];
  };

  const change = (index: number, patch: Partial<PlanAccountValues>) => {
    for (const [field, value] of Object.entries(patch)) {
      setValue(`accounts.${index}.${field as keyof PlanAccountValues}`, value, { shouldDirty: true });
    }
    revalidate();
  };

  const datesNote = ({ validFrom, validTo }: PlanAccountValues) => {
    if (validFrom && validTo) return t('datesBetween', { from: formatDate(validFrom), to: formatDate(validTo) });
    if (validFrom) return t('datesFrom', { from: formatDate(validFrom) });
    return validTo ? t('datesTo', { to: formatDate(validTo) }) : undefined;
  };

  return (
    <RetirementPlanFormSection
      title={t('title')}
      help={t('help')}
      anchorProps={tourAnchor(TOUR_ANCHORS.retirementPlanAccounts)}
      add={{
        label: t('add'),
        onClick: () => append(emptyAccount()),
        disabled: fields.length >= MAX_RETIREMENT_PLAN_ACCOUNTS,
        fullNote: t('max', { max: MAX_RETIREMENT_PLAN_ACCOUNTS }),
      }}
    >
      {fields.map((field, index) => {
        const row = rows?.[index] ?? field;
        const errors = formState.errors.accounts?.[index];
        const account = entities.get(row.accountId)?.primary;
        const ordinal = index + 1;
        return (
          <div key={field.id} role="group" aria-label={t('row', { index: ordinal })} className={PLAN_FORM_ROW_CLASS}>
            <div className="absolute top-2 right-2">
              <RemoveSplitLineButton
                onClick={() => {
                  remove(index);
                  revalidate();
                }}
                title={t('remove', { index: ordinal })}
              />
            </div>
            <div className="pr-8" {...planFieldProps(`accounts.${index}.accountId`)}>
              <AccountSelect
                id={`retirement-plan-account-${field.id}`}
                label={t('account')}
                options={optionsFor(row.accountId)}
                value={row.accountId}
                onChange={(event) => change(index, { accountId: event.target.value })}
                error={errors?.accountId?.message}
              />
              {account && !account.isTaxAdvantaged && (
                <p role="note" className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                  {t('notTaxAdvantaged')}
                </p>
              )}
            </div>
            <RetirementPlanFormDetails
              label={t('dates')}
              closedNote={datesNote(row)}
              defaultOpen={row.validFrom !== '' || row.validTo !== ''}
              hasError={!!errors?.validTo}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <DateInput
                  id={`retirement-plan-account-from-${field.id}`}
                  label={t('validFrom')}
                  value={row.validFrom}
                  onDateChange={(date) => change(index, { validFrom: date })}
                />
                <div {...planFieldProps(`accounts.${index}.validTo`)}>
                  <DateInput
                    id={`retirement-plan-account-to-${field.id}`}
                    label={t('validTo')}
                    value={row.validTo}
                    onDateChange={(date) => change(index, { validTo: date })}
                    error={errors?.validTo?.message}
                  />
                </div>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('datesHelp')}</p>
            </RetirementPlanFormDetails>
          </div>
        );
      })}
    </RetirementPlanFormSection>
  );
}
