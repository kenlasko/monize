'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { FormActions } from '@/components/ui/FormActions';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { monthRange } from '@/lib/budget-plan';

export type PlanActionMode = 'fill' | 'copy';
export type PlanActualsSource = 'thisYear' | 'lastYear';

export interface PlanActionRequest {
  mode: PlanActionMode;
  months: string[];
  /** The amount to set, for `fill`. */
  amount?: number;
  /** Whose actuals to copy, for `copy`. */
  source?: PlanActualsSource;
}

interface BudgetPlanActionDialogProps {
  mode: PlanActionMode;
  months: readonly string[];
  /** How many lines the action applies to (the selected ones). */
  lineCount: number;
  decimalPlaces: number;
  isApplying: boolean;
  onApply: (request: PlanActionRequest) => void;
  onClose: () => void;
}

/**
 * Applies one amount, or a year's actuals, to a range of months of the
 * selected lines (docs/specs/budget-monthly-plan.md). The draft changes; the
 * plan is written only when the reader saves.
 */
export function BudgetPlanActionDialog({
  mode,
  months,
  lineCount,
  decimalPlaces,
  isApplying,
  onApply,
  onClose,
}: BudgetPlanActionDialogProps) {
  const t = useTranslations('budgets');
  const formatDate = useChartDateFormat();
  const [from, setFrom] = useState(months[0]);
  const [to, setTo] = useState(months[months.length - 1]);
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [source, setSource] = useState<PlanActualsSource>('thisYear');

  const monthOptions = months.map((m) => ({ value: m, label: formatDate(`${m}-01`, 'MMMM yyyy') }));
  const canApply = lineCount > 0 && (mode === 'copy' || amount !== undefined);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canApply) return;
    onApply({
      mode,
      months: monthRange(months, from, to),
      ...(mode === 'fill' ? { amount } : { source }),
    });
  };

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={mode === 'fill' ? t('plan.fillTitle') : t('plan.copyTitle')}
      padding="md"
    >
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {mode === 'fill'
            ? t('plan.fillHint', { count: lineCount })
            : t('plan.copyHint', { count: lineCount })}
        </p>
        {mode === 'fill' ? (
          <CurrencyInput
            label={t('plan.amount')}
            value={amount}
            onChange={setAmount}
            decimalPlaces={decimalPlaces}
            allowNegative={false}
          />
        ) : (
          <Select
            label={t('plan.source')}
            value={source}
            onChange={(e) => setSource(e.target.value as PlanActualsSource)}
            options={[
              { value: 'thisYear', label: t('plan.sourceThisYear') },
              { value: 'lastYear', label: t('plan.sourceLastYear') },
            ]}
          />
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t('plan.fromMonth')}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            options={monthOptions}
          />
          <Select
            label={t('plan.toMonth')}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            options={monthOptions}
          />
        </div>
        <FormActions
          onCancel={onClose}
          submitLabel={mode === 'fill' ? t('plan.fillApply') : t('plan.copyApply')}
          isSubmitting={isApplying}
          submitDisabled={!canApply}
        />
      </form>
    </Modal>
  );
}
