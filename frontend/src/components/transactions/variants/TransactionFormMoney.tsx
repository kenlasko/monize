'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Transaction } from '@/types/transaction';
import { TransactionStatus } from '@/types/transaction';
import { Combobox } from '@/components/ui/Combobox';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Select } from '@/components/ui/Select';
import { FormActions } from '@/components/ui/FormActions';
import { buttonClassName } from '@/components/ui/Button';
import { NoteLinks } from '@/components/ui/LinkifiedText';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { DeliveryProgress } from '@/components/deliveries/DeliveryProgress';
import { SharedExpenseSection } from '@/components/shared-expenses/SharedExpenseSection';
import { payeePickerOptions } from '@/components/payees/withPayeeIcons';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import { buildAccountDropdownOptions } from '@/lib/account-utils';
import { entryDecimalPlaces, getCurrencySymbol } from '@/lib/format';
import { TRANSACTION_NOTE_MAX_LENGTH } from '@/lib/transaction-note';
import { ReferenceNumberInput } from '../ReferenceNumberInput';
import { RecentTransactionsPopover } from '../RecentTransactionsPopover';
import { TransferTransactionFields } from '../TransferTransactionFields';
import { TransactionFormAttachments } from '../TransactionFormAttachments';
import { TransactionFormDialogs } from '../TransactionFormDialogs';
import type { TransactionFormModel } from '../useTransactionFormModel';
import { MoneySplitDialog, useMoneySplitDialog } from './MoneySplitDialog';

/** Microsoft Money's three tabs over its transaction form. */
export type MoneyEntryTab = 'withdrawal' | 'deposit' | 'transfer';

/**
 * Which tab an entry is on. A transfer is the Transfer tab; otherwise the
 * amount's sign decides, and an amount of zero (nothing typed yet) keeps the
 * tab the reader last chose.
 */
export function moneyEntryTab(
  mode: TransactionFormModel['mode'],
  amount: number | undefined,
  chosen: Exclude<MoneyEntryTab, 'transfer'>,
): MoneyEntryTab {
  if (mode === 'transfer') return 'transfer';
  if (amount !== undefined && amount > 0) return 'deposit';
  if (amount !== undefined && amount < 0) return 'withdrawal';
  return chosen;
}

/**
 * The form's save choices in Microsoft Money's words: its button was Enter,
 * whatever the entry. The choices themselves, and what each does, are the
 * model's.
 */
function moneySubmitOptions(
  options: TransactionFormModel['submitOptions'],
  t: TransactionFormModel['t'],
): TransactionFormModel['submitOptions'] {
  const labels: Record<string, string> = {
    close: t('form.money.enter'),
    new: t('form.money.enterAndNew'),
  };
  return options.map((option) => ({ ...option, label: labels[option.id] ?? option.label }));
}

export interface TransactionFormMoneySlots {
  createdAtSlot?: ReactNode;
  currencyPickerSlot?: ReactNode;
  convertedAmountSlot?: ReactNode;
  fxCaptionSlot?: ReactNode;
}

interface TransactionFormMoneyProps {
  model: TransactionFormModel;
  slots: TransactionFormMoneySlots;
  transaction?: Transaction;
  duplicateFrom?: Transaction;
  onCancel?: () => void;
  onOpenWarranty?: (warrantyId: string) => void;
  onWarrantyLinked?: () => void;
  onDeliveriesChanged?: () => void;
  onOpenSharedExpense?: (href: string) => void;
}

/**
 * Microsoft Money's transaction form, drawn over the transaction form's model
 * (docs/specs/money-transaction-entry.md, section 4): Withdrawal /
 * Deposit / Transfer tabs, then Amount and Date, Pay to, Category with Split,
 * Memo, Account and Number, Tags, Attachments, Warranties, Enter and Cancel.
 *
 * It draws fields and calls the model's handlers; it never builds a payload.
 * The amount is shown without its sign, which the tab carries: a typed amount
 * goes to the model signed by the tab, and choosing the other tab flips the
 * amount already there. The model's category signing still applies, so an
 * income category moves a typed amount to Deposit, as it turns the standard
 * form's amount positive.
 */
