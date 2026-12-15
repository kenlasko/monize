'use client';

import type { ComponentProps } from 'react';
import { useTranslations } from 'next-intl';
import { useWatch, type UseFormReturn } from 'react-hook-form';
import { TradeRowButtons } from '@/components/email-receipts/TradeRowButtons';
import { Combobox } from '@/components/ui/Combobox';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  isStoredUntracked,
  type PlanKindValues,
  type RetirementPlanFormValues,
} from '@/lib/retirement-plan-form';
import { RETIREMENT_PLAN_NAME_MAX, type RetirementPlanKind } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';
import { RetirementPlanFormKindTax } from './RetirementPlanFormKindTax';
import { RetirementPlanFormLabel } from './RetirementPlanFormLabel';
import { PLAN_FORM_ROW_CLASS } from './RetirementPlanFormSection';
import { planFieldProps } from './retirementPlanFormErrors';

interface RetirementPlanFormKindRowProps {
  rowId: string;
  index: number;
  count: number;
  form: UseFormReturn<RetirementPlanFormValues>;
  /** The row as the list holds it, until the watched values arrive. */
  initial: PlanKindValues;
  storedKinds: readonly RetirementPlanKind[];
  limitOptions: ComponentProps<typeof Select>['options'];
  categoryOptions: ComponentProps<typeof Combobox>['options'];
  payeeOptions: ComponentProps<typeof Combobox>['options'];
  taxForms: TaxForm[];
  revalidate: () => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}

/**
 * One contribution kind: its name, the limit it uses, what marks it (a payee,
 * a category and the transfers-only switch, in any combination but at least
 * one) and its tax line.
 */
export function RetirementPlanFormKindRow({
  rowId,
  index,
  count,
  form,
  initial,
  storedKinds,
  limitOptions,
  categoryOptions,
  payeeOptions,
  taxForms,
  revalidate,
  onMove,
  onRemove,
}: RetirementPlanFormKindRowProps) {
  const t = useTranslations('taxes.retirementForm.kinds');
  const { control, register, setValue, formState } = form;
  const kind = useWatch({ control, name: `kinds.${index}` }) ?? initial;
  const errors = formState.errors.kinds?.[index];
  const ordinal = index + 1;

  const setId = (field: 'categoryId' | 'payeeId', value: string) => {
    setValue(`kinds.${index}.${field}`, value, { shouldDirty: true });
    revalidate();
  };

  return (
    <div role="group" aria-label={t('row', { index: ordinal })} className={PLAN_FORM_ROW_CLASS}>
      <TradeRowButtons
        index={index}
        count={count}
        labels={{
          up: t('moveUp', { index: ordinal }),
          down: t('moveDown', { index: ordinal }),
          remove: t('remove', { index: ordinal }),
        }}
        onMove={onMove}
        onRemove={onRemove}
      />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div {...planFieldProps(`kinds.${index}.name`)}>
          <Input
            id={`retirement-plan-kind-name-${rowId}`}
            label={t('name')}
            maxLength={RETIREMENT_PLAN_NAME_MAX}
            error={errors?.name?.message}
            {...register(`kinds.${index}.name`, { onChange: revalidate })}
          />
        </div>
        <Select
          id={`retirement-plan-kind-limit-${rowId}`}
          label={t('limit')}
          options={limitOptions}
          value={kind.limitKey}
          onChange={(event) => setValue(`kinds.${index}.limitKey`, event.target.value, { shouldDirty: true })}
        />
      </div>
      <div
        role="group"
        aria-labelledby={`retirement-plan-kind-match-${rowId}`}
        aria-describedby={`retirement-plan-kind-match-note-${rowId}`}
        className="space-y-3"
        {...planFieldProps(`kinds.${index}.categoryId`)}
      >
        <div>
          <p id={`retirement-plan-kind-match-${rowId}`} className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {t('match')}
          </p>
          <p id={`retirement-plan-kind-match-note-${rowId}`} className="text-xs text-gray-500 dark:text-gray-400">
            {t('matchNote')}
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <RetirementPlanFormLabel text={t('payee')} help={t('payeeHelp')} />
            <Combobox
              aria-label={t('payee')}
              placeholder={t('payeePlaceholder')}
              options={payeeOptions}
              value={kind.payeeId}
              onChange={(value) => setId('payeeId', value)}
              valueIsId
              usePortal
            />
          </div>
          <div>
            <RetirementPlanFormLabel text={t('category')} help={t('categoryHelp')} align="right" />
            <Combobox
              aria-label={t('category')}
              placeholder={t('categoryPlaceholder')}
              options={categoryOptions}
              value={kind.categoryId}
              onChange={(value) => setId('categoryId', value)}
              valueIsId
              usePortal
            />
          </div>
        </div>
        <div className="flex items-start gap-3">
          <ToggleSwitch
            checked={kind.matchTransfersIn}
            onChange={(value) => {
              setValue(`kinds.${index}.matchTransfersIn`, value, { shouldDirty: true });
              revalidate();
            }}
            label={t('transfersIn')}
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">
            {t('transfersIn')}
            <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('transfersInHelp')}</span>
          </span>
        </div>
        {errors?.categoryId?.message && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {errors.categoryId.message}
          </p>
        )}
      </div>
      {isStoredUntracked(kind, storedKinds) && (
        <p role="note" className="text-xs text-amber-700 dark:text-amber-300">
          {t('untracked')}
        </p>
      )}
      <RetirementPlanFormKindTax rowId={rowId} index={index} form={form} kind={kind} taxForms={taxForms} />
    </div>
  );
}
