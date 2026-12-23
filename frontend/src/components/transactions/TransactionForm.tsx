'use client';

import { SharedLinkedTransactionNotice } from "@/components/shared-expenses/SharedLinkedTransactionNotice";
import { useState, useCallback } from 'react';
import '@/lib/zodConfig';
import { Select } from '@/components/ui/Select';
import { SplitEditor } from './SplitEditor';
import { NormalTransactionFields } from './NormalTransactionFields';
import { SplitTransactionFields } from './SplitTransactionFields';
import { CurrencyPickerButton } from './CurrencyPickerButton';
import { HelpLink } from '@/components/help/HelpLink';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { FX_RATE_DISPLAY_DECIMALS, getCurrencySymbol, entryDecimalPlaces } from '@/lib/format';
import { TransferTransactionFields } from './TransferTransactionFields';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { formatDatetimeLocal, parseDatetimeFromFormat } from '@/lib/utils';
import { TransactionStatus } from '@/types/transaction';
import { DeliveryProgress } from '@/components/deliveries/DeliveryProgress';
import { SharedExpenseSection } from '@/components/shared-expenses/SharedExpenseSection';
import { FormActions } from '@/components/ui/FormActions';
import { TRANSACTION_NOTE_MAX_LENGTH } from '@/lib/transaction-note';
import { NoteLinks } from '@/components/ui/LinkifiedText';
import { TransactionFormDialogs } from './TransactionFormDialogs';
import { TransactionFormMoney } from './variants/TransactionFormMoney';
import { MoneyInlineEntryRow } from './variants/MoneyInlineEntryRow';
import { TransactionFormAttachments } from './TransactionFormAttachments';
import {
  useTransactionFormModel,
  TransactionFormFieldsProps,
  TransactionFormProps,
} from './useTransactionFormModel';

function TransactionFormFields(props: TransactionFormFieldsProps) {
  const { layout, inlineColumns, onMore, onDismiss, transaction, duplicateFrom, onCancel, onOpenWarranty, onWarrantyLinked, onDeliveriesChanged, onOpenSharedExpense } = props;
  const model = useTransactionFormModel(props);
  const {
    t,
    th,
    shareAfterCreate,
    setShareAfterCreate,
    actingAsDelegate,
    defaultCurrency,
    formatCurrency,
    formatNumber,
    showCreatedAt,
    timeFormat,
    isLoading,
    submitMode,
    setSubmitMode,
    canCreateAnother,
    accounts,
    transferCandidates,
    payeeAliasMap,
    tags,
    draftPayeeName,
    selectedTagIds,
    setSelectedTagIds,
    selectedPayeeId,
    selectedCategoryId,
    mode,
    isConversionLocked,
    splitDisabled,
    transferDisabledReason,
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
    setShowTagForm,
    modeLabel,
    canCreateShared,
    isConversion,
    submitOptions,
    guardedSubmit,
  } = model;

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

  // Microsoft Money's entry line, as register rows over the same model: the
  // Money style's Transactions page asks for it in its Inline entry mode.
  if (layout === 'money-inline' && inlineColumns) {
    return (
      <MoneyInlineEntryRow
        model={model}
        fxCaptionSlot={fxCaptionSlot}
        columns={inlineColumns}
        transaction={transaction}
        duplicateFrom={duplicateFrom}
        onCancel={onCancel}
        onDismiss={onDismiss}
        onMore={onMore}
      />
    );
  }

  // Microsoft Money's transaction form, over the same model: the Money style's
  // Transactions page asks for it in its Form entry mode.
  if (layout === 'money') {
    return (
      <TransactionFormMoney
        model={model}
        slots={{ createdAtSlot, currencyPickerSlot, convertedAmountSlot, fxCaptionSlot }}
        transaction={transaction}
        duplicateFrom={duplicateFrom}
        onCancel={onCancel}
        onOpenWarranty={onOpenWarranty}
        onWarrantyLinked={onWarrantyLinked}
        onDeliveriesChanged={onDeliveriesChanged}
        onOpenSharedExpense={onOpenSharedExpense}
      />
    );
  }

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
            disabled={!!transferDisabledReason}
            title={transferDisabledReason}
            className={`px-3 py-1.5 text-sm rounded-md font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              mode === 'transfer'
                ? 'bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:hover:bg-transparent'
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
          onAccountChange={handleAccountChange}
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

      <TransactionFormAttachments
        model={model}
        transaction={transaction}
        onOpenWarranty={onOpenWarranty}
        onWarrantyLinked={onWarrantyLinked}
      />

      {/* The shared expense this saved transaction is linked to, private to the
          reader. Last of the sections, under Warranties. */}
      {transaction && !selectedIsJoint && !actingAsDelegate && <SharedExpenseSection key={`shared-${transaction.id}`} transaction={transaction} onChanged={onDeliveriesChanged} onNavigate={onOpenSharedExpense} onClose={onCancel} hasUnsavedChanges={model.hasUnsavedChanges} />}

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

      <TransactionFormDialogs model={model} />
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
