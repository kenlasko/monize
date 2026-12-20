'use client';

import { SharedLinkedTransactionNotice } from "@/components/shared-expenses/SharedLinkedTransactionNotice";
import { useState, useCallback } from 'react';
import '@/lib/zodConfig';
import { Select } from '@/components/ui/Select';
import { SplitEditor } from './SplitEditor';
import { UnbalancedSplitDialog } from './UnbalancedSplitDialog';
import { NormalTransactionFields } from './NormalTransactionFields';
import { SplitTransactionFields } from './SplitTransactionFields';
import { CurrencyPickerButton } from './CurrencyPickerButton';
import { HelpLink } from '@/components/help/HelpLink';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { FX_RATE_DISPLAY_DECIMALS, getCurrencySymbol, entryDecimalPlaces } from '@/lib/format';
import { TransferTransactionFields } from './TransferTransactionFields';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Modal } from '@/components/ui/Modal';
import { TagForm } from '@/components/tags/TagForm';
import { formatDatetimeLocal, parseDatetimeFromFormat } from '@/lib/utils';
import { isLinkablePurchase } from '@/lib/warranties';
import { TransactionStatus } from '@/types/transaction';
import { ReactivatePayeeDialog } from '@/components/payees/ReactivatePayeeDialog';
import { ContactLookupDialog } from '@/components/payees/ContactLookupDialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { AttachmentsSection } from './AttachmentsSection';
import { TransactionWarrantiesLine } from './TransactionWarrantiesLine';
import { DeliveryProgress } from '@/components/deliveries/DeliveryProgress';
import { FormActions } from '@/components/ui/FormActions';
import { TRANSACTION_NOTE_MAX_LENGTH } from '@/lib/transaction-note';
import { NoteLinks } from '@/components/ui/LinkifiedText';
import {
  useTransactionFormModel,
  TransactionFormFieldsProps,
  TransactionFormProps,
} from './useTransactionFormModel';

