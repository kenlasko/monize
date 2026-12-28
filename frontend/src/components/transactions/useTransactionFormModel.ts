import { categoryFitsHolder, signByCategoryType, type CategoryHolder } from '@/lib/category-type';
import { isSharedPaymentAccount } from "@/lib/shared-bank-eligibility";
import { FALLBACK_DEFAULT_CURRENCY } from '@/lib/default-currency';
import { useState, useEffect, useId, useMemo, useRef, MutableRefObject, type BaseSyntheticEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useForm, useWatch, Resolver } from 'react-hook-form';
import '@/lib/zodConfig';
import type { MoneyInlineColumns } from './variants/inline-entry';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { SplitRow, createEmptySplits, toSplitRows, toCreateSplitData } from './SplitEditor';
import { splitTotalSigningCategoryId } from './split-rows';
import { newEntryHoldsWork } from './new-entry-work';
import { crossCurrencyTransferTarget, receivedAmountToSend } from './split-transfer-currency';
import { distributeRemainderProportionally, splitLinePlaces, splitRemainder } from './split-remainder';
import { type UnbalancedSplitResolution } from './UnbalancedSplitDialog';
import { useDisableTransactionSplit } from '@/store/tourStore';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { roundMoney, sumMoney, roundToDecimals, roundToEntryPlaces, moneyDecimalsForCurrency } from '@/lib/format';
import { getRememberedTransactionCurrency, rememberTransactionCurrency } from '@/lib/lastTransactionCurrency';
import { useTransferFxAutofill } from './useTransferFxAutofill';
import { transactionsApi } from '@/lib/transactions';
import { resolveTimezone, isoToDatetimeLocal, datetimeLocalToIso, formatDatetimeLocal } from '@/lib/utils';
import { LAST_TRANSACTION_DATE_KEY, getRememberedTransactionDate, rememberTransactionDate } from '@/lib/lastTransactionDate';
import { firstBrokerageLineProblem } from '@/lib/brokerage-split';
import { payeesApi } from '@/lib/payees';
import { useLastUsedPayeeCategory } from './useLastUsedPayeeCategory';
import { createPayeeFromName } from '@/lib/payee-create';
import { categoriesApi } from '@/lib/categories';
import { createCategoryFromInput } from '@/lib/category-create';
import { accountsApi } from '@/lib/accounts';
import { delegationApi, JointReferenceData } from '@/lib/delegation';
import { tagsApi } from '@/lib/tags';
import { Transaction, TransactionStatus } from '@/types/transaction';
import { Payee } from '@/types/payee';
import { Category } from '@/types/category';
import { Account, TransferCandidate } from '@/types/account';
import { Tag } from '@/types/tag';
import { useTagPickerOptions } from '@/hooks/useTagPickerOptions';
import { buildTagEntryFields, hasKeyValueTags } from '@/lib/tag-options';
import { useContactLookupAvailable } from '@/hooks/useContactLookupAvailable';
import { usePayeeContactLookup } from '@/hooks/usePayeeContactLookup';
import { buildCategoryPickerOptions, signAmountByCategory } from '@/lib/categoryUtils';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useAuthStore } from '@/store/authStore';
import { createLogger } from '@/lib/logger';
import { getErrorMessage } from '@/lib/errors';
import { useAutoGrowTextarea } from '@/hooks/useAutoGrowTextarea';
import { rowHasWarranties } from './WarrantyBadge';
import { attachmentsApi } from '@/lib/attachments';
import type { StagedAttachment } from '@/types/attachment';
import { optionalUuid, optionalString } from '@/lib/zod-helpers';
import { useFormSubmitRef } from '@/hooks/useFormSubmitRef';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { TRANSACTION_SUBMIT_MODE_KEY, useTransactionSubmitMode } from '@/hooks/useTransactionSubmitMode';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import type { TransactionFormDraft } from './transaction-form-draft';
import { splitTransferParent, splitTransferLine } from '@/lib/split-transfer-leg';


const logger = createLogger('TransactionForm');

const buildTransactionSchema = (t: (key: string) => string) => z.object({
  accountId: z.string().uuid('Please select an account'),
  transactionDate: z.string().min(1, t('validation.dateRequired')),
  payeeId: optionalUuid,
  payeeName: optionalString,
  categoryId: optionalUuid,
  amount: z.number({ error: 'Amount is required' }),
  currencyCode: z.string().default(FALLBACK_DEFAULT_CURRENCY),
  description: optionalString,
  referenceNumber: optionalString,
  status: z.nativeEnum(TransactionStatus).default(TransactionStatus.UNRECONCILED),
});

type TransactionFormData = z.infer<ReturnType<typeof buildTransactionSchema>>;

/**
 * The figure a transfer form shows as "Transfer Amount": the FROM (negative)
 * leg's, whichever leg the form was opened on. The receiving leg holds the
 * amount in the destination currency, which is the "Amount Received" field,
 * so loading it here would re-price the transfer on an unedited save.
 */
function transferSourceAmount(source: Transaction): number {
  return Math.abs(Number(transferSourceLeg(source).amount));
}

/**
 * The FROM (negative) leg of a transfer, whichever leg the form was opened on.
 * For the receiving leg of a split transfer the linked row is the split PARENT,
 * whose amount is the total of every line, so the source figure is the line's
 * own (the parent's currency); a line that was not loaded falls back to this
 * leg, never to the parent's total, which would re-price the transfer on save.
 */
function transferSourceLeg(source: Transaction): Transaction {
  const parent = splitTransferParent(source);
  if (parent) {
    const line = splitTransferLine(source);
    return { ...parent, amount: line ? line.amount : -Math.abs(Number(source.amount)) };
  }
  const linked = source.linkedTransaction;
  return Number(source.amount) >= 0 && linked ? linked : source;
}

/**
 * The money precision of the amount a form loads from `source`: its own
 * currency's, or for a transfer the FROM leg's, whose amount the form shows.
 */
function loadedAmountDecimals(source: Transaction): number {
  return moneyDecimalsForCurrency(
    source.isTransfer
      ? (transferSourceLeg(source).currencyCode ?? source.currencyCode)
      : source.currencyCode,
  );
}

/**
 * A reconciled transaction was matched against a statement during
 * reconciliation. Only the date and amount feed that match, so editing other
 * fields (payee, category, notes, reference) leaves the reconciliation intact
 * and should save without a warning. Returns true only when the submitted date
 * or amount differs from the original, in which case the edit is gated behind a
 * confirmation. Amounts are compared at the server's precision for the
 * row's currency (four for fiat, a coin's eight), the precision the form
 * loads them with, so float drift never triggers a warning and a sub-cent (or
 * one-satoshi) change is not missed.
 */
function reconciledEditAffectsReconciliation(
  original: Transaction,
  data: TransactionFormData,
): boolean {
  const dateChanged = data.transactionDate !== original.transactionDate;
  // Mirror the form's defaultValues normalization: transfers always load the
  // source leg's absolute amount, everything else keeps its sign.
  const originalAmount = original.isTransfer
    ? transferSourceAmount(original)
    : Number(original.amount);
  const decimals = loadedAmountDecimals(original);
  const amountChanged =
    roundMoney(Number(data.amount), decimals) !== roundMoney(originalAmount, decimals);
  return dateChanged || amountChanged;
}

/**
 * A transfer leg whose pairing the form cannot change: a split-transfer leg
 * (its link names the split parent, which owns the pairing) or a leg whose
 * counterpart is another owner's row. The server refuses converting either,
 * so the form offers them no other mode.
 *
 * Judged only on what was loaded: a row whose `linkedTransaction` relation was
 * never fetched (`undefined`) says nothing and is not locked; one fetched and
 * missing (`null`) is the owner-scoped read missing a foreign row; one fetched
 * in an account the user cannot see (not in `accounts`, once they are loaded)
 * is another owner's as well, as `TransferTransactionFields` judges it.
 */
function conversionLocked(
  transaction: Transaction | undefined,
  accounts: readonly Account[],
): boolean {
  if (!transaction?.isTransfer || !transaction.linkedTransactionId) return false;
  const linked = transaction.linkedTransaction;
  if (linked === undefined) return false;
  if (linked === null) return true;
  if (linked.isSplit) return true;
  return accounts.length > 0 && !accounts.some((account) => account.id === linked.accountId);
}

/**
 * Whether converting this transfer away deletes a counterpart somebody has
 * already checked against a statement: the form warns first (issue #1937);
 * the server refuses a RECONCILED one outright under the strict lock.
 */
function counterpartChecked(transaction: Transaction): boolean {
  const status = transaction.linkedTransaction?.status;
  return status === TransactionStatus.CLEARED || status === TransactionStatus.RECONCILED;
}

export interface TransactionFormProps {
  /**
   * How the form is drawn. `money` is Microsoft Money's transaction form
   * (Withdrawal / Deposit / Transfer tabs, Split in a dialog), which the Money
   * style's Transactions page asks for in its Form entry mode; everything else
   * is the standard layout. `money-inline` is Microsoft Money's entry line,
   * drawn as table rows in the Money register in its Inline entry mode. All
   * three draw over the same model and save through it.
   */
  layout?: 'standard' | 'money' | 'money-inline';
  /** The `money-inline` layout: which register columns its fields line up under. */
  inlineColumns?: MoneyInlineColumns;
  /**
   * The `money-inline` layout's More: open the full form for this entry. A
   * new entry hands over what was typed.
   */
  onMore?: (draft?: TransactionFormDraft) => void;
  /**
   * The `money-inline` layout's Escape: leave the line as the dialog's Escape
   * leaves the dialog, asking first when it holds unsaved changes. Cancel
   * still discards (`onCancel`). Absent, Escape cancels.
   */
  onDismiss?: () => void;
  transaction?: Transaction;
  duplicateFrom?: Transaction;
  defaultAccountId?: string;
  defaultCategoryId?: string;
  /**
   * The date a new entry opens on, `YYYY-MM-DD`.
   *
   * Read only in create mode, and only when set: the calendar's "New
   * transaction on this day" means the day the reader clicked, which is not
   * the date the last entry was filed under. An edit keeps the row's own date,
   * and a form opened anywhere else keeps the remembered one.
   */
  defaultDate?: string;
  /**
   * A new transaction starts with this payee selected and its default category
   * filled in (the command palette's action). Ignored when editing or duplicating.
   */
  defaultPayee?: { id: string; name: string; defaultCategoryId?: string | null };
  /**
   * A new entry started somewhere else (Quick Add's Full Form): its mode,
   * accounts, signed amount, date, payee, category and description. Read only
   * when creating; an edit or a duplicate ignores it. It replaces
   * `defaultPayee` and `defaultCategoryId`, and its account and date win over
   * `defaultAccountId` and `defaultDate` where it names them: those describe
   * the page, the draft describes the entry. A seeded form counts as unsaved
   * work, so closing it asks first.
   */
  draft?: TransactionFormDraft;
  onSuccess?: () => void;
  onCancel?: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
  /**
   * Called after a successful create when the user chose "Create & New": the
   * form has already reset itself for the next entry, so the host keeps the
   * modal open and uses this only to refresh whatever it shows behind. Leave it
   * off and the submit button offers no such option.
   */
  onCreateAndNew?: () => void;
  /**
   * Files to open the form with already staged, used by the Web Share Target's
   * review screen. They travel the same path as files picked in this window:
   * held client-side while the transaction does not exist, then uploaded by
   * `uploadStagedAttachments` once it does. Plain files with no scan original,
   * so each becomes a `StagedAttachment` carrying only `file`.
   */
  initialStagedFiles?: File[];
  /**
   * The Warranties line's "Add warranty": the host closes this form through
   * its own close path (which asks about unsaved edits) and then opens the
   * Warranties page's form prefilled from the transaction. Edits only; a new
   * transaction's Add is `onAddWarrantyAfterCreate`. Leave it off and the line
   * offers no Add, and shows only when the row has warranties to list.
   */
  onAddWarranty?: (transaction: Transaction) => void;
  /**
   * A new transaction's "Add warranty": the form saves the transaction first,
   * through the same validation and submit as Save, and calls this in place of
   * `onSuccess` once the save succeeded, with the row it created. Nothing is
   * unsaved by then, so the host closes without asking and opens the
   * Warranties page's form prefilled from that row. Leave it off and a new
   * transaction shows no Warranties line.
   */
  onAddWarrantyAfterCreate?: (created: Transaction) => void;
  /** Continue with the saved bank row; the host closes its modal before navigating. */
  onShareAfterCreate?: (created: Transaction) => void;
  /**
   * Opens one linked warranty's page from the Warranties line, through the
   * same close-then-navigate as `onAddWarranty`. A plain link cannot do it:
   * this form sits in a `pushHistory` Modal, and the Modal's unmount pops its
   * history entry, which undoes the link's navigation. Leave it off and the
   * line lists the warranties without links.
   */
  onOpenWarranty?: (warrantyId: string) => void;
  /**
   * The Warranties line's "Link Existing" linked a warranty to this saved
   * transaction; the host refreshes what shows its warranty count (the
   * register's badge). Leave it off and the line offers no Link Existing, so
   * a host that cannot refresh never shows a stale count. Offered only on a
   * row a warranty can link to (`isLinkablePurchase`).
   */
  onWarrantyLinked?: () => void;
  /**
   * A section of the form changed what this transaction's register row shows
   * (its deliveries, its attachments, or its shared expense link); the host
   * refreshes the row and its pills.
   */
  onDeliveriesChanged?: () => void;
  /**
   * The Shared expense section is leaving for the shared entry or the
   * from-transaction page: the host asks about unsaved changes first. Without
   * it the section's link is followed as written.
   */
  onOpenSharedExpense?: (href: string) => void;
}

