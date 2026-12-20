'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SplitEditor, type SplitRow } from '../SplitEditor';
import type { TransactionFormModel } from '../useTransactionFormModel';

/** What the model held when the dialog opened, for Cancel to put back. */
interface SplitSnapshot {
  wasSplit: boolean;
  splits: SplitRow[];
  amount: number;
}

/**
 * Microsoft Money's split window: the transaction's split lines in a dialog
 * over the form or the register row, rather than inline. The lines are the
 * form model's own and the editor is the standard `SplitEditor`, so the
 * arithmetic, the unassigned amount and the save are the ones the standard
 * form uses. OK keeps the lines; Cancel puts back what the model held when
 * the dialog opened.
 */
export function useMoneySplitDialog(model: TransactionFormModel) {
  const { isSplitMode, splits, watchedAmount, isForeign, handleModeChange, setSplits, setValue } =
    model;
  const [snapshot, setSnapshot] = useState<SplitSnapshot | null>(null);

  const open = () => {
    setSnapshot({ wasSplit: isSplitMode, splits, amount: watchedAmount || 0 });
    if (!isSplitMode) handleModeChange('split');
  };

  const keep = () => setSnapshot(null);

  const discard = () => {
    if (!snapshot) return;
    if (snapshot.wasSplit) {
      setSplits(snapshot.splits);
    } else {
      handleModeChange('normal');
    }
    // A foreign entry's amount is derived from the entered total and the rate,
    // which the split editor does not change; only an account-currency amount
    // is the editor's to have moved.
    if (!isForeign) {
      setValue('amount', snapshot.amount, { shouldDirty: true, shouldValidate: true });
    }
    setSnapshot(null);
  };

  return { isOpen: snapshot !== null, open, keep, discard, close: () => setSnapshot(null) };
}

export type MoneySplitDialogState = ReturnType<typeof useMoneySplitDialog>;

export function MoneySplitDialog({
  model,
  dialog,
}: {
  model: TransactionFormModel;
  dialog: MoneySplitDialogState;
}) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const {
    splits,
    setSplits,
    effectiveCategories,
    tags,
    tagUsage,
    accounts,
    watchedAccountId,
    watchedAmount,
    watchedCurrencyCode,
    watchedDate,
    defaultCurrency,
    isLoading,
    setValue,
    handleConvertToRegular,
    isForeign,
    entryCurrency,
    fxRate,
    jointSafeCategoryCreator,
  } = model;

  return (
    <Modal
      isOpen={dialog.isOpen}
      onClose={dialog.discard}
      maxWidth="5xl"
      allowOverflow
      pushHistory
      className="p-6"
      title={t('form.money.splitDialogTitle')}
    >
      <div className="ui-money-split">
        <SplitEditor
          splits={splits}
          onChange={setSplits}
          categories={effectiveCategories}
          tags={tags}
          tagUsage={tagUsage}
          accounts={accounts}
          sourceAccountId={watchedAccountId || ''}
          parentAccountSubType={
            accounts.find((a) => a.id === watchedAccountId)?.accountSubType ?? null
          }
          transactionAmount={watchedAmount || 0}
          disabled={isLoading}
          onTransactionAmountChange={(amount) =>
            setValue('amount', amount, { shouldDirty: true, shouldValidate: true })
          }
          currencyCode={watchedCurrencyCode || defaultCurrency}
          onConvertToRegular={(categoryId) => {
            handleConvertToRegular(categoryId);
            dialog.close();
          }}
          displayCurrencyCode={isForeign ? entryCurrency : undefined}
          displayRate={isForeign ? (fxRate ?? undefined) : undefined}
          onCreateCategory={jointSafeCategoryCreator}
          transactionDate={watchedDate}
          crossCurrencyTransfers
          investmentCharges
        />
        <div className="mt-6 flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={dialog.discard}>
            {tc('cancel')}
          </Button>
          <Button type="button" onClick={dialog.keep}>
            {t('form.money.splitDone')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
