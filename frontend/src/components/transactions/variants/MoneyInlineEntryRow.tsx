'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { Transaction } from '@/types/transaction';
import { Combobox } from '@/components/ui/Combobox';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { buttonClassName } from '@/components/ui/Button';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { payeePickerOptions } from '@/components/payees/withPayeeIcons';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import { buildAccountDropdownOptions } from '@/lib/account-utils';
import { entryDecimalPlaces, getCurrencySymbol } from '@/lib/format';
import { TRANSACTION_NOTE_MAX_LENGTH } from '@/lib/transaction-note';
import { TransactionFormDialogs } from '../TransactionFormDialogs';
import type { TransactionFormModel } from '../useTransactionFormModel';
import type { TransactionFormDraft } from '../transaction-form-draft';
import { MoneySplitDialog, useMoneySplitDialog } from './MoneySplitDialog';
import { moneyInlineGrid, transferChoice, transferChoiceAccount, type MoneyInlineColumns } from './inline-entry';

interface MoneyInlineEntryRowProps {
  model: TransactionFormModel;
  /** The foreign-entry caption (rate and fee), under the amounts. */
  fxCaptionSlot?: ReactNode;
  columns: MoneyInlineColumns;
  transaction?: Transaction;
  /** The row a new entry was duplicated from. */
  duplicateFrom?: Transaction;
  onCancel?: () => void;
  /**
   * Escape: leave the line, asking first when it holds unsaved changes.
   * Absent, Escape cancels as the Cancel button does.
   */
  onDismiss?: () => void;
  /**
   * Open the full transaction form for what the line cannot hold. A new
   * entry hands over what was typed in it.
   */
  onMore?: (draft?: TransactionFormDraft) => void;
}

const FIELD = 'block w-full rounded-none border-gray-300 dark:border-gray-600 text-sm py-1 px-2 dark:bg-gray-800 dark:text-gray-100 focus-visible:border-blue-500 focus-visible:ring-blue-500';

/**
 * Microsoft Money's inline entry: the register row being entered or edited
 * becomes a block of fields under the register's own columns, one full-width
 * cell laid out as a grid of the columns' measured widths
 * (docs/specs/money-transaction-entry.md, section 5). Number, Date,
 * Payee, Payment and Deposit sit on the first line, under their columns;
 * Category, Tags and Memo follow under the payee; then Enter, Split, Cancel
 * and More.
 *
 * It is a layout over the transaction form's model, like the standard form
 * and Money's docked form: it calls the model's handlers and never builds a
 * payload. Payment and Deposit are the amount's two signs. Choosing an
 * account in Category makes the line a transfer to it (from a Payment) or
 * from it (from a Deposit), through the model's own Transfer mode, so an
 * existing row converts in place as the form's Transfer tab would.
 */