export function TransactionFormMoney({
  model,
  slots,
  transaction,
  duplicateFrom,
  onCancel,
  onOpenWarranty,
  onWarrantyLinked,
  onDeliveriesChanged,
  onOpenSharedExpense,
}: TransactionFormMoneyProps) {
  const {
    t,
    mode,
    isSplitMode,
    splits,
    splitDisabled,
    isConversionLocked,
    selectedIsJoint,
    actingAsDelegate,
    isForeign,
    foreignAmount,
    entryCurrency,
    watchedAmount,
    watchedCurrencyCode,
    watchedAccountId,
    watchedPayeeName,
    register,
    setValue,
    errors,
    accounts,
    transferCandidates,
    transferToAccountId,
    setTransferToAccountId,
    transferTargetAmount,
    setTransferTargetAmount,
    transferPayeeId,
    setTransferPayeeId,
    transferPayeeName,
    setTransferPayeeName,
    transferFx,
    crossCurrencyInfo,
    effectivePayees,
    payeeAliasMap,
    selectedPayeeId,
    selectedCategoryId,
    draftPayeeName,
    categoryOptions,
    transferCategoryOptions,
    tagOptions,
    selectedTagIds,
    setSelectedTagIds,
    setShowTagForm,
    handleModeChange,
    transferDisabledReason,
    handleAmountChange,
    handleSplitTotalChange,
    handleForeignAmountChange,
    handlePayeeChange,
    handlePayeeCreate,
    handleCategoryChange,
    handleCategoryCreate,
    handleTransferCategoryCreate,
    handleAccountChange,
    handleQuickFill,
    descriptionId,
    descriptionField,
    descriptionRegisterRef,
    autoGrowDescription,
    watchedDescription,
    guardedSubmit,
    isLoading,
    isConversion,
    modeLabel,
    canCreateAnother,
    canCreateShared,
    submitOptions,
    submitMode,
    setSubmitMode,
    shareAfterCreate,
    setShareAfterCreate,
  } = model;
  const accountOptionLabel = useAccountOptionLabel();
  const splitDialog = useMoneySplitDialog(model);
  const [chosenTab, setChosenTab] = useState<Exclude<MoneyEntryTab, 'transfer'>>('withdrawal');
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const [showRecent, setShowRecent] = useState(false);
  const payeeOptions = useMemo(
    () => payeePickerOptions(effectivePayees, { aliases: payeeAliasMap, withCategory: true }),
    [effectivePayees, payeeAliasMap],
  );

  // The amount the reader is typing: the foreign total while entering in
  // another currency, else the account-currency amount (a split's total).
  const enteredAmount = isForeign ? foreignAmount : watchedAmount;
  const enterAmount = isForeign
    ? handleForeignAmountChange
    : isSplitMode
      ? handleSplitTotalChange
      : handleAmountChange;
  const tab = moneyEntryTab(mode, enteredAmount, chosenTab);

  const chooseTab = (next: MoneyEntryTab) => {
    if (next === 'transfer') {
      if (mode !== 'transfer') handleModeChange('transfer');
      return;
    }
    setChosenTab(next);
    // Leaving Transfer hands back the row's own account and signed amount
    // (the model's handleModeChange), so the tab then follows that sign.
    if (mode === 'transfer') {
      handleModeChange('normal');
      return;
    }
    // The same size with the other sign: the model keeps a sign change as
    // typed, whatever the category says.
    const current = enteredAmount ?? 0;
    if (current !== 0 && current < 0 !== (next === 'withdrawal')) enterAmount(-current);
  };

  const typeAmount = (value: number | undefined) => {
    if (value === undefined || value === 0) {
      enterAmount(value);
      return;
    }
    enterAmount(tab === 'withdrawal' ? -Math.abs(value) : Math.abs(value));
  };

  const tabs: ReadonlyArray<{ id: MoneyEntryTab; label: string }> = [
    { id: 'withdrawal', label: t('form.money.withdrawal') },
    { id: 'deposit', label: t('form.money.deposit') },
    { id: 'transfer', label: t('form.money.transfer') },
  ];

  const memo = (
    <div className="ui-money-entry-memo">
      <label
        htmlFor={descriptionId}
        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
      >
        {t('form.money.memo')}
      </label>
      <textarea
        id={descriptionId}
        rows={1}
        maxLength={TRANSACTION_NOTE_MAX_LENGTH}
        className="block w-full resize-y rounded-md border-gray-300 dark:border-gray-600 shadow-sm focus-visible:border-blue-500 focus-visible:ring-blue-500 dark:bg-gray-800 dark:text-gray-100 dark:focus-visible:border-blue-400 dark:focus-visible:ring-blue-400"
        {...descriptionField}
        ref={(el) => {
          descriptionRegisterRef(el);
          autoGrowDescription(el);
        }}
      />
      <NoteLinks text={watchedDescription ?? ''} />
      {errors.description && (
        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.description.message}</p>
      )}
    </div>
  );

  const tagsAndStatus = (
    <div className="grid grid-cols-2 gap-3">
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
      <div className={selectedIsJoint ? 'col-start-2' : undefined}>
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
  );

  const quickFill = !transaction && !duplicateFrom ? handleQuickFill : undefined;

  return (
    <form
      onSubmit={(event) => guardedSubmit(undefined, event)}
      className="ui-entry ui-money-entry"
    >
      {!isConversionLocked ? (
        <div role="group" aria-label={t('form.money.typeLabel')} className="ui-money-entry-tabs">
          {tabs.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => chooseTab(id)}
              disabled={id === 'transfer' && !!transferDisabledReason}
              title={id === 'transfer' ? transferDisabledReason : undefined}
              className="ui-money-entry-tab disabled:cursor-not-allowed disabled:opacity-50"
            >
              {label}
            </button>
          ))}
        </div>
      ) : (
        <div className="ui-money-entry-tabs">
          <span className="ui-money-entry-tab" aria-current="true">
            {t('form.money.transfer')}
          </span>
        </div>
      )}

      <div className="ui-money-entry-body space-y-3">
        {/* A new entry needs no heading: the empty form says it. An open row
            is named, as the register marks it; the pane's New transaction
            and the header's + start a new one. */}
        {transaction && (
          <div className="ui-money-entry-head">
            <span className="ui-money-entry-caption">{t('form.money.editCaption')}</span>
          </div>
        )}

        {isConversionLocked && (
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.conversionLockedNote')}</p>
        )}

        {transaction && !selectedIsJoint && !actingAsDelegate && (
          <DeliveryProgress
            key={transaction.id}
            transactionId={transaction.id}
            onChanged={onDeliveriesChanged}
          />
        )}

        {mode === 'transfer' ? (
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
            createdAtSlot={slots.createdAtSlot}
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div
                className="ui-entry-amount flex items-stretch gap-2"
              >
                {slots.currencyPickerSlot}
                <div className="flex-1 min-w-0">
                  <CurrencyInput
                    label={
                      isForeign
                        ? t('form.fx.totalInCurrency', { currency: entryCurrency })
                        : t('form.fields.amount')
                    }
                    prefix={getCurrencySymbol(isForeign ? entryCurrency : watchedCurrencyCode)}
                    decimalPlaces={entryDecimalPlaces(isForeign ? entryCurrency : watchedCurrencyCode)}
                    value={enteredAmount === undefined ? undefined : Math.abs(enteredAmount)}
                    onChange={typeAmount}
                    error={errors.amount?.message as string | undefined}
                  />
                </div>
              </div>
              <DateInput
                label={t('form.fields.date')}
                error={errors.transactionDate?.message as string | undefined}
                onDateChange={(date) =>
                  setValue('transactionDate', date, { shouldDirty: true, shouldValidate: true })
                }
                {...register('transactionDate')}
              />
            </div>
            {slots.convertedAmountSlot && (
              <div>
                {slots.convertedAmountSlot}
                {slots.fxCaptionSlot}
              </div>
            )}

            <div className="space-y-3">
              <div className="flex items-stretch gap-2">
                <div className="flex-1 min-w-0">
                  <Combobox
                    label={t(tab === 'deposit' ? 'form.money.receivedFrom' : 'form.money.payTo')}
                    placeholder={t('form.placeholders.selectOrTypePayee')}
                    options={payeeOptions}
                    value={selectedPayeeId}
                    initialDisplayValue={transaction?.payeeName || draftPayeeName || ''}
                    onChange={handlePayeeChange}
                    onCreateNew={handlePayeeCreate}
                    allowCustomValue
                    valueIsId
                    usePortal
                    error={errors.payeeName?.message as string | undefined}
                  />
                </div>
                {quickFill && (
                  <button
                    ref={historyButtonRef}
                    type="button"
                    onClick={() => setShowRecent((v) => !v)}
                    aria-label={
                      selectedPayeeId || watchedPayeeName
                        ? t('form.ariaHistoryForPayee')
                        : t('form.ariaHistory')
                    }
                    aria-haspopup="dialog"
                    aria-expanded={showRecent}
                    title={t('form.historyTitle')}
                    className={buttonClassName('outline', 'sm', 'flex-shrink-0 mt-6 px-2.5')}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="h-4 w-4"
                      aria-hidden="true"
                    >
                      <path
                        fillRule="evenodd"
                        d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-13a.75.75 0 00-1.5 0v5c0 .2.08.39.22.53l3 3a.75.75 0 101.06-1.06L10.75 9.69V5z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </button>
                )}
                {showRecent && quickFill && (
                  <RecentTransactionsPopover
                    anchorRef={historyButtonRef}
                    payeeId={selectedPayeeId || undefined}
                    payeeName={selectedPayeeId ? undefined : watchedPayeeName || undefined}
                    onSelect={(source) => {
                      quickFill(source);
                      setShowRecent(false);
                    }}
                    onClose={() => setShowRecent(false)}
                  />
                )}
              </div>

              <div className="flex items-stretch gap-2">
                <div className="flex-1 min-w-0">
                  {isSplitMode ? (
                    <div>
                      <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        {t('form.fields.category')}
                      </span>
                      <button
                        type="button"
                        onClick={splitDialog.open}
                        className="ui-money-entry-split-summary"
                      >
                        {t('form.money.splitCategory', { count: splits.length })}
                      </button>
                    </div>
                  ) : (
                    <Combobox
                      label={t('form.fields.category')}
                      placeholder={t('form.placeholders.selectOrCreateCategory')}
                      options={categoryOptions}
                      value={selectedCategoryId}
                      initialDisplayValue={transaction?.category?.name || ''}
                      onChange={handleCategoryChange}
                      onCreateNew={handleCategoryCreate}
                      allowCustomValue={!!handleCategoryCreate}
                      valueIsId
                      usePortal
                      error={errors.categoryId?.message as string | undefined}
                    />
                  )}
                </div>
                <button
                  type="button"
                  onClick={splitDialog.open}
                  disabled={splitDisabled || selectedIsJoint}
                  title={
                    selectedIsJoint
                      ? t('form.jointSplitDisabled')
                      : splitDisabled
                        ? t('form.splitDisabledDuringTour')
                        : undefined
                  }
                  className={buttonClassName('outline', 'sm', 'flex-shrink-0 mt-6')}
                >
                  {t('form.money.split')}
                </button>
              </div>
            </div>
          </>
        )}

        {memo}

        {mode !== 'transfer' && (
          <div className="grid grid-cols-2 gap-3">
            <AccountSelect
              label={t('form.fields.account')}
              error={errors.accountId?.message as string | undefined}
              value={watchedAccountId || ''}
              options={[
                { value: '', label: t('form.placeholders.selectAccount') },
                ...buildAccountDropdownOptions(
                  accounts,
                  (account) =>
                    account.accountSubType !== 'INVESTMENT_BROKERAGE' &&
                    (!account.isClosed || account.id === watchedAccountId),
                  accountOptionLabel,
                ),
              ]}
              {...register('accountId', {
                onChange: (event) => handleAccountChange(event.target.value),
              })}
            />
            <ReferenceNumberInput
              error={errors.referenceNumber?.message as string | undefined}
              {...register('referenceNumber')}
            />
          </div>
        )}
        {mode !== 'transfer' && slots.createdAtSlot}

        {tagsAndStatus}

        <TransactionFormAttachments
          model={model}
          transaction={transaction}
          onOpenWarranty={onOpenWarranty}
          onWarrantyLinked={onWarrantyLinked}
          onAttachmentsChanged={onDeliveriesChanged}
        />

        {transaction && !selectedIsJoint && !actingAsDelegate && (
          <SharedExpenseSection
            key={`shared-${transaction.id}`}
            transaction={transaction}
            onChanged={onDeliveriesChanged}
            onNavigate={onOpenSharedExpense}
            onClose={onCancel}
            hasUnsavedChanges={model.hasUnsavedChanges}
          />
        )}

        <FormActions
          onCancel={onCancel}
          submitLabel={
            isConversion
              ? t('form.submitConvert', { mode: modeLabel })
              : t('form.money.enter')
          }
          isSubmitting={isLoading}
          submitOptions={
            canCreateAnother || canCreateShared ? moneySubmitOptions(submitOptions, t) : undefined
          }
          selectedSubmitOptionId={canCreateShared && shareAfterCreate ? 'shared' : submitMode}
          onSubmitOptionChange={(id) => {
            setShareAfterCreate(id === 'shared');
            if (id !== 'shared') setSubmitMode(id === 'new' ? 'new' : 'close');
          }}
          submitOptionsLabel={t('form.submitOptions')}
        />
      </div>

      <MoneySplitDialog model={model} dialog={splitDialog} />
      <TransactionFormDialogs model={model} />
    </form>
  );
}