function TransactionFormFields(props: TransactionFormFieldsProps) {
  const { transaction, duplicateFrom, onCancel, onOpenWarranty, onWarrantyLinked, onDeliveriesChanged } = props;
  const {
    t,
    th,
    userId,
    shareAfterCreate,
    setShareAfterCreate,
    actingAsDelegate,
    defaultCurrency,
    formatCurrency,
    formatNumber,
    showCreatedAt,
    timeFormat,
    isLoading,
    isSavingForWarranty,
    submitMode,
    setSubmitMode,
    canCreateAnother,
    stagedAttachments,
    setStagedAttachments,
    accounts,
    transferCandidates,
    payeeAliasMap,
    tags,
    draftPayeeName,
    selectedTagIds,
    setSelectedTagIds,
    selectedPayeeId,
    selectedCategoryId,
    contactLookup,
    inactivePayeeMatch,
    showReactivateDialog,
    isReactivating,
    mode,
    isConversionLocked,
    splitDisabled,
    isSplitMode,
    splits,
    setSplits,
    transferToAccountId,
    setTransferToAccountId,
    transferTargetAmount,
    setTransferTargetAmount,
    transferPayeeId,
    setTransferPayeeId,
    transferPayeeName,
    setTransferPayeeName,
    entryCurrency,
    foreignAmount,
    fxRate,
    fxRateLoading,
    fxRateLookupFailed,
    register,
    setValue,
    errors,
    watchedAccountId,
    watchedAmount,
    watchedCurrencyCode,
    watchedPayeeName,
    watchedDescription,
    autoGrowDescription,
    descriptionId,
    descriptionRegisterRef,
    descriptionField,
    watchedDate,
    selectedIsJoint,
    accountCurrency,
    isForeign,
    crossCurrencyInfo,
    transferFx,
    effectiveCategories,
    effectivePayees,
    categoryOptions,
    transferCategoryOptions,
    tagOptions,
    tagUsage,
    handleModeChange,
    handleSplitModeToggle,
    handleConvertToRegular,
    handleQuickFill,
    handlePayeeChange,
    handlePayeeCreate,
    handleReactivatePayee,
    handleCancelReactivation,
    handleCategoryChange,
    handleAmountChange,
    handleSplitTotalChange,
    keepPinnedTotal,
    fxFeePercent,
    fxFeeApplies,
    fxFeeAmount,
    fxTotal,
    handleForeignAmountChange,
    handleConvertedTotalOverride,
    handleEntryCurrencyChange,
    handleAccountChange,
    jointSafeCategoryCreator,
    handleCategoryCreate,
    handleTransferCategoryCreate,
    dateFormat,
    formatDate,
    createdAtValue,
    setCreatedAtValue,
    createdAtDisplay,
    setCreatedAtDisplay,
    showTagForm,
    setShowTagForm,
    handleTagCreate,
    reconciledConfirmData,
    setReconciledConfirmData,
    counterpartConfirmData,
    setCounterpartConfirmData,
    unbalancedSplit,
    setUnbalancedSplit,
    modeLabel,
    canCreateShared,
    isConversion,
    submitOptions,
    guardedSubmit,
    addWarranty,
    showWarrantiesLine,
    handleReconciledConfirm,
    handleUnbalancedSplitResolve,
    canDistributeUnassigned,
    handleCounterpartConfirm,
  } = useTransactionFormModel(props);

  const createdAtSlot = showCreatedAt && transaction ? (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
        {t('form.fields.createDate')}
      </label>
      <input
        type="text"
        value={createdAtDisplay}
        onChange={(e) => {
          setCreatedAtDisplay(e.target.value);
          const parsed = parseDatetimeFromFormat(e.target.value, dateFormat);
          if (parsed) {
            setCreatedAtValue(parsed);
          }
        }}
        onBlur={() => {
          const parsed = parseDatetimeFromFormat(createdAtDisplay, dateFormat);
          if (parsed) {
            setCreatedAtValue(parsed);
            setCreatedAtDisplay(formatDatetimeLocal(parsed, dateFormat, timeFormat));
          } else if (createdAtValue) {
            setCreatedAtDisplay(formatDatetimeLocal(createdAtValue, dateFormat, timeFormat));
          }
        }}
        placeholder={`${dateFormat === 'browser' ? 'MM/DD/YYYY' : dateFormat} ${timeFormat === '12h' ? 'h:mm AM/PM' : 'HH:mm'}`}
        className="block w-full rounded-md border-gray-300 dark:border-gray-600 shadow-sm focus:border-blue-500 focus:ring-blue-500 dark:bg-gray-800 dark:text-gray-100 dark:focus:border-blue-400 dark:focus:ring-blue-400"
      />
    </div>
  ) : undefined;

  // Currency picker button, placed left of the Amount input (normal/split only).
  const currencyPickerSlot =
    mode !== 'transfer' ? (
      <CurrencyPickerButton
        value={entryCurrency}
        accountCurrencyCode={accountCurrency}
        onChange={handleEntryCurrencyChange}
        disabled={isLoading}
        anchorProps={tourAnchor(TOUR_ANCHORS.transactionCurrencyField)}
      />
    ) : undefined;

  // While entering a foreign currency, the converted account-currency amount
  // (fee included) sits directly beside the Amount input (same width). The rate
  // and fee text render together on one line below, spanning both columns.
  const convertedAmountSlot = isForeign ? (
    // Mounts only while entering a foreign currency, so a guided tour can watch
    // this anchor to detect that the user actually picked one (its `appear`
    // advance) -- covering both an existing currency and the Add-currency flow.
    <div {...tourAnchor(TOUR_ANCHORS.transactionConvertedAmount)}>
      <CurrencyInput
        label={t('form.fx.totalInCurrency', { currency: accountCurrency })}
        prefix={getCurrencySymbol(accountCurrency)}
        decimalPlaces={entryDecimalPlaces(accountCurrency)}
        value={keepPinnedTotal ? watchedAmount : fxTotal}
        disabled={keepPinnedTotal}
        onChange={handleConvertedTotalOverride}
        allowSignToggle
      />
    </div>
  ) : undefined;

  const fxCaptionSlot = isForeign ? (
    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
      {fxRate != null ? (
        <span>
          {t('form.fx.rateCaption', {
            from: entryCurrency,
            rate: formatNumber(fxRate, FX_RATE_DISPLAY_DECIMALS),
            to: accountCurrency,
            date: watchedDate ? formatDate(watchedDate) : watchedDate,
          })}{' '}
          <HelpLink
            link="currencyRatesOnTransactions"
            className="underline hover:text-gray-700 dark:hover:text-gray-200"
          >
            {th('learnMore')}
          </HelpLink>
        </span>
      ) : !keepPinnedTotal && !fxRateLoading && !fxRateLookupFailed ? (
        // Only when the server answered "none". A failed request says nothing
        // about whether a rate exists, so it shows no caption rather than a
        // claim it cannot support.
        <span className="text-amber-600 dark:text-amber-400">
          {t('form.fx.noRateWarning', {
            from: entryCurrency,
            to: accountCurrency,
            date: watchedDate ? formatDate(watchedDate) : watchedDate,
          })}{' '}
          <HelpLink link="currencyRateHistory" className="underline hover:text-amber-800 dark:hover:text-amber-200">
            {th('learnMore')}
          </HelpLink>
        </span>
      ) : null}
      {fxFeeApplies && fxTotal !== undefined && (
        <span>
          {' '}
          {t('form.fx.feeCaption', {
            percent: formatNumber(
              fxFeePercent as number,
              // Keep the fee percent's own precision (up to 4 dp) instead of
              // forcing trailing zeros, while still using the locale separators.
              Math.min(4, (String(fxFeePercent).split('.')[1] || '').length),
            ),
            fee: formatCurrency(Math.abs(fxFeeAmount), accountCurrency),
          })}
        </span>
      )}
    </p>
  ) : undefined;

  if (transaction?.sharedExpensePostingId) return <SharedLinkedTransactionNotice postingId={transaction.sharedExpensePostingId} transactionId={transaction.id} onClose={onCancel} />;

  return (
    <form
      {...tourAnchor(TOUR_ANCHORS.transactionForm)}
      onSubmit={(event) => guardedSubmit(undefined, event)}
      className="ui-entry space-y-4"
    >
      {/* Mode selector: every mode, for a new entry and for an edit alike. An
          edit saved in the other family converts the row in place through its
          own route (issue #1937). Only a leg whose pairing is not this form's
          to change (a split-transfer leg, a cross-owner pair) has no tabs. */}
      {!isConversionLocked && (
        <div role="group" aria-label={t('form.modeGroupLabel')} className="ui-entry-modes flex space-x-2 pb-2 border-b dark:border-gray-700">
          <button
            type="button"
            onClick={() => handleModeChange('normal')}
            aria-pressed={mode === 'normal'}
            className={`px-3 py-1.5 text-sm rounded-md font-medium transition-colors ${
              mode === 'normal'
                ? 'bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            {t('form.modeTransaction')}
          </button>
          {/* Greyed out while a tour asks for the simple form, so the
              walkthrough cannot be derailed into a mode it does not cover. */}
          <button
            type="button"
            onClick={() => handleModeChange('split')}
            aria-pressed={mode === 'split'}
            disabled={splitDisabled || selectedIsJoint}
            title={
              selectedIsJoint
                ? t('form.jointSplitDisabled')
                : splitDisabled
                  ? t('form.splitDisabledDuringTour')
                  : undefined
            }
            className={`px-3 py-1.5 text-sm rounded-md font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              mode === 'split'
                ? 'bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:hover:bg-transparent'
            }`}
          >
            {t('form.modeSplit')}
          </button>
          <button
            type="button"
            onClick={() => handleModeChange('transfer')}
            aria-pressed={mode === 'transfer'}
            className={`px-3 py-1.5 text-sm rounded-md font-medium transition-colors ${
              mode === 'transfer'
                ? 'bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            {t('form.modeTransfer')}
          </button>
        </div>
      )}

      {/* A transfer leg the form can only keep a transfer: say so instead of
          offering tabs whose save the server would refuse. */}
      {isConversionLocked && (
        <div className="pb-2 border-b dark:border-gray-700 space-y-1">
          <div className="flex items-center space-x-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200">
              {t('form.transferBadge')}
            </span>
            <span className="text-sm text-gray-500 dark:text-gray-400">
              {t('form.isLinkedTransfer')}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.conversionLockedNote')}</p>
        </div>
      )}

      {/* Delivery tracking: a saved purchase on the reader's own account. Below
          the mode tabs, never above them: Folio pulls the tabs flush to the top
          of the slip with a negative margin, which would lay them over anything
          drawn first. */}
      {transaction && !selectedIsJoint && !actingAsDelegate && <DeliveryProgress key={transaction.id} transactionId={transaction.id} onChanged={onDeliveriesChanged} />}

      {mode === 'normal' && (
        <NormalTransactionFields
          register={register}
          setValue={setValue}
          errors={errors}
          watchedAccountId={watchedAccountId}
          onAccountChange={handleAccountChange}
          watchedAmount={watchedAmount}
          watchedCurrencyCode={watchedCurrencyCode}
          watchedPayeeName={watchedPayeeName}
          accounts={accounts}
          selectedPayeeId={selectedPayeeId}
          selectedCategoryId={selectedCategoryId}
          payees={effectivePayees}
          payeeAliasMap={payeeAliasMap}
          categoryOptions={categoryOptions}
          handlePayeeChange={handlePayeeChange}
          handlePayeeCreate={handlePayeeCreate}
          handleCategoryChange={handleCategoryChange}
          handleCategoryCreate={handleCategoryCreate}
          handleAmountChange={isForeign ? handleForeignAmountChange : handleAmountChange}
          handleModeChange={handleModeChange}
          onQuickFill={!transaction && !duplicateFrom ? handleQuickFill : undefined}
          transaction={transaction}
          initialPayeeName={draftPayeeName || undefined}
          createdAtSlot={createdAtSlot}
          currencyPickerSlot={currencyPickerSlot}
          convertedAmountSlot={convertedAmountSlot}
          fxCaptionSlot={fxCaptionSlot}
          amountValue={isForeign ? foreignAmount : undefined}
          amountCurrencyCode={isForeign ? entryCurrency : undefined}
          amountLabel={isForeign ? t('form.fx.totalInCurrency', { currency: entryCurrency }) : undefined}
        />
      )}

      {mode === 'split' && (
        <SplitTransactionFields
          register={register}
          setValue={setValue}
          errors={errors}
          watchedAccountId={watchedAccountId}
          watchedAmount={watchedAmount}
          watchedCurrencyCode={watchedCurrencyCode}
          watchedPayeeName={watchedPayeeName}
          watchedDescription={watchedDescription}
          accounts={accounts}
          selectedPayeeId={selectedPayeeId}
          payees={effectivePayees}
          handlePayeeChange={handlePayeeChange}
          handlePayeeCreate={handlePayeeCreate}
          handleAmountChange={isForeign ? handleForeignAmountChange : handleSplitTotalChange}
          onQuickFill={!transaction && !duplicateFrom ? handleQuickFill : undefined}
          transaction={transaction}
          createdAtSlot={createdAtSlot}
          currencyPickerSlot={currencyPickerSlot}
          convertedAmountSlot={convertedAmountSlot}
          fxCaptionSlot={fxCaptionSlot}
          amountValue={isForeign ? foreignAmount : undefined}
          amountCurrencyCode={isForeign ? entryCurrency : undefined}
          amountLabel={isForeign ? t('form.fx.totalInCurrency', { currency: entryCurrency }) : undefined}
        />
      )}

      {mode === 'transfer' && (
        <TransferTransactionFields
          register={register}
          errors={errors}
          watchedAccountId={watchedAccountId}
          watchedAmount={watchedAmount}
          watchedCurrencyCode={watchedCurrencyCode}
          accounts={accounts}
          transferCandidates={transferCandidates.filter(
            (c) => !accounts.some((a) => a.id === c.id),
          )}
          setValue={setValue}
          transferToAccountId={transferToAccountId}
          setTransferToAccountId={setTransferToAccountId}
          transferTargetAmount={transferTargetAmount}
          setTransferTargetAmount={setTransferTargetAmount}
          onTransferAmountChange={transferFx.handleAmountChange}
          onTransferTargetAmountChange={transferFx.handleTargetAmountChange}
          transferPayeeId={transferPayeeId}
          transferPayeeName={transferPayeeName}
          setTransferPayeeId={setTransferPayeeId}
          setTransferPayeeName={setTransferPayeeName}
          crossCurrencyInfo={crossCurrencyInfo}
          payees={effectivePayees}
          payeeAliasMap={payeeAliasMap}
          categoryOptions={transferCategoryOptions}
          selectedCategoryId={selectedCategoryId}
          handleCategoryChange={handleCategoryChange}
          handleCategoryCreate={handleTransferCategoryCreate}
          transaction={transaction}
          createdAtSlot={createdAtSlot}
        />
      )}

      {/* Split Editor - shown when in split mode */}
      {isSplitMode && (
        <div className="border-t dark:border-gray-700 pt-4">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100">
              {t('form.splitSection.title')}
            </h3>
            <button
              type="button"
              onClick={() => handleSplitModeToggle(false)}
              className="text-sm text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300"
            >
              {t('form.splitSection.cancelSplit')}
            </button>
          </div>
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
            onTransactionAmountChange={(amount) => setValue('amount', amount, { shouldDirty: true, shouldValidate: true })}
            currencyCode={watchedCurrencyCode || defaultCurrency}
            onConvertToRegular={handleConvertToRegular}
            displayCurrencyCode={isForeign ? entryCurrency : undefined}
            displayRate={isForeign ? (fxRate ?? undefined) : undefined}
            onCreateCategory={jointSafeCategoryCreator}
            transactionDate={watchedDate}
            crossCurrencyTransfers
            investmentCharges
          />
        </div>
      )}

      {/* Description - only shown when not in split mode (split mode has it
          inline with Reference Number). One line until the text has more: a
          multi-line note, typed or saved, opens it to show every line. */}
      {!isSplitMode && (
        <div>
          <label
            htmlFor={descriptionId}
            className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
          >
            {t('form.fields.description')}
          </label>
          <textarea
            id={descriptionId}
            rows={1}
            maxLength={TRANSACTION_NOTE_MAX_LENGTH}
            className="block w-full resize-y rounded-md border-gray-300 dark:border-gray-600 shadow-sm focus:border-blue-500 focus:ring-blue-500 dark:bg-gray-800 dark:text-gray-100 dark:focus:border-blue-400 dark:focus:ring-blue-400"
            {...descriptionField}
            ref={(el) => {
              descriptionRegisterRef(el);
              autoGrowDescription(el);
            }}
          />
          <NoteLinks text={watchedDescription ?? ''} />
          {errors.description && (
            <p className="mt-1 text-sm text-red-600 dark:text-red-400">
              {errors.description.message}
            </p>
          )}
        </div>
      )}

      {/* Tags on the left, Status on the right. Tags are per-user, so a joint
          account's row shows Status alone. */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {!selectedIsJoint && (
          <MultiSelect
            label={t('form.fields.tags')}
            options={tagOptions}
            value={selectedTagIds}
            onChange={setSelectedTagIds}
            placeholder={t('form.placeholders.selectTags')}
            onCreateNew={() => setShowTagForm(true)}
            createNewLabel={t('form.placeholders.createNewTag')}
          />
        )}
        <div className={selectedIsJoint ? 'md:col-start-2' : undefined}>
          <Select
            label={t('form.fields.status')}
            options={[
              { value: TransactionStatus.UNRECONCILED, label: t('form.statusOptions.unreconciled') },
              { value: TransactionStatus.CLEARED, label: t('form.statusOptions.cleared') },
              { value: TransactionStatus.RECONCILED, label: t('form.statusOptions.reconciled') },
              { value: TransactionStatus.VOID, label: t('form.statusOptions.void') },
            ]}
            {...register('status')}
          />
        </div>
      </div>

      {/* Tag Creation Modal */}
      <Modal isOpen={showTagForm} onClose={() => setShowTagForm(false)} maxWidth="lg" allowOverflow pushHistory className="p-6">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-4">
          {t('form.newTagTitle')}
        </h2>
        <TagForm
          onSubmit={handleTagCreate}
          onCancel={() => setShowTagForm(false)}
        />
      </Modal>

      {/* Attachments and Warranties side by side. Attachments: when editing,
          they are managed directly against the saved transaction; when
          creating, files are staged client-side and uploaded once the
          transaction has been created. Warranties linked to this purchase,
          and Add warranty: shown where there is one to list or the host can
          Add, never as a dead end. Neither is offered on a joint account's
          row (both are the reader's own), and an acting delegate sees no
          Warranties line. */}
      {!selectedIsJoint && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {transaction ? (
            <AttachmentsSection transactionId={transaction.id} />
          ) : (
            <AttachmentsSection
              stagedFiles={stagedAttachments}
              onStagedFilesChange={setStagedAttachments}
            />
          )}
          {/* A dividing line sets Warranties apart from Attachments: a rule
              above it when the two stack, and beside it when they share the
              line. */}
          {showWarrantiesLine && (
            <div
              data-testid="warranties-divider"
              className="border-t border-gray-200 pt-4 dark:border-gray-700 md:border-t-0 md:border-l md:pt-0 md:pl-4"
            >
              <TransactionWarrantiesLine
                transaction={transaction}
                onAddWarranty={addWarranty}
                isAdding={isSavingForWarranty}
                onOpenWarranty={onOpenWarranty}
                canLink={
                  transaction !== undefined && onWarrantyLinked !== undefined && isLinkablePurchase(transaction, userId)
                }
                onLinked={onWarrantyLinked}
              />
            </div>
          )}
        </div>
      )}

      {/* What the lookup found for the payee just created -- an offer, saved
          only for the fields the user ticks. */}
      {/* The slip's rule: a faint engraved band, drawn by the Folio style only. */}
      <div aria-hidden="true" className="ui-entry-guilloche hidden" />
      <FormActions
        leading={<span className="ui-entry-hint hidden">{t('form.entryHint')}</span>}
        anchorProps={tourAnchor(TOUR_ANCHORS.transactionFormActions)}
        onCancel={onCancel}
        submitLabel={t(
          isConversion ? 'form.submitConvert' : transaction ? 'form.submitUpdate' : 'form.submitCreate',
          { mode: modeLabel },
        )}
        isSubmitting={isLoading}
        submitOptions={canCreateAnother || canCreateShared ? submitOptions : undefined}
        selectedSubmitOptionId={canCreateShared && shareAfterCreate ? 'shared' : submitMode}
        onSubmitOptionChange={(id) => {
          setShareAfterCreate(id === 'shared');
          if (id !== 'shared') setSubmitMode(id === 'new' ? 'new' : 'close');
        }}
        submitOptionsLabel={t('form.submitOptions')}
      />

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
    </form>
  );
}

/**
 * The transaction form as every caller sees it.
 *
 * Its only job beyond rendering the fields is "Create & New": when the user
 * asks to keep entering, the form has to go back to exactly the state a freshly
 * opened window would be in. The fields component carries a great deal of
 * derived state -- mode, splits, tags, the FX pair, staged attachments, the
 * payee reactivation flow -- so it is restarted by remounting it under a new
 * key rather than by a field-by-field reset that would quietly miss one of
 * them. The account just used is passed back in as the default (the date and
 * entry currency come from the same remembered values a fresh open reads), so
 * the next entry starts where the last one left off.
 */
export function TransactionForm(props: TransactionFormProps) {
  const { onCreateAndNew, defaultAccountId, defaultCategoryId } = props;
  const [restart, setRestart] = useState<{ n: number; accountId: string } | null>(null);

  const handleCreateAnother = useCallback(
    (accountId: string) => {
      setRestart((prev) => ({ n: (prev?.n ?? 0) + 1, accountId }));
      onCreateAndNew?.();
    },
    [onCreateAndNew],
  );

  return (
    <TransactionFormFields
      {...props}
      key={restart?.n ?? 0}
      // A restarted form is a blank new entry, not another copy of whatever the
      // first one was duplicated from.
      duplicateFrom={restart ? undefined : props.duplicateFrom}
      defaultPayee={restart ? undefined : props.defaultPayee}
      // The handed-over entry was the one just created.
      draft={restart ? undefined : props.draft}
      // Same for shared files: they were uploaded to the entry just created, so
      // re-staging them here would attach a second copy to the next one.
      initialStagedFiles={restart ? undefined : props.initialStagedFiles}
      defaultAccountId={restart?.accountId ?? defaultAccountId}
      // The host's default category belongs to the account the host named (an
      // asset account's own category). Once the user has filed an entry against
      // a different account, it no longer applies.
      defaultCategoryId={
        restart && restart.accountId !== defaultAccountId ? undefined : defaultCategoryId
      }
      onCreateAnother={onCreateAndNew ? handleCreateAnother : undefined}
    />
  );
}
