'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { NumericInput } from '@/components/ui/NumericInput';
import { Select } from '@/components/ui/Select';
import { treatmentTakesPercentage } from '@/lib/category-tax';
import type { LineTaxTreatment } from '@/lib/tax-line-categories';
import type { TaxTreatment } from '@/types/category';

/** The choice that keeps each selected category's own treatment. */
export const KEEP_TREATMENT = '';
/** The choice that clears the selected categories' treatment ("Not set"). */
export const NO_TREATMENT = 'NONE';

/** The tax fields a row's treatment choice writes, or `null` to keep each category's own. */
export function lineTaxTreatmentOf(choice: string, percentage: number | undefined): LineTaxTreatment | null {
  if (choice === KEEP_TREATMENT) return null;
  if (choice === NO_TREATMENT) return { taxTreatment: null, taxPercentage: null };
  if (!treatmentTakesPercentage(choice)) return { taxTreatment: choice as TaxTreatment, taxPercentage: null };
  // An empty percentage keeps each category's own rather than erasing it.
  return percentage === undefined
    ? { taxTreatment: choice as TaxTreatment }
    : { taxTreatment: choice as TaxTreatment, taxPercentage: percentage };
}

/** The choice a row starts at for a treatment the selected categories share. */
export function lineTaxTreatmentChoice(tax: LineTaxTreatment | null | undefined): string {
  if (!tax) return KEEP_TREATMENT;
  return tax.taxTreatment ?? NO_TREATMENT;
}

interface LineTaxTreatmentFieldsProps {
  /** The treatments every selected category takes; empty while none is selected. */
  treatments: readonly TaxTreatment[];
  /** `KEEP_TREATMENT`, `NO_TREATMENT` or one of `treatments`. */
  value: string;
  onChange: (value: string) => void;
  percentage: number | undefined;
  onPercentageChange: (value: number | undefined) => void;
}

/**
 * Tools > Taxes > Tax forms & lines: the tax treatment (and its percentage)
 * of the categories selected for a line (issue #3045). The same category
 * fields as the category form's Tax section, offered here so a line can be
 * set up without opening each category; the choice is written to every
 * selected category when the line is saved.
 */
export function LineTaxTreatmentFields({
  treatments,
  value,
  onChange,
  percentage,
  onPercentageChange,
}: LineTaxTreatmentFieldsProps) {
  const t = useTranslations('taxes.forms');
  const tt = useTranslations('categories.list.taxTreatment');
  const id = useId();
  const options = [
    { value: KEEP_TREATMENT, label: t('lineTaxTreatmentKeep') },
    { value: NO_TREATMENT, label: t('lineTaxTreatmentNone') },
    ...treatments.map((treatment) => ({ value: treatment, label: tt(treatment) })),
  ];

  return (
    <>
      <div className="min-w-0 sm:flex-1">
        <Select
          id={`${id}-treatment`}
          aria-label={t('lineTaxTreatmentLabel')}
          options={options}
          value={value}
          disabled={treatments.length === 0}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      {treatmentTakesPercentage(value) && (
        <div className="sm:w-28">
          <NumericInput
            aria-label={t('lineTaxPercentageLabel')}
            placeholder={t('lineTaxPercentagePlaceholder')}
            value={percentage}
            onChange={onPercentageChange}
            decimalPlaces={2}
            min={0.01}
            max={100}
          />
        </div>
      )}
    </>
  );
}
