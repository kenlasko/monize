'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form';
import { withCategoryIcons } from '@/components/categories/CategoryPickerIcon';
import { payeePickerOptions } from '@/components/payees/withPayeeIcons';
import { getCategorySelectOptionsFor } from '@/lib/categoryUtils';
import { emptyKind, type RetirementPlanFormValues } from '@/lib/retirement-plan-form';
import type { Category } from '@/types/category';
import type { Payee } from '@/types/payee';
import { MAX_RETIREMENT_PLAN_KINDS, type RetirementPlanKind } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';
import { RetirementPlanFormKindRow } from './RetirementPlanFormKindRow';
import { RetirementPlanFormSection } from './RetirementPlanFormSection';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

interface RetirementPlanFormKindsProps {
  form: UseFormReturn<RetirementPlanFormValues>;
  storedKinds: readonly RetirementPlanKind[];
  categories: Category[];
  payees: Payee[];
  taxForms: TaxForm[];
  /** Checks the form again after a change, once a save was tried. */
  revalidate: () => void;
}

/**
 * The plan's contribution kinds, in the order they are tried: a row of the
 * ledger counts in the first it matches (spec decision 7).
 */
export function RetirementPlanFormKinds({
  form,
  storedKinds,
  categories,
  payees,
  taxForms,
  revalidate,
}: RetirementPlanFormKindsProps) {
  const t = useTranslations('taxes.retirementForm.kinds');
  const { control, getValues } = form;
  const { fields, append, remove, move } = useFieldArray({ control, name: 'kinds' });
  const limits = useWatch({ control, name: 'limits' });

  // A contribution is a transfer in or a deposit, so every type is offered,
  // Transfer categories first.
  const categoryOptions = useMemo(
    () => withCategoryIcons(getCategorySelectOptionsFor(categories, 'transfer'), categories),
    [categories],
  );
  const payeeOptions = useMemo(() => payeePickerOptions(payees), [payees]);
  const limitOptions = [
    ...(limits ?? []).map((limit, index) => ({
      value: limit.key,
      label: limit.name.trim() || t('unnamedLimit', { index: index + 1 }),
    })),
    { value: '', label: t('noLimit') },
  ];

  return (
    <RetirementPlanFormSection
      title={t('title')}
      help={t('help')}
      anchorProps={tourAnchor(TOUR_ANCHORS.retirementPlanKinds)}
      add={{
        label: t('add'),
        onClick: () => append(emptyKind(getValues('limits')[0]?.key ?? '')),
        disabled: fields.length >= MAX_RETIREMENT_PLAN_KINDS,
        fullNote: t('max', { max: MAX_RETIREMENT_PLAN_KINDS }),
      }}
    >
      {fields.length > 1 && <p className="text-xs text-gray-500 dark:text-gray-400">{t('orderNote')}</p>}
      {fields.map((field, index) => (
        <RetirementPlanFormKindRow
          key={field.id}
          rowId={field.id}
          index={index}
          count={fields.length}
          form={form}
          initial={field}
          storedKinds={storedKinds}
          limitOptions={limitOptions}
          categoryOptions={categoryOptions}
          payeeOptions={payeeOptions}
          taxForms={taxForms}
          revalidate={revalidate}
          onMove={(by) => move(index, index + by)}
          onRemove={() => {
            remove(index);
            revalidate();
          }}
        />
      ))}
    </RetirementPlanFormSection>
  );
}
