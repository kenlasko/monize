'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { UseFormReturn } from 'react-hook-form';
import { Combobox } from '@/components/ui/Combobox';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import type { PlanKindValues, RetirementPlanFormValues } from '@/lib/retirement-plan-form';
import { RETIREMENT_PLAN_TAX_FORM_COPY_MAX, RETIREMENT_PLAN_TAX_TREATMENTS } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';
import { RetirementPlanFormLabel } from './RetirementPlanFormLabel';

interface RetirementPlanFormKindTaxProps {
  rowId: string;
  index: number;
  form: UseFormReturn<RetirementPlanFormValues>;
  kind: PlanKindValues;
  taxForms: TaxForm[];
}

/**
 * A kind's tax line (spec decision 10): a treatment, and with one an optional
 * form, line of that form and copy. The pickers of `CategoryTaxLineFields`,
 * without its percentage, tags and payees, which a kind does not have. The
 * line belongs to its form and all three to the treatment, so clearing or
 * changing one clears what hangs from it.
 */
export function RetirementPlanFormKindTax({ rowId, index, form, kind, taxForms }: RetirementPlanFormKindTaxProps) {
  const t = useTranslations('taxes.retirementForm.tax');
  const tt = useTranslations('categories.list.taxTreatment');
  const { register, setValue, formState } = form;
  const dirty = { shouldDirty: true } as const;

  // A form is found by its name or by any of its lines' names and numbers.
  const formOptions = useMemo(
    () =>
      taxForms.map((taxForm) => ({
        value: taxForm.id,
        label: taxForm.name,
        keywords: taxForm.lines.flatMap((line) => [line.name, ...(line.lineNumber ? [line.lineNumber] : [])]),
      })),
    [taxForms],
  );
  const lineOptions = useMemo(
    () =>
      (taxForms.find((taxForm) => taxForm.id === kind.taxFormId)?.lines ?? []).map((line) => ({
        value: line.id,
        label: line.lineNumber ? `${line.lineNumber} ${line.name}` : line.name,
      })),
    [taxForms, kind.taxFormId],
  );

  const changeTreatment = (value: string) => {
    const treatment = RETIREMENT_PLAN_TAX_TREATMENTS.find((option) => option === value) ?? '';
    setValue(`kinds.${index}.taxTreatment`, treatment, dirty);
    if (treatment === '') {
      setValue(`kinds.${index}.taxFormId`, '', dirty);
      setValue(`kinds.${index}.taxFormLineId`, '', dirty);
      setValue(`kinds.${index}.taxFormCopy`, '', dirty);
    }
  };
  const changeForm = (id: string) => {
    if (id === kind.taxFormId) return;
    setValue(`kinds.${index}.taxFormId`, id, dirty);
    setValue(`kinds.${index}.taxFormLineId`, '', dirty);
  };

  return (
    <div className="space-y-3">
      <div>
        <RetirementPlanFormLabel
          htmlFor={`retirement-plan-kind-treatment-${rowId}`}
          text={t('treatment')}
          help={t('treatmentHelp')}
        />
        <Select
          id={`retirement-plan-kind-treatment-${rowId}`}
          options={[
            { value: '', label: t('treatmentNone') },
            ...RETIREMENT_PLAN_TAX_TREATMENTS.map((value) => ({ value, label: tt(value) })),
          ]}
          value={kind.taxTreatment}
          onChange={(event) => changeTreatment(event.target.value)}
        />
      </div>
      {kind.taxTreatment !== '' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Combobox
            label={t('form')}
            aria-label={t('form')}
            placeholder={t('formPlaceholder')}
            options={formOptions}
            value={kind.taxFormId}
            onChange={changeForm}
            valueIsId
            usePortal
          />
          <Combobox
            label={t('line')}
            aria-label={t('line')}
            placeholder={t('linePlaceholder')}
            options={lineOptions}
            value={kind.taxFormLineId}
            onChange={(id) => setValue(`kinds.${index}.taxFormLineId`, id, dirty)}
            disabled={kind.taxFormId === ''}
            valueIsId
            usePortal
          />
          <Input
            id={`retirement-plan-kind-copy-${rowId}`}
            label={t('copy')}
            placeholder={t('copyPlaceholder')}
            maxLength={RETIREMENT_PLAN_TAX_FORM_COPY_MAX}
            error={formState.errors.kinds?.[index]?.taxFormCopy?.message}
            {...register(`kinds.${index}.taxFormCopy`)}
          />
        </div>
      )}
    </div>
  );
}
