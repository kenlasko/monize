'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form';
import { TradeRowButtons } from '@/components/email-receipts/TradeRowButtons';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { newClientId } from '@/lib/client-id';
import { limitHasFigures, type RetirementPlanFormValues } from '@/lib/retirement-plan-form';
import {
  MAX_RETIREMENT_PLAN_LIMITS,
  RETIREMENT_PLAN_NAME_MAX,
  RETIREMENT_PLAN_ROOM_MODES,
  type RetirementPlan,
} from '@/types/retirement-plan';
import { PLAN_FORM_ROW_CLASS, RetirementPlanFormSection } from './RetirementPlanFormSection';
import { planFieldProps } from './retirementPlanFormErrors';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

interface RetirementPlanFormLimitsProps {
  form: UseFormReturn<RetirementPlanFormValues>;
  plan?: RetirementPlan;
  /** Checks the form again after a change, once a save was tried. */
  revalidate: () => void;
}

/**
 * The plan's yearly maximums (spec decision 6): a name and how its figures
 * are read. The figures themselves belong to the year form.
 */
export function RetirementPlanFormLimits({ form, plan, revalidate }: RetirementPlanFormLimitsProps) {
  const t = useTranslations('taxes.retirementForm.limits');
  const { control, register, getValues, setValue, formState } = form;
  const { fields, append, remove, move } = useFieldArray({ control, name: 'limits' });
  const rows = useWatch({ control, name: 'limits' });
  // The limit waiting for its "remove with its figures" answer, by key.
  const [removingKey, setRemovingKey] = useState<string | null>(null);

  // A kind that used the limit now uses none, and its own field says so.
  const removeLimit = (key: string) => {
    const index = getValues('limits').findIndex((limit) => limit.key === key);
    if (index === -1) return;
    getValues('kinds').forEach((kind, i) => {
      if (kind.limitKey === key) setValue(`kinds.${i}.limitKey`, '', { shouldDirty: true });
    });
    remove(index);
    revalidate();
  };

  return (
    <RetirementPlanFormSection
      title={t('title')}
      help={t('help')}
      anchorProps={tourAnchor(TOUR_ANCHORS.retirementPlanLimits)}
      add={{
        label: t('add'),
        onClick: () => append({ key: newClientId(), storedId: '', name: '', roomMode: 'TOTAL' }),
        disabled: fields.length >= MAX_RETIREMENT_PLAN_LIMITS,
        fullNote: t('max', { max: MAX_RETIREMENT_PLAN_LIMITS }),
      }}
    >
      {fields.map((field, index) => {
        const ordinal = index + 1;
        const roomMode = rows?.[index]?.roomMode ?? field.roomMode;
        return (
          <div key={field.id} role="group" aria-label={t('row', { index: ordinal })} className={PLAN_FORM_ROW_CLASS}>
            {/* A plan keeps at least one limit, so a lone one has nothing to move or remove. */}
            {fields.length > 1 && (
              <TradeRowButtons
                index={index}
                count={fields.length}
                labels={{
                  up: t('moveUp', { index: ordinal }),
                  down: t('moveDown', { index: ordinal }),
                  remove: t('remove', { index: ordinal }),
                }}
                onMove={(by) => move(index, index + by)}
                onRemove={() =>
                  limitHasFigures(plan, field.storedId) ? setRemovingKey(field.key) : removeLimit(field.key)
                }
              />
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div {...planFieldProps(`limits.${index}.name`)}>
                <Input
                  id={`retirement-plan-limit-name-${field.id}`}
                  label={t('name')}
                  maxLength={RETIREMENT_PLAN_NAME_MAX}
                  error={formState.errors.limits?.[index]?.name?.message}
                  {...register(`limits.${index}.name`, { onChange: revalidate })}
                />
              </div>
              <div>
                <Select
                  id={`retirement-plan-limit-mode-${field.id}`}
                  label={t('roomMode')}
                  options={RETIREMENT_PLAN_ROOM_MODES.map((mode) => ({ value: mode, label: t(`roomModes.${mode}`) }))}
                  {...register(`limits.${index}.roomMode`)}
                />
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t(`roomModeHelp.${roomMode}`)}</p>
              </div>
            </div>
          </div>
        );
      })}
      <ConfirmDialog
        isOpen={removingKey !== null}
        title={t('confirmRemove.title')}
        message={t('confirmRemove.message', {
          name: rows?.find((limit) => limit.key === removingKey)?.name ?? '',
        })}
        confirmLabel={t('confirmRemove.confirm')}
        variant="danger"
        onConfirm={() => {
          if (removingKey !== null) removeLimit(removingKey);
          setRemovingKey(null);
        }}
        onCancel={() => setRemovingKey(null)}
      />
    </RetirementPlanFormSection>
  );
}