export function MoneyInlineEntryRow({
  model,
  fxCaptionSlot,
  columns,
  transaction,
  duplicateFrom,
  onCancel,
  onDismiss,
  onMore,
}: MoneyInlineEntryRowProps) {
  const tc = useTranslations('common');
  const {
    t,
    mode,
    isSplitMode,
    splits,
    splitDisabled,
    isForeign,
    foreignAmount,
    entryCurrency,
    watchedAmount,
    watchedCurrencyCode,
    watchedAccountId,
    watchedDate,
    watchedDescription,
    watchedPayeeName,
    register,
    setValue,
    getValues,
    errors,
    accounts,
    selectedIsJoint,
    transferToAccountId,
    setTransferToAccountId,
    transferPayeeId,
    setTransferPayeeId,
    transferPayeeName,
    setTransferPayeeName,
    transferFx,
    effectivePayees,
    payeeAliasMap,
    selectedPayeeId,
    selectedCategoryId,
    selectedTagIds,
    draftPayeeName,
    categoryOptions,
    tagOptions,
    setSelectedTagIds,
    setShowTagForm,
    handleModeChange,
    handleAmountChange,
    handleSplitTotalChange,
    handleForeignAmountChange,
    handlePayeeChange,
    handlePayeeCreate,
    handleCategoryChange,
    handleCategoryCreate,
    handleAccountChange,
    descriptionId,
    descriptionField,
    descriptionRegisterRef,
    autoGrowDescription,
    guardedSubmit,
    isLoading,
  } = model;
  const accountOptionLabel = useAccountOptionLabel();
  const splitDialog = useMoneySplitDialog(model);
  const blockRef = useRef<HTMLDivElement>(null);
  // The row the line was loaded from: the one being edited, or the one a new
  // entry duplicates.
  const source = transaction ?? duplicateFrom;
  // The account this line is in. While the line is a transfer the form's
  // account is the transfer's FROM account, which is the other account when
  // money comes in, so the line remembers its own (a duplicate's too, or its
  // incoming transfer would read as outgoing).
  const [transferHome, setTransferHome] = useState<string | null>(
    source?.isTransfer ? source.accountId : null,
  );
  const rowAccountId = mode === 'transfer' ? (transferHome ?? watchedAccountId) : watchedAccountId;
  const rowAccount = accounts.find((a) => a.id === rowAccountId);
  const outgoing = mode === 'transfer' ? watchedAccountId === rowAccountId : (watchedAmount ?? 0) <= 0;
  const otherAccountId = mode === 'transfer' ? (outgoing ? transferToAccountId : watchedAccountId) : '';

  // The line opens with the reader's cursor in it, as Money's did.
  useEffect(() => {
    const block = blockRef.current;
    block?.scrollIntoView?.({ block: 'nearest' });
    block?.querySelector<HTMLElement>('input:not([type="hidden"]), select')?.focus();
  }, []);

  const payeeOptions = useMemo(
    () => payeePickerOptions(effectivePayees, { aliases: payeeAliasMap, withCategory: true }),
    [effectivePayees, payeeAliasMap],
  );

  // Categories, then the accounts a same-currency transfer can go to: a
  // transfer between currencies needs the full form's received amount.
  const categoryAndTransferOptions = useMemo(() => {
    const transferOptions = accounts
      .filter(
        (account) =>
          account.id !== rowAccountId &&
          account.accountSubType !== 'INVESTMENT_BROKERAGE' &&
          !account.isJoint &&
          (!account.isClosed || account.id === otherAccountId) &&
          (!rowAccount || account.currencyCode === rowAccount.currencyCode),
      )
      .map((account) => ({
        value: transferChoice(account.id),
        label: t('form.inline.transferAccount', { account: account.name }),
      }));
    return [...categoryOptions, ...transferOptions];
  }, [accounts, categoryOptions, otherAccountId, rowAccount, rowAccountId, t]);

  // Read from the form, not the render: a mode change in the same handler
  // (a stored transfer's pair coming back) has just set the account.
  const setFormAccount = (accountId: string) => {
    if (getValues('accountId') === accountId) return;
    setValue('accountId', accountId, { shouldDirty: true, shouldValidate: true });
    handleAccountChange(accountId);
  };

  /** Make the line a transfer between its account and `other`. */
  const transferWith = (other: string, out: boolean) => {
    const home = rowAccountId;
    if (mode !== 'transfer') {
      // The payee typed stays the line's payee, and a category picked before
      // the account goes: the line shows the account where the category was,
      // so a transfer must not carry a category the reader can no longer see.
      setTransferPayeeId(selectedPayeeId);
      setTransferPayeeName(watchedPayeeName ?? '');
      handleCategoryChange('', '');
      handleModeChange('transfer');
    }
    setTransferHome(home);
    setFormAccount(out ? home : other);
    setTransferToAccountId(out ? other : home);
  };

  /** Back from a transfer to a transaction in the line's own account. */
  const leaveTransfer = () => {
    const home = rowAccountId;
    handleModeChange('normal');
    setTransferHome(null);
    setFormAccount(home);
    if (transferPayeeId || transferPayeeName) handlePayeeChange(transferPayeeId, transferPayeeName);
  };

  const chooseCategory = (value: string, label: string) => {
    const other = transferChoiceAccount(value);
    if (other) {
      transferWith(other, outgoing);
      return;
    }
    // A real pick leaves a transfer; text being typed does not.
    if (mode === 'transfer' && value) leaveTransfer();
    handleCategoryChange(value, label);
  };

  const enteredAmount = isForeign ? foreignAmount : watchedAmount;
  const enterAmount = isForeign
    ? handleForeignAmountChange
    : isSplitMode
      ? handleSplitTotalChange
      : handleAmountChange;

  const typeAmount = (column: 'payment' | 'deposit') => (value: number | undefined) => {
    const holdsAmount =
      mode === 'transfer'
        ? outgoing === (column === 'payment')
        : column === 'payment'
          ? (enteredAmount ?? 0) < 0
          : (enteredAmount ?? 0) > 0;
    if (value === undefined || value === 0) {
      // Emptying the other column says nothing about this one's amount.
      if (!holdsAmount) return;
      if (mode === 'transfer') transferFx.handleAmountChange(value);
      else enterAmount(value);
      return;
    }
    if (mode === 'transfer') {
      if (!holdsAmount && otherAccountId) transferWith(otherAccountId, column === 'payment');
      transferFx.handleAmountChange(Math.abs(value));
      return;
    }
    enterAmount(column === 'payment' ? -Math.abs(value) : Math.abs(value));
  };

  const shownAmount = mode === 'transfer' ? watchedAmount : enteredAmount;
  const paymentValue =
    mode === 'transfer'
      ? outgoing && shownAmount ? Math.abs(shownAmount) : undefined
      : shownAmount !== undefined && shownAmount < 0 ? Math.abs(shownAmount) : undefined;
  const depositValue =
    mode === 'transfer'
      ? !outgoing && shownAmount ? Math.abs(shownAmount) : undefined
      : shownAmount !== undefined && shownAmount > 0 ? shownAmount : undefined;
  const amountCurrency = isForeign ? entryCurrency : watchedCurrencyCode;

  // What a new entry carries into the full form: everything the line holds,
  // its split lines, tags, number and a figure typed in another currency
  // included.
  const moreDraft = (): TransactionFormDraft => {
    const description = watchedDescription || undefined;
    const date = watchedDate || undefined;
    const referenceNumber = getValues('referenceNumber') || undefined;
    const tagIds = selectedTagIds.length > 0 ? [...selectedTagIds] : undefined;
    if (mode === 'transfer') {
      return {
        mode: 'transfer',
        accountId: watchedAccountId || undefined,
        toAccountId: transferToAccountId || undefined,
        amount: watchedAmount ? Math.abs(watchedAmount) : undefined,
        date,
        payeeId: transferPayeeId || undefined,
        payeeName: transferPayeeName || undefined,
        description,
        referenceNumber,
        tagIds,
      };
    }
    const foreign = isForeign && entryCurrency && foreignAmount !== undefined;
    return {
      mode: 'normal',
      accountId: watchedAccountId || undefined,
      amount: foreign ? undefined : watchedAmount || undefined,
      ...(foreign ? { originalCurrencyCode: entryCurrency, originalAmount: foreignAmount } : {}),
      date,
      payeeId: selectedPayeeId || undefined,
      payeeName: watchedPayeeName || undefined,
      categoryId: isSplitMode ? undefined : selectedCategoryId || undefined,
      splits: isSplitMode && splits.length > 0 ? splits.map((split) => ({ ...split })) : undefined,
      description,
      referenceNumber,
      tagIds,
    };
  };

  // Escape is the line's only while the key is pressed in the line itself and
  // nothing it opened is showing: a calendar, a list or a dialog (the split
  // lines, the calculator) closes on its own Escape, and a dialog is portaled
  // out of the line although React still bubbles its keys here.
  const escapeLeavesLine = (target: HTMLElement) => {
    const block = blockRef.current;
    if (!block || !block.contains(target)) return false;
    return block.querySelector('[aria-expanded="true"]') === null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') {
      if (!escapeLeavesLine(target)) return;
      event.preventDefault();
      (onDismiss ?? onCancel)?.();
    } else if (event.key === 'Enter' && !event.shiftKey && target.tagName !== 'BUTTON') {
      event.preventDefault();
      guardedSubmit(undefined);
    }
  };

  const grid = moneyInlineGrid(columns);
  const at = (start: number, end = start + 1): CSSProperties => ({ gridColumn: `${start} / ${end}` });
  // Each track at most its column's width and at least nothing, so the line
  // never widens the table: a wider table would widen the header it is
  // measured from, and the line would chase it.
  const gridStyle: CSSProperties = {
    gridTemplateColumns:
      columns.widths.length === grid.end - 1
        ? columns.widths.map((width) => `minmax(0, ${width}px)`).join(' ')
        : `repeat(${grid.end - 1}, minmax(0, 1fr))`,
  };
  const detailLabel = (text: string, htmlFor?: string) => (
    <label htmlFor={htmlFor} style={at(1, grid.leadEnd)} className="ui-money-inline-label">
      {text}
    </label>
  );

  const categoryField = isSplitMode ? (
    <button type="button" onClick={splitDialog.open} className="ui-money-entry-split-summary">
      {t('form.money.splitCategory', { count: splits.length })}
    </button>
  ) : (
    <Combobox
      aria-label={t('form.fields.category')}
      placeholder={t('form.placeholders.selectOrCreateCategory')}
      options={categoryAndTransferOptions}
      value={mode === 'transfer' ? (otherAccountId ? transferChoice(otherAccountId) : '') : selectedCategoryId}
      initialDisplayValue={
        mode === 'transfer'
          ? (accounts.find((a) => a.id === otherAccountId)?.name ?? '')
          : (source?.category?.name ?? '')
      }
      onChange={chooseCategory}
      onCreateNew={handleCategoryCreate}
      allowCustomValue={!!handleCategoryCreate}
      valueIsId
      usePortal
      error={errors.categoryId?.message as string | undefined}
    />
  );

  return (
    <div
      ref={blockRef}
      role="group"
      aria-label={t(transaction ? 'form.money.editCaption' : 'form.money.newCaption')}
      data-inline-entry={transaction?.id ?? 'new'}
      onKeyDown={onKeyDown}
      style={gridStyle}
      className="ui-money-inline"
    >
      {grid.account !== null && (
        <div style={at(grid.account)} className="ui-money-inline-cell">
          <AccountSelect
            aria-label={t('form.fields.account')}
            value={rowAccountId || ''}
            error={errors.accountId?.message as string | undefined}
            options={[
              { value: '', label: t('form.placeholders.selectAccount') },
              ...buildAccountDropdownOptions(
                accounts,
                (account) =>
                  account.accountSubType !== 'INVESTMENT_BROKERAGE' &&
                  !account.isJoint &&
                  (!account.isClosed || account.id === rowAccountId),
                accountOptionLabel,
              ),
            ]}
            onChange={(event) => {
              const next = event.target.value;
              if (mode !== 'transfer') {
                setFormAccount(next);
                return;
              }
              // A transfer stays one while both accounts share a currency; a
              // transfer between currencies needs the full form's received
              // amount, so the line becomes a transaction in the new account.
              const other = accounts.find((a) => a.id === otherAccountId);
              const chosen = accounts.find((a) => a.id === next);
              if (other && chosen && other.currencyCode === chosen.currencyCode) {
                setTransferHome(next);
                setFormAccount(outgoing ? next : other.id);
                setTransferToAccountId(outgoing ? other.id : next);
              } else {
                handleModeChange('normal');
                setTransferHome(null);
                setFormAccount(next);
                if (transferPayeeId || transferPayeeName) handlePayeeChange(transferPayeeId, transferPayeeName);
              }
            }}
          />
        </div>
      )}
      {grid.num !== null && (
        <div style={at(grid.num)} className="ui-money-inline-cell">
          <input
            type="text"
            aria-label={t('form.inline.number')}
            placeholder={t('form.inline.number')}
            className={FIELD}
            {...register('referenceNumber')}
          />
        </div>
      )}
      <div style={at(grid.date)} className="ui-money-inline-cell">
        <DateInput
          aria-label={t('form.fields.date')}
          error={errors.transactionDate?.message as string | undefined}
          onDateChange={(date) => setValue('transactionDate', date, { shouldDirty: true, shouldValidate: true })}
          {...register('transactionDate')}
        />
      </div>
      <div style={at(grid.payee)} className="ui-money-inline-cell">
        <Combobox
          aria-label={t('form.fields.payee')}
          placeholder={t('form.placeholders.selectOrTypePayee')}
          options={payeeOptions}
          value={mode === 'transfer' ? transferPayeeId : selectedPayeeId}
          initialDisplayValue={transaction?.payeeName || draftPayeeName || ''}
          onChange={
            mode === 'transfer'
              ? (payeeId: string, payeeName: string) => {
                  setTransferPayeeId(payeeId);
                  setTransferPayeeName(payeeName);
                }
              : handlePayeeChange
          }
          onCreateNew={mode === 'transfer' ? undefined : handlePayeeCreate}
          allowCustomValue
          valueIsId
          usePortal
          error={errors.payeeName?.message as string | undefined}
        />
      </div>
      {(['payment', 'deposit'] as const).map((column) => (
        <div key={column} style={at(grid[column])} className="ui-money-inline-cell">
          <CurrencyInput
            aria-label={t(`list.header.${column}`)}
            placeholder={t(`list.header.${column}`)}
            prefix={getCurrencySymbol(amountCurrency)}
            decimalPlaces={entryDecimalPlaces(amountCurrency)}
            value={column === 'payment' ? paymentValue : depositValue}
            onChange={typeAmount(column)}
            allowNegative={false}
            error={column === 'payment' ? (errors.amount?.message as string | undefined) : undefined}
          />
        </div>
      ))}

      {detailLabel(t('form.fields.category'))}
      <div style={at(grid.payee)} className="ui-money-inline-cell">{categoryField}</div>
      {fxCaptionSlot && (
        <div style={at(grid.payee + 1, grid.end)} className="ui-money-inline-cell text-xs">
          {fxCaptionSlot}
        </div>
      )}

      {!rowAccount?.isJoint && (
        <>
          {detailLabel(t('form.fields.tags'))}
          <div style={at(grid.payee)} className="ui-money-inline-cell">
            <MultiSelect
              ariaLabel={t('form.fields.tags')}
              options={tagOptions}
              value={selectedTagIds}
              onChange={setSelectedTagIds}
              placeholder={t('form.placeholders.selectTags')}
              onCreateNew={() => setShowTagForm(true)}
              createNewLabel={t('form.placeholders.createNewTag')}
            />
          </div>
        </>
      )}

      {detailLabel(t('form.money.memo'), descriptionId)}
      <div style={at(grid.payee)} className="ui-money-inline-cell">
        <textarea
          id={descriptionId}
          rows={1}
          maxLength={TRANSACTION_NOTE_MAX_LENGTH}
          placeholder={t('form.money.memo')}
          className={`${FIELD} resize-none`}
          {...descriptionField}
          ref={(el) => {
            descriptionRegisterRef(el);
            autoGrowDescription(el);
          }}
        />
        {errors.description && (
          <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.description.message}</p>
        )}
      </div>

      <div style={at(1, grid.end)} className="ui-money-inline-cell ui-money-inline-actions">
        <button
          type="button"
          onClick={() => guardedSubmit(undefined)}
          disabled={isLoading}
          className={buttonClassName('primary', 'sm', 'min-w-[6rem]')}
        >
          {t('form.money.enter')}
        </button>
        <button
          type="button"
          onClick={splitDialog.open}
          disabled={splitDisabled || selectedIsJoint || mode === 'transfer'}
          title={
            selectedIsJoint
              ? t('form.jointSplitDisabled')
              : splitDisabled
                ? t('form.splitDisabledDuringTour')
                : undefined
          }
          className={buttonClassName('outline', 'sm', 'min-w-[6rem]')}
        >
          {t('form.money.split')}
        </button>
        <button type="button" onClick={onCancel} className={buttonClassName('outline', 'sm', 'min-w-[6rem]')}>
          {tc('cancel')}
        </button>
        {onMore && (
          <button
            type="button"
            onClick={() => onMore(transaction ? undefined : moreDraft())}
            title={t('form.inline.moreTitle')}
            className={buttonClassName('outline', 'sm', 'min-w-[6rem]')}
          >
            {t('form.inline.more')}
          </button>
        )}
      </div>
      <MoneySplitDialog model={model} dialog={splitDialog} />
      <TransactionFormDialogs model={model} />
    </div>
  );
}