export interface TransactionFormFieldsProps extends TransactionFormProps {
  /** Set by the wrapper below; carries the account the entry was filed against. */
  onCreateAnother?: (accountId: string) => void;
}

/** What a successful create goes on to do in place of closing the form. */
type AfterCreate = 'addWarranty';

// Transaction mode type
type TransactionMode = 'normal' | 'split' | 'transfer';

/**
 * Everything the transaction form knows and does, apart from how it is drawn:
 * its fields, the values derived from them, and the save. Every layout of the
 * form (the standard one in `TransactionForm`, and the Money style's) draws
 * from this one model, so a save obeys the same rules whichever layout made it
 * (docs/specs/money-transaction-entry.md, section 2).
 */
export function useTransactionFormModel({ transaction, duplicateFrom, defaultAccountId, defaultCategoryId, defaultDate, defaultPayee, draft, onSuccess, onDirtyChange, submitRef, onCreateAnother, initialStagedFiles, onAddWarranty, onAddWarrantyAfterCreate, onShareAfterCreate }: TransactionFormFieldsProps) {
  const t = useTranslations('transactions');
  const th = useTranslations('help');
  const sharedT = useTranslations('sharedExpenses');
  const userId = useAuthStore((s) => s.user?.id);
  const [shareAfterCreate, setShareAfterCreate] = useState(false);
  // An acting delegate never sees the Warranties line: a warranty is the
  // owner's to add, and the same rule makes the Warranties page read-only.
  const actingAsDelegate = useAuthStore((s) => s.actingAsUserId) !== null;
  const { defaultCurrency, formatCurrency, formatNumber } = useNumberFormat();
  const showCreatedAt = usePreferencesStore((s) => s.preferences?.showCreatedAt ?? false);
  const timeFormat = usePreferencesStore((s) => s.preferences?.timeFormat ?? '24h');
  const timezonePref = usePreferencesStore((s) => s.preferences?.timezone);
  const userToday = useFinancialToday();
  const [isLoading, setIsLoading] = useState(false);
  // Set on the click, before validation resolves: `isLoading` is set only
  // once it has, so it cannot stop a second click from creating the row twice.
  const submitInFlight = useRef(false);
  const [isSavingForWarranty, setIsSavingForWarranty] = useState(false);
  // What the submit button does once a *new* transaction has been created.
  // Only offered when creating and only when the host can keep the window open;
  // an edit always hands back to the page.
  const [submitMode, setSubmitMode] = useTransactionSubmitMode(TRANSACTION_SUBMIT_MODE_KEY);
  const canCreateAnother = !transaction && !!onCreateAnother;
  // Files chosen in the New Transaction window before the transaction exists;
  // uploaded once it has been created. Empty (and unused) when editing.
  const [stagedAttachments, setStagedAttachments] = useState<
    StagedAttachment[]
  >(() => (initialStagedFiles ?? []).map((file) => ({ file })));
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transferCandidates, setTransferCandidates] = useState<
    TransferCandidate[]
  >([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [payees, setPayees] = useState<Payee[]>([]); // Full list of active payees
  const [payeeAliasMap, setPayeeAliasMap] = useState<Record<string, string[]>>({}); // payeeId -> alias strings
  const [tags, setTags] = useState<Tag[]>([]);
  // initSource: the transaction to pre-fill from (either editing or duplicating)
  const initSource = transaction || duplicateFrom;
  // A draft seeds a new entry only, and over the page's own defaults.
  const newEntryDraft = initSource ? undefined : draft;
  // A draft's split lines: a split entry handed over from the inline line.
  const draftSplits = newEntryDraft?.mode === 'normal' ? newEntryDraft.splits ?? [] : [];
  const draftCategoryId = newEntryDraft?.categoryId || undefined;
  // A transfer's payee is the transfer form's own field, so the draft's payee
  // goes there in Transfer mode and here otherwise.
  const draftPayeeId = newEntryDraft?.mode === 'normal' ? newEntryDraft.payeeId || '' : '';
  const draftPayeeName = newEntryDraft?.mode === 'normal' ? newEntryDraft.payeeName || '' : '';
  const newEntryPayee = initSource || newEntryDraft ? undefined : defaultPayee;
  const payeeCategoryId = newEntryPayee?.defaultCategoryId || undefined;
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>(
    initSource?.tags?.map(t => t.id) || newEntryDraft?.tagIds || []
  );
  const [selectedPayeeId, setSelectedPayeeId] = useState<string>(
    initSource?.payeeId || newEntryPayee?.id || draftPayeeId,
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    initSource?.categoryId ||
      (initSource ? '' : newEntryDraft ? draftCategoryId || '' : payeeCategoryId || defaultCategoryId || ''),
  );
  const [, setCategoryName] = useState<string>('');
  // Created from a shared expense: the save links the two, which a transfer
  // cannot be, so the form refuses that mode rather than saving it unlinked.
  const sharedEntryId = newEntryDraft?.sharedEntryId;
  const transferDisabledReason = sharedEntryId ? sharedT('linkNoTransfer') : undefined;
  // Tracks whether the current categoryId was set by the asset-account auto-fill
  // (so we can clear it when switching away to a non-asset account). A payee's
  // category is the reader's choice of payee, as when one is picked in the form.
  const categoryWasAutoSetRef = useRef<boolean>(
    !initSource && !newEntryDraft && !!defaultCategoryId && !payeeCategoryId,
  );

  // ─── new payee's contact details ──────────────────────────────────────
  //
  // Creating a payee here gives it a name and nothing else, so the lookup runs
  // on the payee that was just created and offers what it found. Nothing is
  // stored until the user confirms: the create tells the server not to run its
  // own background lookup (`deferContactLookup`), because two lookups would be
  // two paid calls and the second one would write values behind the dialogue
  // the user is still reading.
  const payeeLookupEnabled = usePreferencesStore(
    (s) => s.preferences?.payeeContactLookupEnabled ?? false,
  );
  const { available: lookupAvailable } = useContactLookupAvailable();
  // Both conditions, because either one missing makes the lookup impossible:
  // the preference is the user asking for it, the provider is what answers.
  const offerContactLookup = payeeLookupEnabled && lookupAvailable;
  const contactLookup = usePayeeContactLookup({
    onApplied: (saved) =>
      setPayees((prev) => prev.map((p) => (p.id === saved.id ? saved : p))),
  });

  // Reactivation modal state
  const [inactivePayeeMatch, setInactivePayeeMatch] = useState<Payee | null>(null);
  const [showReactivateDialog, setShowReactivateDialog] = useState(false);
  const [isReactivating, setIsReactivating] = useState(false);
  const [pendingPayeeName, setPendingPayeeName] = useState<string>('');

  // Determine initial mode based on transaction or duplicateFrom
  const getInitialMode = (): TransactionMode => {
    if (newEntryDraft) {
      if (newEntryDraft.mode === 'transfer') return 'transfer';
      return draftSplits.length > 0 ? 'split' : 'normal';
    }
    if (initSource?.isTransfer) return 'transfer';
    if (initSource?.isSplit) return 'split';
    return 'normal';
  };

  // Transaction mode state (normal, split, or transfer)
  const [mode, setMode] = useState<TransactionMode>(getInitialMode());
  // Transfer forces the amount positive for display; this remembers that the
  // flip happened (for a row that is not itself a stored transfer) so leaving
  // Transfer can restore the negative sign rather than keeping the forced one.
  const wasNegativeBeforeTransferRef = useRef(false);
  const isConversionLocked = conversionLocked(transaction, accounts);
  // A tour can grey out Split; false whenever no such tour is running.
  const splitDisabled = useDisableTransactionSplit();

  // Split transaction state
  const [isSplitMode, setIsSplitMode] = useState<boolean>(initSource?.isSplit || draftSplits.length > 0);
  const [splits, setSplits] = useState<SplitRow[]>(
    initSource?.splits && initSource.splits.length > 0
      ? toSplitRows(
          initSource.splits,
          // Only the row being edited keeps what its transfer lines received; a
          // duplicate takes the rate for its own date.
          // An edited row's investment lines open on what they stored, so an
          // unedited save resends their lines unchanged; a duplicate copies them.
          {
            splitAccount: initSource.account,
            ...(transaction ? { receivedAmountsIn: transaction.currencyCode, editing: true } : {}),
          },
        )
      : draftSplits.map((split) => ({ ...split }))
  );

  // For transfers, determine from/to accounts based on amount sign
  // Negative amount = outgoing (from this account), Positive amount = incoming (to this account)
  const getTransferAccounts = () => {
    if (!initSource?.isTransfer || !initSource.linkedTransaction) {
      return { fromAccountId: '', toAccountId: '' };
    }

    const isOutgoing = Number(initSource.amount) < 0;
    if (isOutgoing) {
      // This transaction is the "from" side (money leaving)
      return {
        fromAccountId: initSource.accountId,
        toAccountId: initSource.linkedTransaction.accountId,
      };
    } else {
      // This transaction is the "to" side (money arriving)
      return {
        fromAccountId: initSource.linkedTransaction.accountId,
        toAccountId: initSource.accountId,
      };
    }
  };

  const initialTransferAccounts = getTransferAccounts();

  // Transfer state - initialize from linked transaction if editing a transfer
  const [transferToAccountId, setTransferToAccountId] = useState<string>(
    newEntryDraft?.mode === 'transfer'
      ? newEntryDraft.toAccountId || ''
      : initialTransferAccounts.toAccountId,
  );

  // Target amount for cross-currency transfers
  const [transferTargetAmount, setTransferTargetAmount] = useState<number | undefined>(() => {
    // If editing/duplicating a transfer with different currencies, initialize target amount from linked transaction
    if (initSource?.isTransfer && initSource.linkedTransaction) {
      const isOutgoing = Number(initSource.amount) < 0;
      const toTx = isOutgoing ? initSource.linkedTransaction : initSource;
      return Math.abs(Number(toTx.amount));
    }
    return undefined;
  });
  // Transfer payee (optional)
  const [transferPayeeId, setTransferPayeeId] = useState<string>(
    initSource?.isTransfer
      ? (initSource.payeeId || '')
      : newEntryDraft?.mode === 'transfer' ? newEntryDraft.payeeId || '' : '',
  );
  const [transferPayeeName, setTransferPayeeName] = useState<string>(
    initSource?.isTransfer
      ? (initSource.payeeName || '')
      : newEntryDraft?.mode === 'transfer' ? newEntryDraft.payeeName || '' : '',
  );

  // Foreign-currency entry state. `entryCurrency` is the currency the user is
  // typing the amount in ('' means the account currency -- an ordinary
  // transaction). `foreignAmount` is that typed amount; `fxRate` is the rate
  // (account-currency units per 1 unit of entryCurrency). On a new transaction
  // the entry currency is seeded from the sticky remembered currency; when
  // editing/duplicating a foreign transaction it comes from the source.
  // A draft starts in its own entry currency: a figure typed in another
  // currency comes in as that currency and amount, exactly as a duplicate of a
  // foreign-entry row does, and anything else in the account's currency rather
  // than the remembered one. With no stored rate, the rate is fetched for the
  // date below, as on any new foreign entry.
  const draftForeign =
    newEntryDraft?.mode === 'normal' &&
    newEntryDraft.originalCurrencyCode &&
    newEntryDraft.originalAmount !== undefined
      ? { currencyCode: newEntryDraft.originalCurrencyCode, amount: newEntryDraft.originalAmount }
      : undefined;
  // With no account yet the form stands in the default currency, so a figure
  // typed in that one is not foreign and shows in the Amount field itself.
  // `handleAccountChange` settles what it is once an account is chosen.
  const draftForeignShownAsAmount =
    !!draftForeign &&
    !newEntryDraft?.accountId &&
    !defaultAccountId &&
    draftForeign.currencyCode.toUpperCase() === defaultCurrency.toUpperCase();
  const [entryCurrency, setEntryCurrency] = useState<string>(
    initSource?.originalCurrencyCode ||
      (initSource ? '' : newEntryDraft ? draftForeign?.currencyCode ?? '' : getRememberedTransactionCurrency()),
  );
  const [foreignAmount, setForeignAmount] = useState<number | undefined>(
    initSource?.originalAmount != null ? Number(initSource.originalAmount) : draftForeign?.amount,
  );
  const [fxRate, setFxRate] = useState<number | null>(
    initSource?.originalCurrencyCode && initSource.exchangeRate != null
      ? Number(initSource.exchangeRate)
      : null,
  );
  // The currency a shared expense's figure is in while the entry is ordinary, so
  // a later account in another currency converts it instead of relabelling it.
  const sharedFigureCurrencyRef = useRef('');
  // Starts true when editing an existing foreign transaction so a later date fix
  // does not clobber the bank's stored rate.
  const rateOverriddenRef = useRef<boolean>(!!initSource?.originalCurrencyCode);
  const [fxRateLoading, setFxRateLoading] = useState(false);
  // True when the last lookup errored rather than returning an answer. Kept
  // apart from `fxRate === null` so a throttled or offline request is not
  // reported to the user as "no exchange rate exists".
  const [fxRateLookupFailed, setFxRateLookupFailed] = useState(false);

  // Note: CurrencyInput components manage their own display state internally

  const {
    register,
    handleSubmit,
    setValue,
    control,
    getValues,
    formState: { errors, isDirty, defaultValues: openedWith },
  } = useForm<TransactionFormData>({
    resolver: zodResolver(buildTransactionSchema(t)) as Resolver<TransactionFormData>,
    defaultValues: initSource
      ? {
          // For transfers, use the "from" account as the primary account
          accountId: initSource.isTransfer && initialTransferAccounts.fromAccountId
            ? initialTransferAccounts.fromAccountId
            : initSource.accountId,
          // For duplicates, use today's date; for edits, use the original date
          transactionDate: duplicateFrom ? userToday : initSource.transactionDate,
          payeeId: initSource.payeeId || '',
          payeeName: initSource.payeeName || '',
          categoryId: initSource.categoryId || '',
          // As stored (its currency's money precision: four for fiat, a
          // coin's eight), so an unedited save re-sends it. For transfers, the
          // source (FROM) leg's absolute amount.
          amount: initSource.isTransfer
            ? roundMoney(transferSourceAmount(initSource), loadedAmountDecimals(initSource))
            : roundMoney(Number(initSource.amount), loadedAmountDecimals(initSource)),
          currencyCode: initSource.currencyCode,
          description: initSource.description || '',
          referenceNumber: initSource.referenceNumber || '',
          status: duplicateFrom ? TransactionStatus.UNRECONCILED : (initSource.status || TransactionStatus.UNRECONCILED),
        }
      : newEntryDraft
        ? {
            accountId: newEntryDraft.accountId || defaultAccountId || '',
            payeeId: draftPayeeId,
            payeeName: draftPayeeName,
            // The draft's own; an asset account's category is filled by the
            // account effect below, for whichever account the draft names.
            categoryId: draftCategoryId || '',
            transactionDate:
              newEntryDraft.date || defaultDate || getRememberedTransactionDate(LAST_TRANSACTION_DATE_KEY, userToday),
            // A foreign figure's account-currency amount is derived from it once
            // the rate arrives, so the draft's own is not seeded beside it.
            ...(newEntryDraft.amount !== undefined && !draftForeign ? { amount: newEntryDraft.amount } : {}),
            ...(draftForeignShownAsAmount ? { amount: draftForeign?.amount } : {}),
            currencyCode: defaultCurrency,
            description: newEntryDraft.description || '',
            referenceNumber: newEntryDraft.referenceNumber || '',
            status: TransactionStatus.UNRECONCILED,
          }
        : {
            accountId: defaultAccountId || '',
            payeeId: defaultPayee?.id || '',
            payeeName: defaultPayee?.name || '',
            categoryId: payeeCategoryId || defaultCategoryId || '',
            transactionDate: defaultDate || getRememberedTransactionDate(LAST_TRANSACTION_DATE_KEY, userToday),
            currencyCode: defaultCurrency,
            status: TransactionStatus.UNRECONCILED,
          },
  });

  const watchedAccountId = useWatch({ control, name: 'accountId' });
  const watchedAmount = useWatch({ control, name: 'amount' });
  const watchedStatus = useWatch({ control, name: 'status' });
  const watchedCurrencyCode = useWatch({ control, name: 'currencyCode' });
  const watchedPayeeName = useWatch({ control, name: 'payeeName' });
  // Read live so the links under the field track what is being typed. The
  // textarea itself cannot hold an anchor, so this is the only way the address
  // in a draft is reachable without saving first.
  const watchedDescription = useWatch({ control, name: 'description' });
  const autoGrowDescription = useAutoGrowTextarea(watchedDescription);
  const descriptionId = useId();
  const { ref: descriptionRegisterRef, ...descriptionField } = register('description');
  const watchedDate = useWatch({ control, name: 'transactionDate' });
  const watchedReferenceNumber = useWatch({ control, name: 'referenceNumber' });

  // Foreign-currency entry is active only for non-transfer transactions whose
  // entry currency differs from the account currency. Transfers already have
  // their own cross-currency handling, so the picker is hidden there.
  const selectedAccount = accounts.find((a) => a.id === watchedAccountId);

  // The last-used category filled in for the payee the form opened with: the
  // form's own doing, unlike one that follows a payee the reader picked.
  const [presetPayeeCategoryId, setPresetPayeeCategoryId] = useState('');
  // Two of a stored row's amounts are not form fields, so `isDirty` never sees
  // them: the foreign total and what a cross-currency transfer received.
  const [openedAmounts] = useState({ foreignAmount, transferTargetAmount });
  const sideAmountChanged =
    foreignAmount !== openedAmounts.foreignAmount ||
    (mode === 'transfer' && transferTargetAmount !== openedAmounts.transferTargetAmount);
  // An entry handed over from elsewhere is unsaved work from the first render;
  // a blank one only once it holds something the reader entered.
  const hasUnsavedChanges =
    !!newEntryDraft ||
    (initSource
      ? isDirty || sideAmountChanged
      : newEntryHoldsWork(
          {
            accountId: watchedAccountId,
            date: watchedDate,
            payeeName: watchedPayeeName,
            categoryId: selectedCategoryId,
            amount: watchedAmount,
            foreignAmount,
            description: watchedDescription,
            referenceNumber: watchedReferenceNumber,
            status: watchedStatus,
            tagIds: selectedTagIds,
            splits,
            // Kept, hidden and unsaved, once the entry leaves Transfer.
            transferToAccountId: mode === 'transfer' ? transferToAccountId : '',
            transferTargetAmount: mode === 'transfer' ? transferTargetAmount : undefined,
            transferPayeeName: mode === 'transfer' ? transferPayeeName : '',
            stagedFileCount: stagedAttachments.length,
          },
          {
            accountId: defaultAccountId || '',
            date: openedWith?.transactionDate || '',
            payeeName: newEntryPayee?.name || '',
            categoryIds: [
              defaultCategoryId,
              payeeCategoryId,
              presetPayeeCategoryId,
              selectedAccount?.assetCategoryId,
            ],
          },
        ));
  useFormDirtyNotify(hasUnsavedChanges, onDirtyChange);

  // ── Joint accounts ──
  // A joint row belongs to the sharing owner, so the pickers must offer the
  // OWNER's categories/payees (served by the grant-gated reference-data
  // endpoint), and per-user extras (tags, splits, attachments) are hidden.
  // The payload is kept with the account id that requested it, so a stale
  // response for a previously selected account is never offered as current.
  const selectedIsJoint = !!selectedAccount?.isJoint;
  const [jointRef, setJointRef] = useState<{
    accountId: string;
    data: JointReferenceData;
  } | null>(null);
  useEffect(() => {
    if (!selectedIsJoint || !watchedAccountId) return;
    let cancelled = false;
    delegationApi
      .getJointReferenceData(watchedAccountId)
      .then((data) => {
        if (!cancelled) setJointRef({ accountId: watchedAccountId, data });
      })
      .catch((error) => {
        logger.error(error);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedIsJoint, watchedAccountId]);
  const jointRefData =
    selectedIsJoint && jointRef?.accountId === watchedAccountId
      ? jointRef.data
      : null;
  const accountCurrency =
    selectedAccount?.currencyCode || watchedCurrencyCode || defaultCurrency;
  const isForeign =
    mode !== 'transfer' &&
    !!entryCurrency &&
    entryCurrency.toUpperCase() !== accountCurrency.toUpperCase();

  // Auto-set currencyCode from the selected account, and pre-fill the
  // asset value change category when an ASSET account is selected.
  // The ref tracks whether the current categoryId was set by us, so a manual
  // user choice is preserved when switching accounts (in either direction).
  useEffect(() => {
    if (watchedAccountId && accounts.length > 0) {
      const account = accounts.find(a => a.id === watchedAccountId);
      if (account) {
        setValue('currencyCode', account.currencyCode, { shouldDirty: true });
        if (!initSource) {
          if (account.accountType === 'ASSET' && account.assetCategoryId) {
            if (!selectedCategoryId || categoryWasAutoSetRef.current) {
              setSelectedCategoryId(account.assetCategoryId);
              setValue('categoryId', account.assetCategoryId, { shouldDirty: true });
              categoryWasAutoSetRef.current = true;
            }
          } else if (categoryWasAutoSetRef.current) {
            setSelectedCategoryId('');
            setValue('categoryId', '', { shouldDirty: true });
            categoryWasAutoSetRef.current = false;
          }
        }
      }
    }
  }, [watchedAccountId, accounts, initSource, selectedCategoryId, setValue]);

  // Determine if this is a cross-currency transfer
  const crossCurrencyInfo = useMemo(() => {
    if (mode !== 'transfer' || !watchedAccountId || !transferToAccountId) {
      return null;
    }
    const fromAccount = accounts.find(a => a.id === watchedAccountId);
    const toAccount = accounts.find(a => a.id === transferToAccountId);
    if (!fromAccount || !toAccount) return null;
    if (fromAccount.currencyCode === toAccount.currencyCode) return null;
    return {
      fromCurrency: fromAccount.currencyCode,
      toCurrency: toAccount.currencyCode,
      fromAccountName: fromAccount.name,
      toAccountName: toAccount.name,
    };
  }, [mode, watchedAccountId, transferToAccountId, accounts]);

  // Cross-currency transfer: typing either amount fills the other from the
  // day's rate less the FX fee, while the other side is empty or still
  // auto-filled. The fee is the sending account's, which is the one that
  // converts; a receiving account's fee applies only when the sender has none.
  const transferFxFeePercent = useMemo(() => {
    if (!crossCurrencyInfo) return null;
    const feeOf = (id: string) => {
      const fee = accounts.find((a) => a.id === id)?.fxFeePercent;
      return fee != null && Number(fee) > 0 ? Number(fee) : null;
    };
    return feeOf(watchedAccountId) ?? feeOf(transferToAccountId);
  }, [crossCurrencyInfo, accounts, watchedAccountId, transferToAccountId]);
  const transferFx = useTransferFxAutofill({
    fromCurrency: crossCurrencyInfo?.fromCurrency ?? null,
    toCurrency: crossCurrencyInfo?.toCurrency ?? null,
    date: watchedDate,
    fxFeePercent: transferFxFeePercent,
    amount: watchedAmount,
    targetAmount: transferTargetAmount,
    setAmount: (value) => setValue('amount', value, { shouldDirty: true, shouldValidate: true }),
    setTargetAmount: setTransferTargetAmount,
  });

  // Joint context swaps the picker sources for the owner's lists. While the
  // owner lists are still loading the pickers are empty rather than showing
  // the caller's own (unusable) reference data.
  const effectiveCategories = useMemo(
    () =>
      selectedIsJoint
        ? ((jointRefData?.categories ?? []) as unknown as typeof categories)
        : categories,
    [selectedIsJoint, jointRefData, categories],
  );
  const effectivePayees = useMemo(
    () =>
      selectedIsJoint
        ? ((jointRefData?.payees ?? []) as unknown as typeof payees)
        : payees,
    [selectedIsJoint, jointRefData, payees],
  );

  // The category pickers, by what holds the category (INV-CATEGORY-001): an
  // ordinary row offers Income and Expense only; a transfer every type,
  // Transfer categories first.
  const categoryOptions = useMemo(
    () =>
      buildCategoryPickerOptions(effectiveCategories, 'category', (category, label) => ({
        value: category.id,
        label,
        icon: categoryPickerIcon(category),
      })),
    [effectiveCategories],
  );
  const transferCategoryOptions = useMemo(
    () =>
      buildCategoryPickerOptions(effectiveCategories, 'transfer', (category, label) => ({
        value: category.id,
        label,
        icon: categoryPickerIcon(category),
      })),
    [effectiveCategories],
  );

  // Memoize tag options for multiselect
  // Tags are per-user, so the picker (and its usage lookup) is off on a joint account.
  const { tagUsage, usageSettled } = useTagPickerOptions(tags, !selectedIsJoint);
  const { keyFields: tagKeyFields, tagOptions } = useMemo(
    () => buildTagEntryFields(tags, tagUsage),
    [tags, tagUsage],
  );
  // Usage decides which keys get a field, so until it answers a list opened
  // now would lose rows under the reader's pointer.
  const tagFieldsPending = !usageSettled && hasKeyValueTags(tags);

  // Handle mode changes
  const handleModeChange = (newMode: TransactionMode) => {
    if (newMode === 'transfer' && sharedEntryId) return;
    setMode(newMode);

    // An existing transfer leg loads the PAIR into the form: the account field
    // is the source account and the amount the source leg's, whichever leg was
    // opened. Leaving the pair, the row's own account and signed amount come
    // back, so the conversion keeps the row where it is; returning to Transfer
    // restores the pair as it was loaded.
    const leavingTransfer = !!transaction?.isTransfer && newMode !== 'transfer';
    let amountForSplits = watchedAmount || 0;
    // The currency the split rows are in: the row's own when leaving a stored
    // transfer (its account comes back), else the account's.
    const splitsCurrency =
      leavingTransfer && transaction ? transaction.currencyCode : accountCurrency;
    if (leavingTransfer && transaction) {
      amountForSplits = roundMoney(
        Number(transaction.amount),
        moneyDecimalsForCurrency(transaction.currencyCode),
      );
      setValue('accountId', transaction.accountId, { shouldDirty: true });
      setValue('amount', amountForSplits, { shouldDirty: true, shouldValidate: true });
    } else if (
      mode === 'transfer' &&
      newMode !== 'transfer' &&
      !transaction?.isTransfer &&
      wasNegativeBeforeTransferRef.current &&
      watchedAmount &&
      watchedAmount > 0
    ) {
      // Leaving a Transfer tab that only previewed this row (it is not a
      // stored transfer): restore the negative sign Transfer forced away.
      amountForSplits = roundMoney(-Math.abs(watchedAmount), moneyDecimalsForCurrency(accountCurrency));
      setValue('amount', amountForSplits, { shouldDirty: true, shouldValidate: true });
    }

    if (newMode === 'split') {
      setIsSplitMode(true);
      if (splits.length === 0) {
        setSplits(createEmptySplits(amountForSplits, splitsCurrency));
      }
      setTransferToAccountId('');
    } else if (newMode === 'transfer') {
      setIsSplitMode(false);
      setSplits([]);
      if (transaction?.isTransfer) {
        setValue('accountId', initialTransferAccounts.fromAccountId || transaction.accountId, {
          shouldDirty: true,
        });
        setValue('amount', roundMoney(transferSourceAmount(transaction), loadedAmountDecimals(transaction)), {
          shouldDirty: true,
          shouldValidate: true,
        });
        setTransferToAccountId(initialTransferAccounts.toAccountId);
      } else if (watchedAmount && watchedAmount < 0) {
        // Make amount positive for transfers
        wasNegativeBeforeTransferRef.current = true;
        setValue('amount', Math.abs(watchedAmount), { shouldDirty: true, shouldValidate: true });
      } else {
        wasNegativeBeforeTransferRef.current = false;
      }
    } else {
      setIsSplitMode(false);
      setSplits([]);
      setTransferToAccountId('');
      clearTransferCategory();
    }
  };

  // Leaving a transfer for an ordinary row: a Transfer category goes only on a
  // transfer, so one the form holds is cleared; an Income or Expense one stays
  // (INV-CATEGORY-001, the conversion's rule).
  const clearTransferCategory = () => {
    const held = selectedCategoryId
      ? effectiveCategories.find((c) => c.id === selectedCategoryId)
      : undefined;
    if (held && !categoryFitsHolder(held, 'category')) {
      setSelectedCategoryId('');
      setValue('categoryId', '', { shouldDirty: true, shouldValidate: true });
    }
  };

  // Handle toggling split mode (legacy - redirects to handleModeChange)
  const handleSplitModeToggle = (enabled: boolean) => {
    handleModeChange(enabled ? 'split' : 'normal');
  };

  // Convert a split transaction back to a regular one, adopting the category of
  // the split that remains after the user deletes one of the final two splits.
  const handleConvertToRegular = (categoryId?: string) => {
    setMode('normal');
    setIsSplitMode(false);
    setSplits([]);
    setTransferToAccountId('');
    setSelectedCategoryId(categoryId || '');
    setValue('categoryId', categoryId || '', { shouldDirty: true, shouldValidate: true });
  };

  // Set defaultAccountId when it changes, on a new entry only. A draft that
  // names its account keeps it, and so does a duplicate: its row names one,
  // and a duplicated incoming transfer's is the OTHER account (the transfer's
  // FROM side), which the register's own account would turn into a transfer
  // from that account to itself.
  const draftAccountId = newEntryDraft?.accountId;
  useEffect(() => {
    if (!initSource && defaultAccountId && !draftAccountId) {
      setValue('accountId', defaultAccountId);
    }
  }, [defaultAccountId, draftAccountId, initSource, setValue]);

  // Set defaultCategoryId when it changes (and we're not editing/duplicating).
  // The picker's own state follows during render (the "info from previous
  // render" pattern); the form value and the auto-set flag stay in the effect.
  const [categoryDefaultFor, setCategoryDefaultFor] = useState({ defaultCategoryId, initSource });
  if (
    categoryDefaultFor.defaultCategoryId !== defaultCategoryId ||
    categoryDefaultFor.initSource !== initSource
  ) {
    setCategoryDefaultFor({ defaultCategoryId, initSource });
    if (!initSource && !newEntryDraft && defaultCategoryId && !payeeCategoryId) {
      setSelectedCategoryId(defaultCategoryId);
    }
  }
  useEffect(() => {
    if (!initSource && !newEntryDraft && defaultCategoryId && !payeeCategoryId) {
      setValue('categoryId', defaultCategoryId);
      categoryWasAutoSetRef.current = true;
    }
  }, [defaultCategoryId, payeeCategoryId, newEntryDraft, initSource, setValue]);

  // Load accounts, categories, active payees on mount
  // When editing, also fetch the transaction's payee if it's inactive so it appears in the dropdown
  useEffect(() => {
    Promise.all([
      accountsApi.getAll(true),
      categoriesApi.getAll(),
      payeesApi.getAll('active'),
      tagsApi.getAll(),
      payeesApi.getAllAliases(),
      // Cross-owner transfer targets; a failure only hides the extra group.
      accountsApi.getTransferCandidates().catch(() => []),
    ])
      .then(async ([accountsData, categoriesData, payeesData, tagsData, aliasesData, candidatesData]) => {
        setAccounts(accountsData.filter(
              (account) =>
                !account.managedPurpose ||
                account.id === transaction?.accountId,
            ),);
        setTransferCandidates(candidatesData);
        setCategories(categoriesData);
        setTags(tagsData);

        // Build payeeId -> alias strings lookup
        const aliasMap: Record<string, string[]> = {};
        for (const alias of aliasesData) {
          if (!aliasMap[alias.payeeId]) {
            aliasMap[alias.payeeId] = [];
          }
          aliasMap[alias.payeeId].push(alias.alias);
        }
        setPayeeAliasMap(aliasMap);

        // If editing a transaction with a payee that isn't in the active list, fetch it
        if (transaction?.payeeId && !payeesData.some(p => p.id === transaction.payeeId)) {
          try {
            const existingPayee = await payeesApi.getById(transaction.payeeId);
            setPayees([...payeesData, existingPayee]);
          } catch {
            // Payee may have been deleted; just use active list
            setPayees(payeesData);
          }
        } else {
          setPayees(payeesData);
        }
      },)
      .catch((error) => {
        toast.error(getErrorMessage(error, t('form.toasts.loadFailed')));
        logger.error(error);
      });
  }, [transaction?.accountId, transaction?.payeeId, t]);

  // Quick-fill the form from a previously entered transaction (chosen from
  // the history popover next to the Payee field). Resets status to
  // UNRECONCILED, otherwise mirrors duplicateFrom behaviour. When the source
  // is a split, the form switches into split mode and the splits state is
  // restored so the user gets back the same split breakdown.
  //
  // Quick-fill copies what the source row SAYS, never the context the user is
  // entering in. Three fields are therefore left exactly as the form holds
  // them:
  //  - accountId: the recents list is global, so a chosen row often belongs to
  //    a different account than the one the user opened the form on, and
  //    silently moving the entry there is never what they asked for.
  //  - currencyCode: it follows from that account (see the currencyCode effect
  //    above), and taking the source's code would denominate the amount in a
  //    currency the account does not hold.
  //  - transactionDate: the date on screen is the user's - either the one they
  //    typed or the remembered last-entry date - so a batch of receipts dated
  //    last week stays dated last week. The old reset to today was the worse
  //    half of this: DateInput is uncontrolled here (it renders its own state
  //    and only reads the DOM on mount), so setValue moved the SUBMITTED date
  //    without moving the box, and the user saved a date the screen never
  //    showed. The source row's own date is not copied either: it is when that
  //    transaction happened, not when this one did.
  const handleQuickFill = (source: Transaction) => {
    // At the form currency's places: a coin's own (a -0.0051 BTC source read
    // -0.01 at cents), otherwise two as before.
    const amount = roundToEntryPlaces(Number(source.amount), accountCurrency);
    setValue('payeeId', source.payeeId || undefined, { shouldDirty: true });
    setValue('payeeName', source.payeeName || '', { shouldDirty: true });
    setValue('categoryId', source.categoryId || '', { shouldDirty: true });
    setValue('amount', amount, { shouldDirty: true, shouldValidate: true });
    setValue('description', source.description || '', { shouldDirty: true });
    setValue('referenceNumber', '', { shouldDirty: true });
    setValue('status', TransactionStatus.UNRECONCILED, { shouldDirty: true });

    setSelectedPayeeId(source.payeeId || '');
    setSelectedCategoryId(source.categoryId || '');
    categoryWasAutoSetRef.current = false;
    setSelectedTagIds(source.tags?.map((t) => t.id) || []);

    if (source.isSplit && source.splits && source.splits.length > 0) {
      setSplits(toSplitRows(source.splits, { splitAccount: source.account }));
      setIsSplitMode(true);
      setMode('split');
    } else {
      setSplits([]);
      setIsSplitMode(false);
      setMode('normal');
    }
  };

  // Handle payee selection
  const handlePayeeChange = (payeeId: string, payeeName: string) => {
    setSelectedPayeeId(payeeId);
    setValue('payeeName', payeeName, { shouldDirty: true });

    if (payeeId) {
      setValue('payeeId', payeeId, { shouldDirty: true });

      // Auto-fill category from payee's default category
      const payee = payees.find(p => p.id === payeeId);
      if (payee?.defaultCategoryId && !selectedCategoryId) {
        setSelectedCategoryId(payee.defaultCategoryId);
        setValue('categoryId', payee.defaultCategoryId, { shouldDirty: true });
        categoryWasAutoSetRef.current = false;

        // Adjust amount sign based on default category type (re-signs the
        // foreign amount too when entering a foreign currency).
        const category = categories.find(c => c.id === payee.defaultCategoryId);
        if (category) {
          resignActiveAmount(category);
        }
      } else if (payee && !payee.defaultCategoryId && !selectedCategoryId && offersLastUsedCategory) {
        fillLastUsedCategory(payeeId);
      }
    } else {
      // Custom payee name (not in database)
      setValue('payeeId', undefined, { shouldDirty: true });
    }
  };

  // Handle creating a new payee - called when user clicks "Create" in dropdown
  // First checks if name matches an inactive payee and offers reactivation
  const handlePayeeCreate = async (name: string) => {
    if (!name.trim()) return;

    try {
      const outcome = await createPayeeFromName(name, { deferContactLookup: offerContactLookup });
      if (!outcome) return;
      // The name matches an inactive payee: offer it back.
      if (outcome.kind === 'inactive') {
        setInactivePayeeMatch(outcome.payee);
        setPendingPayeeName(name.trim());
        setShowReactivateDialog(true);
        return;
      }

      const newPayee = outcome.payee;
      // Add to payees list
      setPayees(prev => [...prev, newPayee]);
      // Select the new payee
      setSelectedPayeeId(newPayee.id);
      setValue('payeeId', newPayee.id, { shouldDirty: true, shouldValidate: true });
      setValue('payeeName', newPayee.name, { shouldDirty: true, shouldValidate: true });
      toast.success(t('form.toasts.payeeCreated', { name }));
      if (offerContactLookup) {
        // The user did not ask for this lookup by name, so a "nothing found"
        // or a failure stays quiet -- they came here to enter a transaction.
        void contactLookup.lookUp(newPayee, { announce: false });
      }
    } catch (error) {
      logger.error('Failed to create payee:', error);
      toast.error(getErrorMessage(error, t('form.toasts.payeeCreateFailed')));
    }
  };

  // Handle reactivating a payee from the reactivation dialog
  const handleReactivatePayee = async () => {
    if (!inactivePayeeMatch) return;

    setIsReactivating(true);
    try {
      const reactivated = await payeesApi.reactivatePayee(inactivePayeeMatch.id);
      // Add to active payees list
      setPayees(prev => [...prev, reactivated]);
      // Select the reactivated payee
      setSelectedPayeeId(reactivated.id);
      setValue('payeeId', reactivated.id, { shouldDirty: true, shouldValidate: true });
      setValue('payeeName', reactivated.name, { shouldDirty: true, shouldValidate: true });

      // Auto-fill category from reactivated payee's default category
      if (reactivated.defaultCategoryId && !selectedCategoryId) {
        setSelectedCategoryId(reactivated.defaultCategoryId);
        setValue('categoryId', reactivated.defaultCategoryId, { shouldDirty: true });
        categoryWasAutoSetRef.current = false;
      } else if (!reactivated.defaultCategoryId && !selectedCategoryId && offersLastUsedCategory) {
        fillLastUsedCategory(reactivated.id);
      }

      toast.success(t('form.toasts.payeeReactivated', { name: reactivated.name }));
      setShowReactivateDialog(false);
      setInactivePayeeMatch(null);
      setPendingPayeeName('');
    } catch (error) {
      logger.error('Failed to reactivate payee:', error);
      toast.error(getErrorMessage(error, t('form.toasts.payeeReactivateFailed')));
    } finally {
      setIsReactivating(false);
    }
  };

  // Handle canceling reactivation - create a new payee with the name instead
  const handleCancelReactivation = () => {
    setShowReactivateDialog(false);
    setInactivePayeeMatch(null);
    // Just set the payee name as a custom value (no payee record)
    setValue('payeeName', pendingPayeeName, { shouldDirty: true });
    setValue('payeeId', undefined, { shouldDirty: true });
    setPendingPayeeName('');
  };

  // Handle category selection - only create when explicitly selected from dropdown
  const handleCategoryChange = (categoryId: string, name: string) => {
    setCategoryName(name);
    categoryWasAutoSetRef.current = false;

    if (categoryId) {
      // Existing category selected
      setSelectedCategoryId(categoryId);
      setValue('categoryId', categoryId, { shouldDirty: true, shouldValidate: true });

      // Adjust amount sign based on category type (income = positive, expense
      // = negative) -- only in normal mode. A transfer amount is always entered
      // as a positive number (the legs' signs are derived on save), so an
      // expense category must not flip it negative or the transfer fails the
      // "amount must be positive" check. Mirrors the mode guard in
      // handleAmountChange. Re-signs the foreign amount when entering a foreign
      // currency, so the behaviour matches account-currency entry.
      // `effectiveCategories`, not `categories`: on a joint account the picker
      // offers the OWNER's list, so the caller's own list cannot resolve the id
      // and the income/expense sign was never applied there.
      const category = effectiveCategories.find(c => c.id === categoryId);
      if (category && mode === 'normal') {
        resignActiveAmount(category);
      }
    } else {
      // Custom value being typed - don't create yet, just track the name
      // Category will be created when user clicks "Create" option
      setSelectedCategoryId('');
      setValue('categoryId', '', { shouldDirty: true, shouldValidate: true });
    }
  };

  // The category whose income/expense flag drives the amount sign: the selected
  // category in normal mode, the first split's category in split mode (none
  // when that line is a transfer line, `splitTotalSigningCategoryId`).
  const activeSigningCategory = (): Category | undefined => {
    if (mode === 'split') {
      const signingId = splitTotalSigningCategoryId(splits);
      return signingId ? effectiveCategories.find((c) => c.id === signingId) : undefined;
    }
    return selectedCategoryId
      ? effectiveCategories.find((c) => c.id === selectedCategoryId)
      : undefined;
  };

  // Handle amount change - adjust sign based on selected category
  // Only auto-adjust when the absolute value changes, not when user explicitly changes sign
  const handleAmountChange = (value: number | undefined) => {
    if (value === undefined || value === 0) {
      setValue('amount', value ?? 0, { shouldDirty: true, shouldValidate: true });
      return;
    }
    const category = mode === 'normal' ? activeSigningCategory() : undefined;
    setValue('amount', signAmountByCategory(value, watchedAmount, category), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  // Handle split total amount change - same pattern as handleAmountChange
  // Auto-adjust sign based on first split's category, but respect explicit sign changes
  const handleSplitTotalChange = (value: number | undefined) => {
    if (value === undefined || value === 0) {
      setValue('amount', value ?? 0, { shouldDirty: true, shouldValidate: true });
      return;
    }
    const signingId = splitTotalSigningCategoryId(splits);
    const category = signingId ? categories.find((c) => c.id === signingId) : undefined;
    setValue('amount', signAmountByCategory(value, watchedAmount, category), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  // ── Foreign-currency entry helpers ──────────────────────────────────────
  //
  // When a foreign currency is chosen, the Amount input edits the foreign total
  // (`foreignAmount`); the account-currency `amount` is derived from it and the
  // fetched rate. When the account has a foreign-transaction fee configured, that
  // fee is folded into the amount (no split is created):
  //   base = round(foreignAmount x rate)
  //   fee  = -round(|base| x feePercent / 100)
  //   amount = base + fee

  // The converted account-currency base shown in the FX panel (before fee), the
  // fee itself, and the resulting total charged to the account, all at the
  // account currency's money precision (four for fiat, a coin's eight).
  const accountMoneyDecimals = moneyDecimalsForCurrency(accountCurrency);
  // A posted amount can be known even though zero foreign units give no
  // implied rate. Keep that total on an edit while the FX inputs are unchanged.
  const keepPinnedTotal =
    isForeign &&
    transaction != null &&
    transaction.exchangeRate === null &&
    fxRate === null &&
    transaction.originalCurrencyCode === entryCurrency &&
    transaction.originalAmount != null &&
    Number(transaction.originalAmount) === 0 &&
    foreignAmount === 0 &&
    transaction.currencyCode === accountCurrency &&
    transaction.accountId === watchedAccountId &&
    Number(transaction.amount) === watchedAmount;
  const convertedBase =
    isForeign && foreignAmount !== undefined && fxRate != null
      ? roundMoney(foreignAmount * fxRate, accountMoneyDecimals)
      : undefined;
  const fxFeePercent = selectedAccount?.fxFeePercent ?? undefined;
  const fxFeeApplies =
    isForeign && convertedBase !== undefined && !!fxFeePercent && fxFeePercent > 0;
  const fxFeeAmount = fxFeeApplies
    ? -roundMoney(
        (Math.abs(convertedBase as number) * (fxFeePercent as number)) / 100,
        accountMoneyDecimals,
      )
    : 0;
  const fxTotal =
    convertedBase !== undefined
      ? roundMoney(convertedBase + fxFeeAmount, accountMoneyDecimals)
      : undefined;

  // Recompute the account-currency `amount` from the foreign amount and rate.
  // The bank's foreign-transaction fee (when the account has one) is folded into
  // the amount; no split is created. `overrideBase` forces the converted base
  // (used when the user edits the converted-base field directly).
  const recomputeFx = (
    fAmount: number | undefined,
    rate: number | null,
    overrideBase?: number,
  ) => {
    if (fAmount === undefined || rate == null) return;
    const base =
      overrideBase !== undefined ? overrideBase : roundMoney(fAmount * rate, accountMoneyDecimals);
    const feePercent = selectedAccount?.fxFeePercent;
    const fee =
      feePercent && feePercent > 0
        ? -roundMoney((Math.abs(base) * feePercent) / 100, accountMoneyDecimals)
        : 0;
    setValue('amount', roundMoney(base + fee, accountMoneyDecimals), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  // Amount input change while entering in a foreign currency. The foreign amount
  // is signed by the active category exactly as the account-currency input does
  // (income positive, expense negative, explicit sign toggle preserved), then
  // the converted account-currency amount is derived from it.
  const handleForeignAmountChange = (value: number | undefined) => {
    if (value === undefined || value === 0) {
      setForeignAmount(value);
      recomputeFx(value, fxRate);
      return;
    }
    const category = mode === 'transfer' ? undefined : activeSigningCategory();
    const signed = signAmountByCategory(value, foreignAmount, category);
    setForeignAmount(signed);
    recomputeFx(signed, fxRate);
  };

  // Re-sign the amount already entered when the category changes, so choosing an
  // expense category flips it negative (income positive). Operates on the
  // foreign amount when entering a foreign currency (and re-derives the
  // converted amount), otherwise on the account-currency amount. Mirrors the
  // sign adjustment the account-currency flow applies on category change.
  const resignActiveAmount = (category: Category) => {
    if (category.effectiveAutoSign === false) return;
    if (isForeign) {
      if (foreignAmount === undefined || foreignAmount === 0) return;
      const signed = signByCategoryType(category, foreignAmount);
      if (signed !== foreignAmount) {
        setForeignAmount(signed);
        recomputeFx(signed, fxRate);
      }
      return;
    }
    if (watchedAmount === undefined || watchedAmount === 0) return;
    const signed = signByCategoryType(category, watchedAmount);
    if (signed !== watchedAmount) {
      setValue('amount', signed, { shouldDirty: true, shouldValidate: true });
    }
  };

  // A payee without a default category fills an empty Category field with the
  // category it was last used with (#2615), on a new ordinary entry in the
  // reader's own account. The reply is adopted only while the form still holds
  // that payee and no category, so it never replaces one the reader chose; the
  // reader can change it like any other.
  const offersLastUsedCategory = !transaction && !selectedIsJoint && mode === 'normal';
  const fillLastUsedCategory = useLastUsedPayeeCategory((payeeId, categoryId) => {
    if (!offersLastUsedCategory) return;
    if (getValues('payeeId') !== payeeId || getValues('categoryId')) return;
    const category = categories.find((c) => c.id === categoryId);
    if (!category) return;
    setSelectedCategoryId(categoryId);
    if (payeeId === newEntryPayee?.id) setPresetPayeeCategoryId(categoryId);
    setValue('categoryId', categoryId, { shouldDirty: true });
    categoryWasAutoSetRef.current = false;
    resignActiveAmount(category);
  });
  // A payee the form opened with (a register filtered by payee) asks once the
  // categories it would be looked up in have loaded.
  const presetPayeeId =
    newEntryPayee && !payeeCategoryId && !defaultCategoryId ? newEntryPayee.id : null;
  const categoriesLoaded = categories.length > 0;
  useEffect(() => {
    if (presetPayeeId && categoriesLoaded) fillLastUsedCategory(presetPayeeId);
  }, [presetPayeeId, categoriesLoaded, fillLastUsedCategory]);

  // User edited the converted account-currency total (fee included) directly ->
  // back the fee out to the pre-fee base, derive the rate (10 dp) so it
  // round-trips, mark the rate overridden, and recompute.
  const handleConvertedTotalOverride = (total: number | undefined) => {
    if (total === undefined || !foreignAmount) return;
    // A total equal to the one the fetched rate already produces is the field
    // handing back what it was displaying, not an override. Deriving from it
    // would replace the fetched 10dp rate with one reverse-engineered from a
    // cents-rounded total and pin it against the date. Mirrors the same guard
    // in PostTransactionDialog's `handleConvertedTotalChange`.
    if (fxTotal !== undefined && total === fxTotal) return;
    const feePercent = selectedAccount?.fxFeePercent;
    let base = total;
    if (feePercent && feePercent > 0) {
      // total = base - |base| * p; solve for base by its (matching) sign.
      const p = feePercent / 100;
      // At the account currency's places: a coin's own, cents for fiat.
      base = roundToEntryPlaces(total >= 0 ? total / (1 - p) : total / (1 + p), accountCurrency);
    }
    const newRate = roundToDecimals(base / foreignAmount, 10);
    rateOverriddenRef.current = true;
    setFxRate(newRate);
    recomputeFx(foreignAmount, newRate, base);
  };

  // The entry currency is the account's own (or, with no account, the default),
  // so the figure is in the Amount field. Not `!isForeign`: that is also true of
  // a transfer, whose Amount holds the converted figure, never the typed one.
  const entryShownInAmount =
    !!entryCurrency && entryCurrency.toUpperCase() === accountCurrency.toUpperCase();

  // Currency picker selection. '' (or the account currency) resets to an
  // ordinary account-currency transaction, clearing the FX fields.
  const handleEntryCurrencyChange = (code: string) => {
    rateOverriddenRef.current = false;
    setFxRateLookupFailed(false);
    sharedFigureCurrencyRef.current = '';
    if (!code || code.toUpperCase() === accountCurrency.toUpperCase()) {
      if (sharedEntryId) sharedFigureCurrencyRef.current = accountCurrency;
      setEntryCurrency('');
      setForeignAmount(undefined);
      setFxRate(null);
      return;
    }
    setEntryCurrency(code);
    // Seed the foreign amount from whatever is currently in the amount field so
    // the converted base has something to compute from before the user types.
    // A draft's figure shown in that field is the one being edited, so what
    // the field holds, a cleared one included, wins over what the draft arrived
    // with.
    if (entryShownInAmount || (foreignAmount === undefined && watchedAmount)) {
      setForeignAmount(watchedAmount);
    }
    // The rate-fetch effect fires on the entryCurrency change.
  };

  // An account whose currency is the one the amount was typed in (a draft that
  // arrived with a foreign figure and no account yet) makes it an ordinary
  // entry: the typed figure becomes the amount, not a foreign entry that
  // would leave the amount empty. Until now such a figure may have been shown,
  // and edited, in the Amount field (the default currency is its own), so what
  // that field holds is the figure, whichever currency the account turns out
  // to be in.
  const handleAccountChange = (accountId: string) => {
    const account = accounts.find((a) => a.id === accountId);
    const figureCurrency = sharedFigureCurrencyRef.current;
    if (
      account &&
      !entryCurrency &&
      figureCurrency &&
      account.currencyCode.toUpperCase() !== figureCurrency.toUpperCase()
    ) {
      sharedFigureCurrencyRef.current = '';
      setEntryCurrency(figureCurrency);
      setForeignAmount(watchedAmount);
      return;
    }
    // A rate, fetched or typed, belongs to its pair of currencies: kept for an
    // account in another one it would save this account's amount at that rate.
    // Without it the effect below looks the new pair up, and a save waits.
    if (
      account &&
      entryCurrency &&
      account.currencyCode.toUpperCase() !== accountCurrency.toUpperCase()
    ) {
      rateOverriddenRef.current = false;
      setFxRate(null);
      setFxRateLookupFailed(false);
    }
    if (!account || !entryCurrency || foreignAmount === undefined) return;
    const typedAmount = entryShownInAmount ? (watchedAmount ?? foreignAmount) : foreignAmount;
    if (account.currencyCode.toUpperCase() !== entryCurrency.toUpperCase()) {
      setForeignAmount(typedAmount);
      return;
    }
    rateOverriddenRef.current = false;
    if (sharedEntryId) sharedFigureCurrencyRef.current = entryCurrency;
    setEntryCurrency('');
    setFxRate(null);
    setFxRateLookupFailed(false);
    setValue('amount', typedAmount, { shouldDirty: true, shouldValidate: true });
    setForeignAmount(undefined);
  };

  // Fetch the rate for (entryCurrency -> account currency) on the transaction
  // date, debounced. Skipped while the rate is user-overridden so a date tweak
  // does not discard the bank's stored rate.
  useEffect(() => {
    if (!isForeign || rateOverriddenRef.current || !watchedDate) return;
    let cancelled = false;
    const handle = setTimeout(() => {
      setFxRateLoading(true);
      exchangeRatesApi
        .getRateForDate(entryCurrency, accountCurrency, watchedDate)
        .then((rate) => {
          if (cancelled) return;
          setFxRate(rate);
          // The server answered: a null here really does mean no rate exists
          // for this pair and date, so the warning below is a fact.
          setFxRateLookupFailed(false);
          setFxRateLoading(false);
          recomputeFx(foreignAmount, rate);
        })
        .catch(() => {
          if (cancelled) return;
          // The request itself failed (offline, throttled, timed out). That is
          // not evidence about the rate, so the panel goes blank rather than
          // claiming none exists -- the user can still type the converted
          // total, which derives a rate.
          setFxRate(null);
          setFxRateLookupFailed(true);
          setFxRateLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
    // recomputeFx/foreignAmount are intentionally read fresh inside the callback;
    // amount edits recompute synchronously via handleForeignAmountChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isForeign, entryCurrency, accountCurrency, watchedDate]);

  // Create a category from text typed into any of this form's category
  // pickers -- the Category field, and each split line's own picker. Returns
  // the created category so a split line can assign it to the row that asked;
  // null means nothing was created (blank input, the request failed, or the
  // account moved out from under it).
  //
  // A joint row belongs to the sharing owner and may only carry the OWNER's
  // category ids, so on a joint account this creates on the owner's ledger
  // through the capability-gated endpoint -- `categoriesApi.create` writes to
  // the CALLER's, which put an id the owner does not own on the form. Parents
  // are matched against whichever list the pickers are showing, so a
  // `Parent: Child` typed on a joint account reuses the owner's parent.
  const createCategoryFromTypedName = async (
    name: string,
    holder: CategoryHolder = 'category',
  ): Promise<Category | null> => {
    // The request's own account, kept beside its response: which ledger the
    // create lands on is decided here, and nothing later may read it off a
    // selection that has since moved.
    const originAccountId = watchedAccountId;
    const jointAccountId = selectedIsJoint ? originAccountId : undefined;
    try {
      // Typed on a transfer, the new category is a Transfer one; elsewhere
      // the server's Income or Expense default (INV-CATEGORY-001).
      const result = await createCategoryFromInput(name, effectiveCategories, {
        ...(jointAccountId ? { jointAccountId } : {}),
        ...(holder === 'transfer' ? { type: 'transfer' as const } : {}),
      });
      if (!result) return null;
      if (jointAccountId) {
        setJointRef(prev =>
          prev?.accountId === jointAccountId
            ? {
                ...prev,
                data: {
                  ...prev.data,
                  categories: [
                    ...prev.data.categories,
                    ...result.created.map(c => ({
                      id: c.id,
                      name: c.name,
                      parentId: c.parentId,
                      icon: c.icon,
                      color: c.color,
                      categoryType: c.categoryType,
                      isSystem: c.isSystem,
                    })),
                  ],
                },
              }
            : prev,
        );
      } else {
        setCategories(prev => [...prev, ...result.created]);
      }
      toast.success(t('form.toasts.categoryCreated', { name: result.displayName }));
      // The category exists either way and is recorded on its own ledger's
      // list above -- but only the account that asked may adopt the id. A
      // create that lands after the user picked another account would put an
      // id from one ledger onto a row in another.
      if (getValues('accountId') !== originAccountId) return null;
      return result.category;
    } catch (error) {
      logger.error('Failed to create category:', error);
      toast.error(getErrorMessage(error, t('form.toasts.categoryCreateFailed')));
      return null;
    }
  };

  // Handle creating a new category - called when user clicks "Create" in dropdown
  // Supports "Parent: Child" format to create subcategories
  // On a joint account the option is offered only when the owner granted the
  // delegation's categories-can-create capability (the same flag the server
  // re-checks on the owner-ledger endpoint); withholding the creator is what
  // removes "+ Create" from every one of this form's category pickers at once.
  // While the reference data is still loading the flag is unknown, so the
  // option stays out rather than being offered and then refused.
  //
  // "Not joint" is also the shape of "the account list has not arrived yet",
  // and the two must not be confused: offering the creator while the selected
  // id is still unresolved flashed "+ Create" onto a joint account and pointed
  // it at the CALLER's ledger for as long as it took to find out. An unknown
  // answer withholds, exactly as a refused one does.
  const categoryCreationAllowed = selectedIsJoint
    ? !!jointRefData?.categoriesCanCreate
    : !watchedAccountId || !!selectedAccount;
  const jointSafeCategoryCreator = categoryCreationAllowed
    ? createCategoryFromTypedName
    : undefined;

  // Undefined when the capability is absent, for the reason above -- which is
  // what takes "+ Create" out of the Category field and the transfer form's,
  // exactly as it does out of the split lines.
  const categoryCreateHandler = (holder: CategoryHolder) =>
    jointSafeCategoryCreator
      ? async (name: string) => {
          const newCategory = await jointSafeCategoryCreator(name, holder);
          if (!newCategory) return;
          setSelectedCategoryId(newCategory.id);
          setValue('categoryId', newCategory.id, { shouldDirty: true, shouldValidate: true });
          categoryWasAutoSetRef.current = false;
        }
      : undefined;
  const handleCategoryCreate = categoryCreateHandler('category');
  const handleTransferCategoryCreate = categoryCreateHandler('transfer');

  // Created At override (only when editing and preference is enabled)
  const userTimezone = resolveTimezone(timezonePref);
  const { dateFormat, formatDate } = useDateFormat();
  const [createdAtValue, setCreatedAtValue] = useState(() => {
    if (!transaction?.createdAt) return '';
    return isoToDatetimeLocal(transaction.createdAt, userTimezone);
  });
  const [createdAtOriginal, setCreatedAtOriginal] = useState(() => {
    if (!transaction?.createdAt) return '';
    return isoToDatetimeLocal(transaction.createdAt, userTimezone);
  });
  const [createdAtDisplay, setCreatedAtDisplay] = useState(() => {
    if (!transaction?.createdAt) return '';
    return formatDatetimeLocal(isoToDatetimeLocal(transaction.createdAt, userTimezone), dateFormat, timeFormat);
  });

  // Recalculate if the timezone preference or date format loads/changes after
  // initial mount (the "info from previous render" pattern, not an effect)
  const createdAtKey = `${transaction?.createdAt ?? ''}|${userTimezone}|${dateFormat}|${timeFormat}`;
  const [createdAtFor, setCreatedAtFor] = useState(createdAtKey);
  if (createdAtFor !== createdAtKey) {
    setCreatedAtFor(createdAtKey);
    if (transaction?.createdAt) {
      const dtLocal = isoToDatetimeLocal(transaction.createdAt, userTimezone);
      setCreatedAtValue(dtLocal);
      setCreatedAtOriginal(dtLocal);
      setCreatedAtDisplay(formatDatetimeLocal(dtLocal, dateFormat, timeFormat));
    }
  }

  // Tag creation modal state
  const [showTagForm, setShowTagForm] = useState(false);

  const handleTagCreate = async (data: { name: string; color?: string; icon?: string }) => {
    const cleanedData = {
      ...data,
      color: data.color || undefined,
      icon: data.icon || undefined,
    };
    const newTag = await tagsApi.create(cleanedData);
    setTags(prev => [...prev, newTag]);
    setSelectedTagIds(prev => [...prev, newTag.id]);
    toast.success(t('form.toasts.tagCreated', { name: newTag.name }));
    setShowTagForm(false);
  };

  // Holds the validated form data while the user confirms editing a reconciled
  // transaction; null when no such confirmation is pending.
  const [reconciledConfirmData, setReconciledConfirmData] =
    useState<TransactionFormData | null>(null);
  // Likewise while the user confirms converting a transfer whose other leg was
  // already cleared or reconciled.
  const [counterpartConfirmData, setCounterpartConfirmData] =
    useState<TransactionFormData | null>(null);
  // A save whose split lines leave part of the total unassigned, held while
  // the user chooses what to do with the difference (issue #3119).
  const [unbalancedSplit, setUnbalancedSplit] = useState<{
    data: TransactionFormData;
    then?: AfterCreate;
    splitsTotal: number;
    remaining: number;
  } | null>(null);

  // Upload any files staged in the New Transaction window to the freshly
  // created transaction. The transaction already exists at this point, so a
  // failed upload is reported but never rolls back the save.
  const uploadStagedAttachments = async (newTransactionId: string) => {
    if (stagedAttachments.length === 0) return;
    let failed = 0;
    for (const { file, original } of stagedAttachments) {
      try {
        // Both halves of a scan pair go in ONE request: the server writes them
        // in one transaction, so uploading the original separately would leave
        // a window where the pair is half stored.
        await attachmentsApi.upload({ transactionId: newTransactionId }, file, original);
      } catch (error) {
        failed += 1;
        logger.error('Failed to upload staged attachment:', error);
      }
    }
    if (failed > 0) {
      toast.error(t('form.toasts.attachmentsUploadFailed', { count: failed }));
    }
  };

  const modeLabel = t(mode === 'transfer' ? 'form.modeLabel.transfer' : 'form.modeLabel.transaction');
  const canCreateShared = !transaction && !!onShareAfterCreate && !actingAsDelegate &&
    !!userId && selectedAccount?.userId === userId && !selectedIsJoint &&
    isSharedPaymentAccount(selectedAccount) && mode !== 'transfer' &&
    watchedStatus !== TransactionStatus.VOID && watchedStatus !== TransactionStatus.RECONCILED &&
    watchedAmount !== undefined && watchedAmount !== 0 &&
    (mode !== 'split' || splits.every((split) => split.splitType === 'category'));
  // Saving an existing row in the other family of modes converts it in place
  // (issue #1937): the button says so, and the submit takes the conversion route.
  const isConversion = !!transaction && (mode === 'transfer') !== !!transaction.isTransfer;
  // The two behaviours the create button can carry. Order is fixed: 'close'
  // first, because it is what the button did before this choice existed.
  const submitOptions = [
    {
      id: 'close',
      label: t('form.submitCreate', { mode: modeLabel }),
      description: t('form.submitCreateDescription'),
    },
    ...(canCreateAnother ? [{
      id: 'new',
      label: t('form.submitCreateAndNew', { mode: modeLabel }),
      description: t('form.submitCreateAndNewDescription'),
    }] : []),
    ...(canCreateShared ? [{ id: 'shared', label: sharedT('saveAndShare'), description: sharedT('saveAndShareHelp') }] : []),
  ];

  /**
   * Hand back to the host after a successful *create*. With "Create & New"
   * selected the form restarts in place (the wrapper remounts it, pre-filled
   * with this account and the date just used) and the modal stays open;
   * otherwise this is the ordinary `onSuccess` that closes it.
   */
  const finishAfterCreate = (accountId: string, created: Transaction, then?: AfterCreate) => {
    if (then === 'addWarranty' && onAddWarrantyAfterCreate) {
      onAddWarrantyAfterCreate(created);
      return;
    }
    if (canCreateShared && shareAfterCreate) {
      onShareAfterCreate?.(created);
      return;
    }
    if (canCreateAnother && submitMode === 'new') {
      onCreateAnother?.(accountId);
      return;
    }
    onSuccess?.();
  };

  // The split lines' money precision (four for fiat, a coin's eight).
  const splitMoneyDecimals = moneyDecimalsForCurrency(watchedCurrencyCode || defaultCurrency);
  // `splitsOverride` is the lines a choice in the unassigned-amount dialog just
  // produced, which the `splits` state of this render does not hold yet.
  const performSubmit = async (
    data: TransactionFormData,
    then?: AfterCreate,
    splitsOverride?: SplitRow[],
  ) => {
    // Joint accounts: a free-text payee would auto-create on the OWNER's
    // ledger, which needs the delegation's payees-can-create capability. The
    // server enforces this too; refusing here keeps the form's state intact.
    if (
      selectedIsJoint &&
      mode !== 'transfer' &&
      !data.payeeId &&
      data.payeeName?.trim() &&
      !jointRefData?.payeesCanCreate
    ) {
      toast.error(t('form.toasts.jointPayeeCreateNotGranted'));
      return;
    }
    // A joint row carries the OWNER's payee and category. An own transaction
    // being moved into the joint account (issue #2954) still holds the
    // caller's ids, which the owner's ledger refuses; ask for the pick again
    // rather than sending them. Only for that move: a row already on the
    // owner's ledger keeps what it has, even a payee the owner has since
    // deactivated (absent from the lists).
    const movingOntoOwnersLedger =
      !!transaction && !!selectedAccount && transaction.userId !== selectedAccount.userId;
    // Tags are personal and the picker is hidden on a joint account, so a
    // tagged row being moved would only meet the server's refusal with no way
    // to act on it here: say where the tags are removed instead.
    if (selectedIsJoint && movingOntoOwnersLedger && selectedTagIds.length > 0) {
      toast.error(t('form.toasts.jointMoveHasTags'));
      return;
    }
    // An id from the caller's OWN lists is never the owner's, so it is refused
    // even before the owner's lists arrive; once they have, an id they do not
    // carry is refused too.
    const notOwners = (id: string | null | undefined, own: { id: string }[], owners?: { id: string }[]) =>
      !!id && (own.some((item) => item.id === id) || (!!owners && !owners.some((item) => item.id === id)));
    if (
      selectedIsJoint &&
      movingOntoOwnersLedger &&
      mode === 'normal' &&
      (notOwners(data.payeeId, payees, jointRefData?.payees) ||
        notOwners(data.categoryId, categories, jointRefData?.categories))
    ) {
      toast.error(t('form.toasts.jointReferenceDataNotOwners'));
      return;
    }
    setIsLoading(true);
    try {
      // Handle transfer mode
      if (mode === 'transfer') {
        if (!transferToAccountId) {
          toast.error(t('form.toasts.destinationRequired'));
          setIsLoading(false);
          return;
        }
        if (transferToAccountId === data.accountId) {
          toast.error(t('form.toasts.sameAccount'));
          setIsLoading(false);
          return;
        }
        if (data.amount === undefined || data.amount === null || data.amount < 0) {
          toast.error(t('form.toasts.negativeTransfer'));
          setIsLoading(false);
          return;
        }

        // Get the destination account's currency
        const toAccount = accounts.find(a => a.id === transferToAccountId);
        const toCurrencyCode = toAccount?.currencyCode || data.currencyCode;

        const transferData: any = {
          fromAccountId: data.accountId,
          toAccountId: transferToAccountId,
          transactionDate: data.transactionDate,
          amount: Math.abs(data.amount),
          fromCurrencyCode: data.currencyCode,
          toCurrencyCode: toCurrencyCode,
          description: data.description ?? null,
          referenceNumber: data.referenceNumber ?? null,
          status: data.status,
          payeeId: transferPayeeId || null,
          payeeName: transferPayeeName || null,
          // Optional category: lets the transfer surface in the monthly category
          // breakdown without counting as income/expense. null clears it on edit.
          categoryId: data.categoryId || null,
          tagIds: selectedTagIds.length > 0 ? selectedTagIds : [],
        };

        // Include target amount for cross-currency transfers
        if (crossCurrencyInfo && transferTargetAmount !== undefined && transferTargetAmount > 0) {
          transferData.toAmount = transferTargetAmount;
        }

        if (transaction?.isTransfer) {
          if (showCreatedAt && createdAtValue && createdAtValue !== createdAtOriginal) {
            transferData.createdAt = datetimeLocalToIso(createdAtValue, userTimezone);
          }
          await transactionsApi.updateTransfer(transaction.id, transferData);
          toast.success(t('form.toasts.transferUpdated'));
          onSuccess?.();
        } else if (transaction) {
          // An existing income, expense or split becomes one leg of this
          // transfer in place. Creating a transfer beside it would leave the
          // edited row standing and book the money twice (A26-H14), which is
          // why this is its own route rather than createTransfer.
          await transactionsApi.convertToTransfer(transaction.id, transferData);
          toast.success(t('form.toasts.convertedToTransfer'));
          onSuccess?.();
        } else {
          const transfer = await transactionsApi.createTransfer(transferData);
          toast.success(t('form.toasts.transferCreated'));
          rememberTransactionDate(LAST_TRANSACTION_DATE_KEY, data.transactionDate);
          // Attach staged files to the "from" leg (the account being edited).
          await uploadStagedAttachments(transfer.fromTransaction.id);
          finishAfterCreate(data.accountId, transfer.fromTransaction, then);
        }
        return;
      }

      // Prepare splits data. When editing a transaction that was previously a
      // split but is now saved in non-split mode, send an explicit empty array
      // so the backend clears the splits and converts it to a regular one.
      // (`undefined` means "leave splits untouched", which is wrong here.)
      const wasSplit = Boolean(transaction?.isSplit);
      const splitCurrencyCode = watchedCurrencyCode || defaultCurrency;
      const splitsData = isSplitMode
        ? toCreateSplitData(splitsOverride ?? splits, {
            // A cross-currency transfer line carries what arrived, when it
            // was stated against the account's current currency.
            transferTargetAmountOf: (split) =>
              receivedAmountToSend(split, accounts, splitCurrencyCode),
            // An investment line states its fees, taxes and income category.
            investmentCharges: true,
            editing: !!transaction,
          })
        : wasSplit
          ? []
          : undefined;

      // A Brokerage line that cannot be saved as it stands is named here, not
      // left to the server's refusal of the whole split.
      if (isSplitMode) {
        const refused = firstBrokerageLineProblem(
          splitsOverride ?? splits,
          accounts.find((a) => a.id === data.accountId),
        );
        if (refused) {
          toast.error(t(`splitEditor.brokerageProblems.${refused.problem}`, { number: refused.number }));
          setIsLoading(false);
          return;
        }
      }

      // Validate splits sum to amount if in split mode
      if (isSplitMode && splitsData) {
        // At the server's precision: it requires the lines to equal the parent
        // exactly at the currency's money precision (four for fiat, a coin's
        // eight), so a one-cent tolerance here let through a set the server
        // refuses and refused a stored four-decimal set.
        const splitsMoneyDecimals = moneyDecimalsForCurrency(splitCurrencyCode);
        const roundedSplitsTotal = sumMoney(splitsData.map((s) => s.amount), splitsMoneyDecimals);
        const roundedAmount = roundMoney(data.amount, splitsMoneyDecimals);
        if (roundedSplitsTotal !== roundedAmount) {
          toast.error(t('form.toasts.splitsNotEqual', { splitTotal: roundedSplitsTotal, txAmount: roundedAmount }));
          setIsLoading(false);
          return;
        }
      }

      // Foreign-currency entry: require a rate (fetched or user-overridden) so we
      // never persist a foreign transaction with a silent 1.0 conversion.
      if (isForeign && !keepPinnedTotal && (fxRate == null || foreignAmount === undefined)) {
        toast.error(t('form.toasts.fxRateRequired'));
        setIsLoading(false);
        return;
      }
      // A typed total of the opposite sign, or of zero, derives a rate no
      // currency pair can have; the server would refuse it by its field name.
      if (isForeign && fxRate != null && fxRate <= 0) {
        toast.error(t('form.toasts.fxTotalSignMismatch'));
        setIsLoading(false);
        return;
      }

      // FX fields flow onto the transaction. When editing away from a foreign
      // entry, send explicit nulls so the stored metadata is cleared.
      const fxFields = keepPinnedTotal ? {} : isForeign
        ? {
            originalAmount: foreignAmount,
            originalCurrencyCode: entryCurrency,
            exchangeRate: fxRate ?? undefined,
          }
        : transaction?.originalCurrencyCode
          ? { originalAmount: null, originalCurrencyCode: null }
          : {};

      const payload = {
        ...data,
        ...fxFields,
        splits: splitsData,
        tagIds: selectedTagIds.length > 0 ? selectedTagIds : [],
        // Clear categoryId for split transactions. For non-split transactions
        // send null (not '' or undefined) when the category was removed: an
        // empty string fails the backend's UUID validation (so the update is
        // rejected and the old category sticks), while undefined is dropped by
        // JSON.stringify (so the backend never learns the category was cleared).
        categoryId: isSplitMode ? undefined : (data.categoryId || null),
        // A cleared payee must be sent as null, not the empty string the
        // combobox yields: '' fails the backend's UUID validation (rejecting
        // the update so the old payee sticks). A typed custom payee keeps its
        // name with a null payeeId so the backend can link or create it.
        payeeId: data.payeeId || null,
        payeeName: data.payeeName || null,
        // Ensure cleared optional fields are sent as null (not undefined)
        // so the backend knows to clear them rather than ignoring the field
        description: data.description ?? null,
        referenceNumber: data.referenceNumber ?? null,
      };

      if (transaction) {
        // Include createdAt override if preference is enabled and value was changed
        const updatePayload: any = { ...payload };
        if (showCreatedAt && createdAtValue && createdAtValue !== createdAtOriginal) {
          updatePayload.createdAt = datetimeLocalToIso(createdAtValue, userTimezone);
        }
        if (transaction.isTransfer) {
          // A transfer leg becomes a transaction or a split in place: the
          // server removes the counterpart and applies this body to the row.
          await transactionsApi.convertToTransaction(transaction.id, updatePayload);
          toast.success(t('form.toasts.convertedToTransaction'));
        } else {
          await transactionsApi.update(transaction.id, updatePayload);
          toast.success(t('form.toasts.transactionUpdated'));
        }
        onSuccess?.();
      } else {
        const created = await transactionsApi.create({
          ...payload,
          ...(sharedEntryId ? { sharedEntryId } : {}),
        });
        toast.success(t('form.toasts.transactionCreated'));
        rememberTransactionDate(LAST_TRANSACTION_DATE_KEY, data.transactionDate);
        // Remember the entry currency so the next new transaction pre-selects it
        // ('' when the account currency was used, which clears the stickiness).
        rememberTransactionCurrency(isForeign ? entryCurrency : '');
        await uploadStagedAttachments(created.id);
        finishAfterCreate(data.accountId, created, then);
      }
    } catch (error) {
      logger.error('Submit error:', error);
      toast.error(getErrorMessage(error, t('form.toasts.saveFailed')));
    } finally {
      setIsLoading(false);
    }
  };

  // Editing a reconciled transaction's date or amount silently changes a record
  // that was matched against a statement, so confirm before saving. Edits that
  // leave the date and amount untouched (e.g. fixing a payee or category) don't
  // affect the reconciliation and save without a prompt. New/duplicated
  // transactions start UNRECONCILED, so this only gates genuine edits.
  const submitThen = async (
    data: TransactionFormData,
    then?: AfterCreate,
    splitsOverride?: SplitRow[],
  ) => {
    // Split lines that leave part of the total unassigned are a choice for the
    // user, asked before anything else (issue #3119). The server refuses such
    // a set, so nothing is saved until the lines add up.
    if (isSplitMode) {
      const { splitsTotal, remaining } = splitRemainder(
        splitsOverride ?? splits,
        data.amount,
        splitMoneyDecimals,
      );
      if (remaining !== 0) {
        setUnbalancedSplit({ data, then, splitsTotal, remaining });
        return;
      }
    }
    // Converting a transfer away deletes its other leg; one that was cleared or
    // reconciled is pointed out first. The strict lock's refusal is the server's.
    if (transaction?.isTransfer && mode !== 'transfer' && counterpartChecked(transaction)) {
      setCounterpartConfirmData(data);
      return;
    }
    await submitAfterCounterpartCheck(data, then, splitsOverride);
  };

  const submitAfterCounterpartCheck = async (
    data: TransactionFormData,
    then?: AfterCreate,
    splitsOverride?: SplitRow[],
  ) => {
    if (
      transaction?.status === TransactionStatus.RECONCILED &&
      reconciledEditAffectsReconciliation(transaction, data)
    ) {
      setReconciledConfirmData(data);
      return;
    }
    await performSubmit(data, then, splitsOverride);
  };

  // One argument only: react-hook-form passes the submit event second.
  const onSubmit = (data: TransactionFormData) => submitThen(data);

  /** Save, or a new transaction's save-then-Add-warranty: one at a time. */
  const guardedSubmit = (then: AfterCreate | undefined, event?: BaseSyntheticEvent) => {
    event?.preventDefault();
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    if (then === 'addWarranty') setIsSavingForWarranty(true);
    void handleSubmit((data) => submitThen(data, then))(event).finally(() => {
      submitInFlight.current = false;
      setIsSavingForWarranty(false);
    });
  };

  // An edit's Add leaves for the warranty through the host's own close; a new
  // transaction's saves it first, as the warranty links to the row it creates.
  const addWarranty = transaction
    ? onAddWarranty && (() => onAddWarranty(transaction))
    : onAddWarrantyAfterCreate && (() => guardedSubmit('addWarranty'));
  const showWarrantiesLine =
    !selectedIsJoint &&
    !actingAsDelegate &&
    // From the props, not `addWarranty`: that closes over the submit guard's ref.
    ((transaction ? onAddWarranty : onAddWarrantyAfterCreate) !== undefined ||
      (transaction !== undefined && rowHasWarranties(transaction)));

  const handleReconciledConfirm = async () => {
    const data = reconciledConfirmData;
    setReconciledConfirmData(null);
    if (data) await performSubmit(data);
  };

  // The unassigned-amount dialog's choice: change the total or the lines, show
  // the change in the form, then save through the same checks as any save.
  const handleUnbalancedSplitResolve = async (resolution: UnbalancedSplitResolution) => {
    const pending = unbalancedSplit;
    setUnbalancedSplit(null);
    if (!pending) return;
    if (resolution === 'changeTotal') {
      const amount = roundMoney(pending.splitsTotal, splitMoneyDecimals);
      setValue('amount', amount, { shouldDirty: true, shouldValidate: true });
      await submitThen({ ...pending.data, amount }, pending.then);
      return;
    }
    const next = distributeRemainderProportionally(
      splits,
      pending.remaining,
      splitLinePlaces(watchedCurrencyCode || defaultCurrency),
      splitMoneyDecimals,
    );
    setSplits(next);
    await submitThen(pending.data, pending.then, next);
  };
  // A line whose amount is tied to something else cannot take a share of the
  // difference: an investment line's to its trade, a cross-currency transfer
  // line's to what it delivers.
  const canDistributeUnassigned = splits.every(
    (split) =>
      split.splitType !== 'investment' &&
      !crossCurrencyTransferTarget(split, accounts, watchedCurrencyCode || defaultCurrency),
  );

  const handleCounterpartConfirm = async () => {
    const data = counterpartConfirmData;
    setCounterpartConfirmData(null);
    if (data) await submitAfterCounterpartCheck(data);
  };

  useFormSubmitRef(submitRef, handleSubmit, onSubmit);

  return {
    t,
    th,
    userId,
    shareAfterCreate,
    setShareAfterCreate,
    actingAsDelegate,
    hasUnsavedChanges,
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
    getValues,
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
    tagKeyFields,
    tagFieldsPending,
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
  };
}

export type TransactionFormModel = ReturnType<typeof useTransactionFormModel>;
