'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useNumberFormat } from '@/hooks/useNumberFormat';

/** What to do with the amount the split lines leave unassigned. */
export type UnbalancedSplitResolution = 'changeTotal' | 'distribute' | 'leaveUncategorized';

type Choice = 'edit' | UnbalancedSplitResolution;

interface UnbalancedSplitDialogProps {
  isOpen: boolean;
  /** The transaction's total, in `currencyCode`. */
  transactionAmount: number;
  /** What the split lines add up to. */
  splitsTotal: number;
  /** `transactionAmount - splitsTotal`, never zero while the dialog is open. */
  remaining: number;
  currencyCode: string;
  /**
   * Whether the total may be set to the lines' sum. Not while the total is
   * derived from a foreign amount and a rate, nor when the lines sum to zero.
   */
  canChangeTotal: boolean;
  /**
   * Whether the difference may be spread over the lines. Not when a line's
   * amount is tied to something else: an investment line's to its trade, a
   * cross-currency transfer line's to the amount it delivers.
   */
  canDistribute: boolean;
  /** Go back to the split editor; nothing is saved and nothing is changed. */
  onReturn: () => void;
  /** Apply the choice and save. */
  onResolve: (resolution: UnbalancedSplitResolution) => void;
}

/**
 * Asked on save when the split lines do not add up to the transaction's total
 * (issue #3119): go back to the editor (the default), set the total to the
 * lines' sum, spread the difference over the lines, or keep the difference as
 * a line with no category.
 */
export function UnbalancedSplitDialog(props: UnbalancedSplitDialogProps) {
  // Mounted only while open, so every opening starts on the default choice.
  if (!props.isOpen) return null;
  return <UnbalancedSplitDialogBody {...props} />;
}

function UnbalancedSplitDialogBody({
  transactionAmount,
  splitsTotal,
  remaining,
  currencyCode,
  canChangeTotal,
  canDistribute,
  onReturn,
  onResolve,
}: UnbalancedSplitDialogProps) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const { formatCurrency } = useNumberFormat();
  const [choice, setChoice] = useState<Choice>('edit');

  const total = formatCurrency(transactionAmount, currencyCode);
  const sum = formatCurrency(splitsTotal, currencyCode);
  const unassigned = formatCurrency(remaining, currencyCode);

  const options: { id: Choice; label: string; disabled?: boolean; hint?: string }[] = [
    { id: 'edit', label: t('form.unbalancedSplit.returnToEditor') },
    {
      id: 'changeTotal',
      label: t('form.unbalancedSplit.changeTotal', { splitsTotal: sum }),
      disabled: !canChangeTotal,
    },
    {
      id: 'distribute',
      label: t('form.unbalancedSplit.distribute', { remaining: unassigned }),
      disabled: !canDistribute,
      hint: canDistribute ? undefined : t('form.unbalancedSplit.distributeUnavailable'),
    },
    {
      id: 'leaveUncategorized',
      label: t('form.unbalancedSplit.leaveUncategorized', { remaining: unassigned }),
    },
  ];

  const confirm = () => {
    if (choice === 'edit') onReturn();
    else onResolve(choice);
  };

  return (
    <Modal
      isOpen
      onClose={onReturn}
      title={t('form.unbalancedSplit.title')}
      maxWidth="lg"
      padding="md"
      pushHistory
      footer={
        <>
          <Button type="button" variant="outline" onClick={onReturn}>
            {tc('cancel')}
          </Button>
          <Button type="button" onClick={confirm}>
            {t('form.unbalancedSplit.confirm')}
          </Button>
        </>
      }
    >
      <p className="text-sm text-gray-700 dark:text-gray-300">
        {t('form.unbalancedSplit.message', { total, splitsTotal: sum, remaining: unassigned })}
      </p>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {t('form.unbalancedSplit.question', { remaining: unassigned })}
        </legend>
        <div className="mt-2 space-y-2">
          {options.map((option) => (
            <label
              key={option.id}
              className={`flex items-start gap-2 text-sm ${
                option.disabled ? 'opacity-50' : ''
              }`}
            >
              <input
                type="radio"
                name="unbalanced-split-choice"
                value={option.id}
                checked={choice === option.id}
                disabled={option.disabled}
                onChange={() => setChoice(option.id)}
                className="mt-0.5 text-blue-600 focus-visible:ring-blue-500"
              />
              <span className="text-gray-700 dark:text-gray-300">
                {option.label}
                {option.hint && (
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    {option.hint}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </Modal>
  );
}
