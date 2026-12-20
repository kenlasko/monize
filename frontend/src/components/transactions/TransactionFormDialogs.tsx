'use client';

import { Modal } from '@/components/ui/Modal';
import { TagForm } from '@/components/tags/TagForm';
import { ReactivatePayeeDialog } from '@/components/payees/ReactivatePayeeDialog';
import { ContactLookupDialog } from '@/components/payees/ContactLookupDialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { UnbalancedSplitDialog } from './UnbalancedSplitDialog';
import type { TransactionFormModel } from './useTransactionFormModel';

/**
 * The dialogs the transaction form opens over itself: a new tag, the contact
 * lookup for a payee just created, reactivating an inactive payee, and the
 * three warnings a save can raise. Drawn by every layout of the form (the
 * standard one and the Money style's), so each asks the same question.
 */
export function TransactionFormDialogs({ model }: { model: TransactionFormModel }) {
  const {
    t,
    defaultCurrency,
    showTagForm,
    setShowTagForm,
    handleTagCreate,
    contactLookup,
    showReactivateDialog,
    inactivePayeeMatch,
    handleReactivatePayee,
    handleCancelReactivation,
    isReactivating,
    counterpartConfirmData,
    setCounterpartConfirmData,
    handleCounterpartConfirm,
    unbalancedSplit,
    setUnbalancedSplit,
    handleUnbalancedSplitResolve,
    canDistributeUnassigned,
    watchedCurrencyCode,
    isForeign,
    reconciledConfirmData,
    setReconciledConfirmData,
    handleReconciledConfirm,
  } = model;

  return (
    <>
      {/* Tag Creation Modal */}
      <Modal isOpen={showTagForm} onClose={() => setShowTagForm(false)} maxWidth="lg" allowOverflow pushHistory className="p-6" title={t('form.newTagTitle')}>
        <TagForm
          onSubmit={handleTagCreate}
          onCancel={() => setShowTagForm(false)}
        />
      </Modal>

      {/* Warn before saving edits to a reconciled transaction */}
      {contactLookup.target && (
        <ContactLookupDialog
          isOpen
          payee={contactLookup.target}
          suggestions={contactLookup.candidates}
          saving={contactLookup.saving}
          onCancel={contactLookup.dismiss}
          onConfirm={contactLookup.apply}
        />
      )}

      {/* Warn before saving edits to a reconciled transaction */}
      <ReactivatePayeeDialog
        isOpen={showReactivateDialog}
        payee={inactivePayeeMatch}
        onReactivate={handleReactivatePayee}
        onCancel={handleCancelReactivation}
        isReactivating={isReactivating}
      />

      {/* Warn before converting a transfer whose other leg was cleared or reconciled */}
      <ConfirmDialog
        isOpen={counterpartConfirmData !== null}
        title={t('form.counterpartConfirm.title')}
        message={t('form.counterpartConfirm.message')}
        confirmLabel={t('form.counterpartConfirm.confirm')}
        variant="warning"
        pushHistory
        onConfirm={handleCounterpartConfirm}
        onCancel={() => setCounterpartConfirmData(null)}
      />

      {/* Ask what to do with an amount the split lines leave unassigned */}
      <UnbalancedSplitDialog
        isOpen={unbalancedSplit !== null}
        transactionAmount={unbalancedSplit?.data.amount ?? 0}
        splitsTotal={unbalancedSplit?.splitsTotal ?? 0}
        remaining={unbalancedSplit?.remaining ?? 0}
        currencyCode={watchedCurrencyCode || defaultCurrency}
        changeTotalBlocked={
          isForeign
            ? 'foreignEntry'
            : (unbalancedSplit?.splitsTotal ?? 0) === 0
              ? 'zeroLines'
              : null
        }
        canDistribute={canDistributeUnassigned}
        onReturn={() => setUnbalancedSplit(null)}
        onResolve={(resolution) => void handleUnbalancedSplitResolve(resolution)}
      />

      {/* Warn before saving edits to a reconciled transaction */}
      <ConfirmDialog
        isOpen={reconciledConfirmData !== null}
        title={t('form.reconciledConfirm.title')}
        message={t('form.reconciledConfirm.message')}
        confirmLabel={t('form.reconciledConfirm.confirm')}
        variant="warning"
        pushHistory
        onConfirm={handleReconciledConfirm}
        onCancel={() => setReconciledConfirmData(null)}
      />
    </>
  );
}
