'use client';

import React, { useState, useMemo, useCallback, useRef, useLayoutEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Transaction, TransactionStatus, type StartingBalanceBasis, type StartingBalanceWithheld } from '@/types/transaction';
import {
  nextCycleStatus,
  RECONCILED_UNDO_WINDOW_SECONDS,
} from '@/lib/transaction-status-cycle';
import { CategoryBudgetStatus } from '@/types/budget';
import { transactionsApi } from '@/lib/transactions';
import { investmentsApi } from '@/lib/investments';
import { withRegisterRowFields } from '@/lib/register-row-fields';
import { getErrorMessage } from '@/lib/errors';
import { offerUnsplitForRefusal } from '@/store/unsplitCashLegStore';
import { linkedTransactionTargets, type LinkedTransactionTarget } from '@/lib/linked-transaction';
import { splitTransferParent } from '@/lib/split-transfer-leg';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ListTopToolbar, LIST_TOOLBAR_BUTTON_CLASS } from '@/components/ui/ListTopToolbar';
import { ColumnChooserMenu, type ColumnChooserItem } from '@/components/ui/ColumnChooserMenu';
import { useHiddenColumns } from '@/hooks/useHiddenColumns';
import { useColumnHeaderActions } from '@/hooks/useColumnHeaderActions';
import type { HideableColumn } from '@/lib/hidden-columns';
import { TransactionRow } from './TransactionRow';
import { registerDateColumnPadding } from './register-date-columns';
import {
  NO_FILTERED_COLUMNS,
  registerActionsPin,
  registerColumnClass,
  type RegisterColumnId,
  REGISTER_NARROW_INSET,
  REGISTER_PAYEE_CELL_FLOOR,
  REGISTER_TABLE_CONTAINER,
} from './register-columns';
import { TransactionActionSheet } from './TransactionActionSheet';
import { TransactionAttachmentsDialog } from './TransactionAttachmentsDialog';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useTableDensity } from '@/hooks/useTableDensity';
import { useDensityPreference, type DensityView } from '@/store/densityStore';
import { useCompactMobileDates } from '@/store/dateDisplayStore';
import { useRegisterPhoneCard } from '@/hooks/useRegisterPhoneCard';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useAuthStore } from '@/store/authStore';
import { EmptyState } from '@/components/ui/EmptyState';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { SortableHeader } from '@/components/ui/SortableHeader';
import {
  isSortedByDate,
  PHONE_CARD_OMITTED_SORT_FIELDS,
  TRANSACTION_SORT_FIELDS,
  type TransactionSort,
  type TransactionSortField,
} from '@/lib/transaction-sort';
import { PHONE_HEADER_CLASS } from '@/components/ui/Table';
import { balanceLabelKey, walkRunningBalances } from '@/lib/running-balance';
import {
  balanceColor,
  FIAT_MONEY_DECIMALS,
  gainLossColor,
  moneyDecimalsForCurrency,
  roundMoney,
  sumMoney,
} from '@/lib/format';
import { useCurrencyDecimalsVersion } from '@/hooks/useCurrencyDecimalsVersion';
import { DocumentArrowDownIcon, ListBulletIcon } from '@heroicons/react/24/outline';
import { useUiStyle } from '@/hooks/useUiStyle';
import { registerGroupsByDate, registerSplitsAmount } from '@/lib/ui-styles';
import {
  balanceByDate,
  hasNewerPage,
  netByDate,
  pageReportingCurrency,
  pageTotals,
  registerGroupLabel,
  type RegisterFigure,
} from './register-style-data';
import { PebbleRegister } from './variants/PebbleRegister';
import { MoneyRegisterHead, moneyRegisterColumnCount } from './variants/MoneyRegisterHead';
import { MoneyRegisterRow } from './variants/MoneyRegisterRow';
import { MoneyRegisterViewToggle } from './variants/MoneyRegisterViewToggle';
import { moneyShowsAllDetails } from './variants/money-register';
import { newEntryAtBottom, type MoneyInlineColumns } from './variants/inline-entry';
import { useHeadColumnWidths } from './variants/useHeadColumnWidths';
import { CompactDatesToggle, RegisterHeader } from './register-header';
import { DayClosingBalance } from './variants/DayClosingBalance';
import { isProvisionalAmount } from '@/lib/provisional-amount';
import { canLinkSharedExpense } from '@/lib/shared-link';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { FolioRegisterFoot } from './variants/FolioRegisterFoot';
import { FolioDayRow } from './variants/FolioDayRow';
import { useIsLgUp, useIsMobile } from '@/hooks/useIsMobile';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { toastTransactionsDeleted } from './deleted-toast';
import { useRegisterFit } from './useRegisterFit';
import {
  mergeScheduledRows,
  projectScheduledBalances,
  type ScheduledRegisterRow,
} from '@/lib/scheduled-register-rows';
import type { AppliedForecastOccurrence } from '@/types/banking-detail';

// Withheld is only honest with the way back beside it.
const BALANCE_WITHHELD_HINTS = {
  sort: 'list.sort.balanceHiddenHint',
  currencies: 'list.sort.balanceCurrenciesHint',
} as const satisfies Record<StartingBalanceWithheld, string>;

interface TransactionListProps {
  transactions: Transaction[];
  /**
   * Scheduled occurrences drawn among this page's rows as projected rows, in
   * time order (issue #3131). They are not transactions: no selection, no
   * status, no totals; a click hands the row to `onScheduledRowClick`.
   */
  scheduledRows?: ReadonlyArray<ScheduledRegisterRow>;
  /**
   * Every occurrence the account's balance forecast applied, listed on this
   * page or not: the running balance projects them all, so every page's
   * balances match the Balance History chart.
   */
  scheduledOccurrences?: ReadonlyArray<AppliedForecastOccurrence>;
  /**
   * The forecast's balance series, whose figures a page with no posted rows
   * (and so no seed) gives its scheduled rows.
   */
  scheduledForecastPoints?: ReadonlyArray<{ date: string; balance: number }>;
  onScheduledRowClick?: (row: ScheduledRegisterRow) => void;
  onEdit?: (transaction: Transaction) => void;
  onDuplicate?: (transaction: Transaction) => void;
  /**
   * "Split With People": offered on the rows a shared expense can be linked
   * to (`canLinkSharedExpense`). Leave it off and no row offers it.
   */
  onShareExpense?: (transaction: Transaction) => void;
  onScheduleRecurring?: (transaction: Transaction) => void;
  /**
   * Confirm a provisional (estimated) amount as it stands. The caller owns
   * the request and the refresh; the list offers the action only on a
   * provisional row the reader owns (never a joint account's row, which the
   * endpoint refuses), in the action sheet, the desktop row's inline buttons
   * and the Pebble inspector. Omitted: no surface offers it.
   */
  onConfirmAmount?: (transaction: Transaction) => void;
  /**
   * Notification that the row has **already been deleted** -- this list owns the
   * confirmation, the `transactionsApi.delete`/`deleteTransfer` call and the
   * toast, and calls this afterwards with the id it removed. It is not a request
   * to perform the delete: a handler that deletes again issues a second request
   * for a row that no longer exists, so the user gets the success toast and a
   * "not found" error side by side (issue #1192). Past tense is the whole
   * contract -- reach for `onRefresh` to reload, and this only when the caller
   * needs the id (an optimistic removal, a counterpart to drop).
   */
  onDeleted?: (id: string) => void;
  onRefresh?: () => void;
  onTransactionUpdate?: (transaction: Transaction) => void;
  onPayeeClick?: (payeeId: string) => void;
  /** Go to a transfer's other side: its label in a row, and the action sheet's entry. */
  onTransferClick?: (linkedAccountId: string, linkedTransactionId: string) => void;
  /**
   * Go to a row in its account's register: the action sheet's entry, for a page
   * that shows this list outside the register. Omitted: not offered.
   */
  onGoToRegister?: (transaction: Transaction) => void;
  /**
   * The accounts `onTransferClick` can open; a transfer whose other side is in
   * any other account offers no way there. Omitted: not known, so every one is.
   */
  openableAccountIds?: ReadonlySet<string>;
  onCategoryClick?: (categoryId: string) => void;
  onTagClick?: (tagId: string) => void;
  onDateFilterClick?: (date: string) => void;
  onAccountFilterClick?: (accountId: string) => void;
  onPayeeFilterClick?: (payeeId: string) => void;
  onExport?: () => void;
  isExporting?: boolean;
  startingBalance?: number;
  /**
   * Why there is no running balance, where there would otherwise have been
   * one. The server sets it; the register turns it into one line of copy, so
   * a reader who has just sorted by payee, or whose filter matches several
   * currencies, is told how to get the column back rather than left wondering
   * where it went. Absent means there is nothing to say -- an all-accounts
   * register never had a balance to withhold.
   */
  startingBalanceWithheld?: StartingBalanceWithheld;
  /** Whether that balance is an account's, or the total of the filtered rows. */
  startingBalanceBasis?: StartingBalanceBasis;
  /**
   * The column the register is sorted by, where the surface offers sorting.
   * Undefined draws today's plain headers and takes the server's own order,
   * which is what every surface but the Transactions page does.
   */
  sort?: TransactionSort;
  /**
   * The order the rows on screen were actually fetched in, which is not the
   * order the headers show while a reload is in flight. A click changes `sort`
   * at once -- the header has to answer the press -- but `transactions` and
   * `startingBalance` still belong to the previous request for a debounce plus
   * a round trip. Every figure derived from the rows reads this one instead,
   * because a walk that reverses the old page under the new direction prints a
   * balance column that was never true of any state of the ledger.
   */
  rowsSort?: TransactionSort;
  onSortChange?: (field: TransactionSortField) => void;
  isSingleAccountView?: boolean;
  /**
   * The columns the rows are filtered by (`filteredRegisterColumns`), which
   * stay on screen in a narrow register. The rows are memoised on it.
   */
  filteredColumns?: ReadonlySet<RegisterColumnId>;
  currentPage?: number;
  totalPages?: number;
  totalItems?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  selectionMode?: boolean;
  selectedIds?: Set<string>;
  selectAllMatching?: boolean;
  excludedIds?: Set<string>;
  onToggleSelection?: (id: string) => void;
  onToggleAllOnPage?: () => void;
  isAllOnPageSelected?: boolean;
  categoryColorMap?: Map<string, string | null>;
  /** Inherited-aware icon per category id; see buildCategoryIconMap. */
  categoryIconMap?: Map<string, string | null>;
  categoryLabelMap?: Map<string, string>;
  budgetStatusMap?: Record<string, CategoryBudgetStatus>;
  /**
   * Which surface's remembered row density this list reads. Six places render
   * this component and each remembers its own level, so a caller that is not
   * the transactions register must say so -- `density-preference.guard.test.ts`
   * fails on one that does not.
   */
  densityView?: DensityView;
  /**
   * The Table / Calendar switch for the screen this register is the table half
   * of, rendered in the top toolbar between the density button and the pager.
   * Absent on a screen that offers no calendar.
   */
  viewToggle?: React.ReactNode;
  /** Start or leave picking rows for a bulk change; the toolbar offers it. */
  onToggleSelectionMode?: () => void;
  /** Shown in place of "No transactions" when it is the filters that match none. */
  emptyState?: React.ReactNode;
  showToolbar?: boolean;
  /** Transaction id to flash and scroll to (e.g. arriving from a deep link). */
  highlightTransactionId?: string | null;
  /**
   * The row open in the form docked beside the register (the Money style's
   * Transaction Form mode), drawn as the current row for as long as the form
   * shows it.
   */
  activeTransactionId?: string | null;
  /**
   * Adds foreign-currency columns (paid currency, paid amount, fee paid) for
   * the account-detail Foreign Currency Transaction Fees section.
   */
  showFxColumns?: boolean;
  /**
   * Joint accounts: effective write permissions per shared account id. Rows
   * in a listed account hide the edit/delete affordances the grant does not
   * cover; rows in unlisted accounts (the caller's own) are unaffected.
   */
  jointPermissionsByAccount?: Map<
    string,
    { canCreate: boolean; canEdit: boolean; canDelete: boolean }
  >;
  /**
   * The Money style draws its "Transaction Form" toggle beside Top Line Only /
   * All Details. Only the Transactions page sets it: it is the one page that
   * enters a transaction in the register or a docked form
   * (docs/specs/money-transaction-entry.md).
   */
  moneyEntryToggle?: boolean;
  /**
   * Runs a switch of the entry toggle once an open entry's unsaved changes
   * are saved or discarded; the switch moves the entry between the docked
   * form and the register.
   */
  guardEntryModeChange?: (change: () => void) => void;
  /**
   * The Money style's Inline entry: the row being entered or edited, drawn by
   * the host (a `money-inline` transaction form) under the register's own
   * columns. `rowId` is the row it replaces, or `null` for a new entry, which
   * sits where a row dated today sorts. Drawn only by the Money register.
   */
  inlineEntry?: {
    rowId: string | null;
    /** The block, drawn inside one full-width cell of its own row. */
    render: (columns: MoneyInlineColumns) => React.ReactNode;
  };
}

const NO_DAY_NET: ReadonlyMap<string, RegisterFigure> = new Map();

const NO_SCHEDULED_ROWS: ReadonlyArray<ScheduledRegisterRow> = [];
const NO_SCHEDULED_OCCURRENCES: ReadonlyArray<AppliedForecastOccurrence> = [];
// The Money style's fixed columns: nothing hidden, nothing hideable.
const NO_HIDDEN_COLUMNS: ReadonlySet<HideableColumn<'transactions'>> = new Set();
const NO_HIDEABLE_COLUMNS: ReadonlyArray<ColumnChooserItem<HideableColumn<'transactions'>>> = [];

export function TransactionList({
  transactions,
  scheduledRows = NO_SCHEDULED_ROWS,
  scheduledOccurrences = NO_SCHEDULED_OCCURRENCES,
  scheduledForecastPoints,
  onScheduledRowClick,
  onEdit,
  onDuplicate,
  onShareExpense,
  onScheduleRecurring,
  onConfirmAmount,
  onDeleted,
  onRefresh,
  onTransactionUpdate,
  onPayeeClick,
  onTransferClick,
  onGoToRegister,
  openableAccountIds,
  onCategoryClick,
  onTagClick,
  onDateFilterClick,
  onAccountFilterClick,
  onPayeeFilterClick,
  onExport,
  isExporting,
  startingBalance,
  startingBalanceWithheld,
  startingBalanceBasis,
  sort,
  rowsSort,
  onSortChange,
  isSingleAccountView = false,
  filteredColumns = NO_FILTERED_COLUMNS,
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  selectionMode,
  selectedIds,
  selectAllMatching,
  excludedIds,
  onToggleSelection,
  onToggleAllOnPage,
  isAllOnPageSelected,
  categoryColorMap,
  categoryIconMap,
  categoryLabelMap,
  budgetStatusMap,
  densityView = 'transactions',
  viewToggle,
  onToggleSelectionMode,
  emptyState,
  showToolbar = true,
  highlightTransactionId,
  activeTransactionId,
  showFxColumns = false,
  moneyEntryToggle = false,
  guardEntryModeChange,
  inlineEntry,
  jointPermissionsByAccount,
}: TransactionListProps) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const { formatDate, formatDateWithoutYear } = useDateFormat();
  const { formatCurrency, defaultCurrency } = useNumberFormat();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const { density } = useDensityPreference(densityView);
  const uiStyle = useUiStyle();
  const locale = useLocale();
  // Model B: the phone card or the tier table. Exactly one branch renders per
  // row, chosen here.
  const wrapped = useRegisterPhoneCard(densityView, showFxColumns);
  const { compactMobileDates, toggleCompactMobileDates } = useCompactMobileDates();
  const compactPadding = registerDateColumnPadding(compactMobileDates);

  // The year is the least informative part of a register date -- a page of
  // rows is mostly one or two years -- so it is what the narrow column gives
  // up. Day and month keep the user's own ordering and separators.
  const formatCompactDate = useCallback(
    (date: string) => formatDateWithoutYear(date),
    [formatDateWithoutYear]
  );
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; transaction: Transaction | null }>({
    isOpen: false,
    transaction: null,
  });

  // Action sheet state for mobile long-press

  const [actionSheet, setActionSheet] = useState<{ isOpen: boolean; transaction: Transaction | null }>({
    isOpen: false,
    transaction: null,
  });

  // Long-press handling
  const longPressTimer = useRef<NodeJS.Timeout | null>(null);
  const longPressTriggered = useRef(false);
  const touchStartPos = useRef<{ x: number; y: number } | null>(null);
  const LONG_PRESS_MOVE_THRESHOLD = 10;

  // A scheduled row is not a transaction: every gesture that would open a
  // posted row's editor or action sheet opens the occurrence's choices
  // instead. Read through a ref so the row handlers keep their identity.
  const scheduledById = useMemo(
    () => new Map(scheduledRows.map((row) => [row.id, row])),
    [scheduledRows],
  );
  const scheduledRef = useRef({ byId: scheduledById, onClick: onScheduledRowClick });
  useLayoutEffect(() => {
    scheduledRef.current = { byId: scheduledById, onClick: onScheduledRowClick };
  });
  // True when the row was a scheduled one and its choices were opened.
  const openScheduled = useCallback((transaction: Transaction): boolean => {
    const row = scheduledRef.current.byId.get(transaction.id);
    if (!row) return false;
    scheduledRef.current.onClick?.(row);
    return true;
  }, []);
  const openActionSheet = useCallback(
    (transaction: Transaction) => {
      if (openScheduled(transaction)) return;
      setActionSheet({ isOpen: true, transaction });
    },
    [openScheduled],
  );

  const handleLongPressStart = useCallback((transaction: Transaction, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    touchStartPos.current = null;
    longPressTriggered.current = false;
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      openActionSheet(transaction);
    }, 750);
  }, [openActionSheet]);

  const handleLongPressStartTouch = useCallback((transaction: Transaction, e: React.TouchEvent) => {
    if (e?.touches?.[0]) {
      touchStartPos.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    } else {
      touchStartPos.current = null;
    }
    longPressTriggered.current = false;
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      openActionSheet(transaction);
    }, 750);
  }, [openActionSheet]);

  const handleLongPressEnd = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    touchStartPos.current = null;
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (touchStartPos.current && longPressTimer.current && e.touches?.[0]) {
      const deltaX = Math.abs(e.touches[0].clientX - touchStartPos.current.x);
      const deltaY = Math.abs(e.touches[0].clientY - touchStartPos.current.y);
      if (deltaX > LONG_PRESS_MOVE_THRESHOLD || deltaY > LONG_PRESS_MOVE_THRESHOLD) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
        touchStartPos.current = null;
      }
    }
  }, []);

  const handleContextMenu = useCallback((transaction: Transaction, e: React.MouseEvent) => {
    e.preventDefault();
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    longPressTriggered.current = true;
    openActionSheet(transaction);
  }, [openActionSheet]);

  const handleRowClick = useCallback((transaction: Transaction) => {
    if (longPressTriggered.current) {
      longPressTriggered.current = false;
      return;
    }
    if (openScheduled(transaction)) return;
    onEdit?.(transaction);
  }, [onEdit, openScheduled]);

  // The Folio and Money registers: Payment / Deposit columns (and, in Folio,
  // the date as a group row). The foreign-currency fee surface keeps its own
  // columns and its Date column. Its two money columns are one more than a
  // phone's register has room for at the default inset, so it takes the
  // `wide` scale's.
  const splitAmount = registerSplitsAmount(uiStyle) && !showFxColumns;
  const { cellPadding, headerPadding } = useTableDensity(density, splitAmount ? 'wide' : 'default');

  // Pebble draws the register as a list of rows with a selected-row inspector
  // beside it (from `lg`). Below that a tap opens the editor, exactly as the
  // standard row does. The foreign-currency fee surface keeps its columns.
  const pebbleList = uiStyle === 'pebble' && !showFxColumns;
  // Money draws Microsoft Money's own register: Num, Date, Payee, C, Payment,
  // Deposit, Balance, with the density preference choosing "Top Line Only"
  // or "All Details" (variants/MoneyRegisterRow). Its view toggle replaces
  // the density button. A phone cannot hold those seven columns, so there
  // Money keeps the standard register: the density button, the card at
  // Normal and the tier table at Compact and Dense.
  const isMobile = useIsMobile();
  const moneyRegister = uiStyle === 'money' && !showFxColumns && !isMobile;
  const moneyList = moneyRegister && !wrapped;
  const moneyAllDetails = moneyShowsAllDetails(density);
  const registerTableRef = useRef<HTMLTableElement>(null);
  const inlineHeadWidths = useHeadColumnWidths(registerTableRef, moneyList && !!inlineEntry);
  const isLgUp = useIsLgUp();
  const inspectorVisible = isLgUp;
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const handlePebbleRowClick = useCallback(
    (transaction: Transaction) => {
      if (longPressTriggered.current) {
        longPressTriggered.current = false;
        return;
      }
      if (openScheduled(transaction)) return;
      if (inspectorVisible) setInspectedId(transaction.id);
      else onEdit?.(transaction);
    },
    [inspectorVisible, onEdit, openScheduled],
  );
  // The other sides of a row's transfer the reader can go to. A scheduled row
  // is not posted, so it has none.
  const linkedTargetsOf = useCallback(
    (tx: Transaction): LinkedTransactionTarget[] =>
      !onTransferClick || scheduledById.has(tx.id)
        ? []
        : linkedTransactionTargets(tx).filter(
            (target) => !openableAccountIds || openableAccountIds.has(target.accountId),
          ),
    [onTransferClick, openableAccountIds, scheduledById],
  );
  // Whether the row's own transfer label leads there; a split's lines are
  // reached from the action sheet.
  const canOpenLinkedRow = useCallback(
    (tx: Transaction) => tx.isTransfer && linkedTargetsOf(tx).length > 0,
    [linkedTargetsOf],
  );
  // Pebble's side panel follows to the row it opens.
  const handleGoToLinked = useCallback(
    (accountId: string, transactionId: string) => {
      setInspectedId(transactionId);
      onTransferClick?.(accountId, transactionId);
    },
    [onTransferClick],
  );
  // Stable across an inspector click, so the memoised Pebble rows that did
  // not change keep their render.
  const isRowSelected = useCallback(
    (id: string) => (selectAllMatching ? !excludedIds?.has(id) : (selectedIds?.has(id) || false)),
    [selectAllMatching, excludedIds, selectedIds],
  );
  const canEditRow = useCallback(
    (tx: Transaction) =>
      !(jointPermissionsByAccount?.get(tx.accountId) && !jointPermissionsByAccount.get(tx.accountId)!.canEdit),
    [jointPermissionsByAccount],
  );
  // The row whose paperclip was clicked. Its files open over the register, held
  // here rather than in the row: a dialog inside the row would hand every click
  // in it back to the row, which opens the editor.
  const [attachmentsOf, setAttachmentsOf] = useState<Transaction | null>(null);
  const closeAttachments = useCallback(() => setAttachmentsOf(null), []);
  // Confirming an amount and listing a row's attachments are the owner's
  // alone. Neither endpoint carries `@AllowDelegate()`, so
  // `AccountDelegateGuard` refuses an acting delegate, and both are scoped to
  // the caller's `user_id`, so a row someone else owns is a 404, or a list of
  // none. A row is offered them only outside a delegate session, when the
  // signed-in reader owns it: the row's own `userId` decides that even before
  // the accounts have loaded and on a surface that passes no joint map, and
  // the map covers a row whose owner is not on it. With no signed-in identity
  // known, ownership is not decided here and the server's refusal stands.
  const actingAsDelegate = useAuthStore((s) => s.actingAsUserId !== null);
  const signedInUserId = useAuthStore((s) => s.user?.id ?? null);
  // On a row that is not the reader's own the paperclip is a mark, not a button.
  const isReadersOwnRow = useCallback(
    (tx: Transaction) =>
      !actingAsDelegate &&
      !jointPermissionsByAccount?.has(tx.accountId) &&
      (signedInUserId === null || !tx.userId || tx.userId === signedInUserId),
    [actingAsDelegate, jointPermissionsByAccount, signedInUserId],
  );
  const canConfirmAmountRow = useCallback(
    (tx: Transaction) => isProvisionalAmount(tx) && isReadersOwnRow(tx),
    [isReadersOwnRow],
  );
  // "Split With People" follows the link rules, not the older bank sharing
  // ones: a reconciled row may be linked. A projected occurrence is no row yet.
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  const canShareRow = useCallback(
    (tx: Transaction) =>
      !scheduledById.has(tx.id) &&
      !jointPermissionsByAccount?.has(tx.accountId) &&
      canLinkSharedExpense(tx, signedInUserId, actingAsUserId),
    [scheduledById, jointPermissionsByAccount, signedInUserId, actingAsUserId],
  );
  const canDeleteRow = useCallback(
    (tx: Transaction) =>
      !(jointPermissionsByAccount?.get(tx.accountId) && !jointPermissionsByAccount.get(tx.accountId)!.canDelete),
    [jointPermissionsByAccount],
  );

  const handleActionSheetClose = useCallback(() => {
    setActionSheet({ isOpen: false, transaction: null });
  }, []);

  const handleDeleteClick = useCallback((transaction: Transaction) => {
    setDeleteConfirm({ isOpen: true, transaction });
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    const transaction = deleteConfirm.transaction;
    if (!transaction) return;

    setDeleteConfirm({ isOpen: false, transaction: null });
    setDeletingId(transaction.id);

    try {
      // An investment's cash leg cannot be deleted on its own (the server
      // refuses it); deleting it means deleting the investment transaction.
      // The record is the owner's: the route refuses an acting delegate.
      const viewDeleted = actingAsDelegate ? null : t('deleted.viewLink');
      if (transaction.linkedInvestmentTransactionId) {
        await investmentsApi.deleteTransaction(transaction.linkedInvestmentTransactionId);
        toastTransactionsDeleted(t('list.delete.success'), viewDeleted);
      } else if (transaction.isTransfer) {
        await transactionsApi.deleteTransfer(transaction.id);
        toastTransactionsDeleted(t('list.delete.transferSuccess'), viewDeleted);
      } else {
        await transactionsApi.delete(transaction.id);
        toastTransactionsDeleted(t('list.delete.success'), viewDeleted);
      }
      onDeleted?.(transaction.id);
      onRefresh?.();
    } catch (error) {
      // A trade whose cash side is split is offered its un-split instead.
      if (!offerUnsplitForRefusal(error, onRefresh)) {
        toast.error(getErrorMessage(error, t('list.delete.error')));
      }
    } finally {
      setDeletingId(null);
    }
  }, [actingAsDelegate, deleteConfirm.transaction, onDeleted, onRefresh, t]);

  const handleDeleteCancel = useCallback(() => {
    setDeleteConfirm({ isOpen: false, transaction: null });
  }, []);

  // The receiving leg of a split transfer deletes as one line of that split.
  const splitParent = deleteConfirm.transaction
    ? splitTransferParent(deleteConfirm.transaction)
    : null;

  // Whether the strict lock is on, which is what makes a reconcile from this
  // register a one-way door after the undo window closes.
  const reconciledLocked = usePreferencesStore(
    (s) => s.preferences?.lockReconciledTransactions ?? false,
  );

  const handleCycleStatus = useCallback(async (transaction: Transaction) => {
    const nextStatus = nextCycleStatus(transaction.status);
    if (nextStatus === null) {
      toast.error(t('list.status.voidError'));
      return;
    }

    try {
      const updatedTransaction = await transactionsApi.updateStatus(transaction.id, nextStatus);
      const statusLabels: Record<TransactionStatus, string> = {
        [TransactionStatus.UNRECONCILED]: t('list.status.unreconciled'),
        [TransactionStatus.CLEARED]: t('list.status.cleared'),
        [TransactionStatus.RECONCILED]: t('list.status.reconciled'),
        [TransactionStatus.VOID]: t('list.status.void'),
      };
      // With the strict lock on, reconciling here is the last freely reversible
      // click on this row: the server allows the undo for a few seconds and
      // refuses it afterwards. Saying so is the difference between a window and
      // a trap -- the plain "status changed" toast gives the user no reason to
      // look at the row again until the next click has already been refused.
      toast.success(
        reconciledLocked && nextStatus === TransactionStatus.RECONCILED
          ? t('list.status.changedLockedUndo', {
              status: statusLabels[nextStatus],
              seconds: RECONCILED_UNDO_WINDOW_SECONDS,
            })
          : t('list.status.changed', { status: statusLabels[nextStatus] }),
      );

      if (onTransactionUpdate) {
        // The status endpoint returns the plain transaction, without what the
        // list adds to a row (counts, badges, links).
        onTransactionUpdate(withRegisterRowFields(updatedTransaction, transaction));
      } else {
        onRefresh?.();
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t('list.status.updateError')));
    }
  }, [onRefresh, onTransactionUpdate, reconciledLocked, t]);

  // Find the index where future transactions end and today/past begin.
  // Transactions are sorted DESC by date, so future ones come first.
  // "Today" is the user's local date -- using toISOString() would return
  // the UTC date and mis-classify a tomorrow-local-dated transaction as
  // past for users west of UTC in the late evening.
  // A row is future by its own date, never by where it sits: running
  // oldest-first the future rows are at the BOTTOM of the page, so an index
  // threshold marks exactly the wrong half of it.
  // The user's own calendar, not the browser's: whether a row is still to come
  // is a financial decision, and a traveller's laptop is on the wrong day for
  // it. `useFinancialToday` is the one answer every other such decision reads.
  const today = useFinancialToday();
  // Everything below is a statement about the rows on screen, so it reads the
  // order those rows were fetched in, not the order the headers are showing.
  // The two differ for a debounce plus a round trip after every header click,
  // and for good after a reload that failed. A register with no sorting at all
  // passes neither and takes the server's own order.
  const dataSort = rowsSort ?? sort;
  // The rows drawn: the posted page with the scheduled occurrences among it
  // by date. Totals, selection and the posted rows' own figures still read
  // `transactions` alone.
  const rows = useMemo(
    () =>
      mergeScheduledRows(
        transactions,
        scheduledRows.map((row) => row.transaction),
        dataSort?.direction ?? 'desc',
      ),
    [transactions, scheduledRows, dataSort?.direction],
  );
  // Where the page crosses today, which is before the first non-future row
  // running newest-first and before the first future row running oldest-first.
  // A page that does not cross it -- and a register ordered by anything but
  // the date, where "future" is not a place on the page at all -- draws none.
  const todayDividerIndex = useMemo(() => {
    if (!isSortedByDate(dataSort)) return -1;
    const ascending = (dataSort?.direction ?? 'desc') === 'asc';
    const boundary = rows.findIndex((tx) =>
      ascending ? tx.transactionDate > today : tx.transactionDate <= today,
    );
    return boundary > 0 ? boundary : -1;
  }, [rows, dataSort, today]);

  // Two halves of one decision: the column is drawn where a balance was asked
  // for and supplied, AND where the register is in date order -- a running
  // balance is a figure about the row above it, so beside rows ordered by
  // payee or amount it is arithmetic nobody can read. The server withholds
  // the seed under any other order, so this only ever hides a column it has
  // no number for anyway.
  // Exhaustive over the sort fields, so a field added to the union is a
  // compile error here rather than a column with no control on a phone -- and
  // a remembered sort with no control is one a reader cannot get back out of.
  const sortLabels: Record<TransactionSortField, string> = {
    date: t('list.header.date'),
    account: t('list.header.account'),
    payee: t('list.header.payee'),
    category: t('list.header.category'),
    description: t('list.header.description'),
    refNumber: t('list.header.refNumber'),
    amount: t('list.header.amount'),
    status: t('list.header.status'),
  };
  // The reader's hidden columns: one read for the whole list (the row takes
  // the set as a prop). A hidden column's header and cells are absent from the
  // DOM at every width, never hidden by a class; the tiers decide the rest.
  const {
    hidden: chosenHiddenColumns,
    isVisible: isChosenVisibleColumn,
    hide: hideColumn,
    show: showColumn,
    showAll: showAllColumns,
    hideable,
  } = useHiddenColumns('transactions');
  // Microsoft Money's register has fixed columns, so the Money register
  // offers no Columns menu and no header "Hide column". The menu is the only
  // way to bring a column back, so the reader's hidden set is not applied
  // there either: a column hidden in another style is drawn, and comes back
  // hidden on returning to it. Only the Money register: on a phone and with
  // the FX columns the standard table is drawn, and keeps its menu.
  const fixedColumns = moneyRegister;
  const hiddenColumns = fixedColumns ? NO_HIDDEN_COLUMNS : chosenHiddenColumns;
  const isChosenVisible = fixedColumns ? () => true : isChosenVisibleColumn;
  const hideableColumns = useMemo<ColumnChooserItem<HideableColumn<'transactions'>>[]>(
    () => {
      const labels: Record<HideableColumn<'transactions'>, string> = {
        description: t('list.header.description'),
        refNumber: t('list.header.refNumber'),
        tags: t('list.header.tags'),
        attachments: t('list.header.attachments'),
        status: t('list.header.status'),
      };
      return hideable.map((id) => ({ id, label: labels[id] }));
    },
    [hideable, t],
  );
  // A plain click on a hideable header is the sort it always was, where the
  // column sorts and the surface offers sorting; Tags and Attachments sort
  // nowhere, so their click does nothing.
  const handleHideableHeaderClick = useCallback(
    (id: HideableColumn<'transactions'>) => {
      if ((TRANSACTION_SORT_FIELDS as readonly string[]).includes(id)) {
        onSortChange?.(id as TransactionSortField);
      }
    },
    [onSortChange],
  );
  const { headerHandlers, sheet: columnHeaderSheet } = useColumnHeaderActions({
    columns: fixedColumns ? NO_HIDEABLE_COLUMNS : hideableColumns,
    onHide: hideColumn,
    onHeaderClick: handleHideableHeaderClick,
  });

  // The Account column is not drawn on a single account's page, so it gets no
  // chip there either (the page resolves a remembered account sort away). A
  // hidden column's chip is omitted the same way: the page resolves a
  // remembered sort on it to the date sort. The strip is drawn only above the
  // phone card, which shows no description or ref #, so those two get no chip
  // either, and the page resolves a remembered sort on them the same way.
  const sortChipFields = TRANSACTION_SORT_FIELDS.filter(
    (field) =>
      (field !== 'account' || !isSingleAccountView) &&
      isChosenVisible(field) &&
      !PHONE_CARD_OMITTED_SORT_FIELDS.has(field),
  );

  // The rows' own order, not the headers': turning the column back on the
  // instant a reader clicks Date would draw it over rows that still carry no
  // balance, a strip of dashes under the line promising one.
  const sortedByDate = isSortedByDate(dataSort);
  const balanceOffered =
    (isSingleAccountView || startingBalance !== undefined) && sortedByDate;
  // Description is drawn whenever the rows on THIS page leave it room, not
  // from a fixed register width (issue #2992): the fit measures it after each
  // commit and on every resize. The key is everything that moves the other
  // columns' widths, so a new page or a column shown again is measured afresh.
  const descriptionLayoutKey = useMemo(
    () => [rows, hiddenColumns, density, isSingleAccountView, filteredColumns, balanceOffered, showFxColumns, selectionMode, uiStyle, categoryLabelMap, categoryIconMap],
    [rows, hiddenColumns, density, isSingleAccountView, filteredColumns, balanceOffered, showFxColumns, selectionMode, uiStyle, categoryLabelMap, categoryIconMap],
  );
  // Beside the open filter panel, or with a filtered column kept below its
  // tier, the running balance is what gives way (`register-columns.ts`).
  const filtersDocked = useFilterPanelStore((state) => state.open) && isLgUp;
  const {
    wrapperRef: registerWrapperRef,
    squeezed: descriptionSqueezed,
    balanceSqueezed,
  } = useRegisterFit(descriptionLayoutKey, filtersDocked || filteredColumns.size > 0);
  const showRunningBalance = balanceOffered && !balanceSqueezed;
  // Group rows only mean something while the rows run in date order. Money
  // splits the amount but keeps its Date column.
  const groupedByDate = splitAmount && registerGroupsByDate(uiStyle) && sortedByDate;
  // The Money style's inline entry block lines its fields up under these.
  const moneyInlineColumns: MoneyInlineColumns = {
    selectionMode: !!selectionMode,
    showAccount: !isSingleAccountView,
    showNum: !hiddenColumns.has('refNumber'),
    showStatus: !hiddenColumns.has('status'),
    showRunningBalance,
    widths: inlineHeadWidths,
  };
  const renderInlineEntry = () => (
    <tr className="ui-money-inline-host">
      <td colSpan={moneyRegisterColumnCount({ showAccount: !isSingleAccountView, hidden: hiddenColumns, showRunningBalance, selectionMode })} className="p-0">
        {inlineEntry?.render(moneyInlineColumns)}
      </td>
    </tr>
  );
  // An edit whose row is no longer on this page (a filter, a sort or a reload
  // took it off) is drawn where a new entry is, so an open line never goes
  // out of sight. Paging away from it asks first (the page's guard).
  const inlineRowOnPage =
    inlineEntry?.rowId != null && rows.some((row) => row.id === inlineEntry.rowId);
  const newInlineEntry =
    moneyList && inlineEntry && !inlineRowOnPage ? renderInlineEntry() : null;
  const newInlineEntryAtBottom = newEntryAtBottom(dataSort);
  // Folio prints the memo inline after the payee, so its Description column
  // is not drawn; nor is a Description the register has no room for. The
  // chooser still reads the reader's own set.
  const tableHidden = useMemo<ReadonlySet<string>>(
    () =>
      splitAmount || descriptionSqueezed
        ? new Set([...hiddenColumns, 'description'])
        : hiddenColumns,
    [splitAmount, descriptionSqueezed, hiddenColumns],
  );
  // Whether the TABLE draws a column: the rows' set, so a header cell and
  // every colSpan agree with the cells the rows render. Folio leaves out
  // Description; a header that still drew it pushed every later column one
  // to the left. The chooser and the sort chips read the reader's own set.
  const isVisible = (id: string): boolean => !tableHidden.has(id);
  // Row-invariant, so computed once rather than per row: ten unconditional
  // columns (register-columns.ts order, minus Account/FX/Balance, which are
  // conditional) plus the ones this render actually drew, minus the ones the
  // reader has hidden. Used by the "today" divider's colSpan in the tier table.
  const colCount = 10
    + (isSingleAccountView ? 0 : 1)
    + (selectionMode ? 1 : 0)
    + (showRunningBalance ? 1 : 0)
    + (showFxColumns ? 3 : 0)
    + (splitAmount ? 1 : 0)
    - (groupedByDate ? 1 : 0)
    - tableHidden.size;

  // Compute display amounts for split transactions.  When a filter
  // causes only some splits to be returned, the sum of visible splits
  // will differ from the parent transaction amount.  In that case show
  // only the filtered total so the amount column matches what the user
  // sees in the category column. Compared exactly at the row currency's money
  // precision (four for fiat, a coin's eight); a coin's places come from the
  // currency decimals registry, so its version is a dep.
  const registryVersion = useCurrencyDecimalsVersion();
  const displayAmounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.isSplit && tx.splits && tx.splits.length > 0) {
        const decimals = moneyDecimalsForCurrency(tx.currencyCode);
        const splitsSum = sumMoney(tx.splits.map((s) => Number(s.amount)), decimals);
        if (splitsSum !== roundMoney(Number(tx.amount), decimals)) {
          map.set(tx.id, splitsSum);
        }
      }
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry version re-runs the read
  }, [transactions, registryVersion]);

  // The running balance walks the page at its rows' money precision: one
  // account's register is one currency, and the widest keeps a coin's eight.
  // The scheduled rows count too (they carry the account's currency): a page
  // with nothing posted on it still projects at the account's places.
  const runningBalanceDecimals = useMemo(
    () =>
      [...transactions, ...scheduledRows.map((row) => row.transaction)].reduce(
        (widest, tx) => Math.max(widest, moneyDecimalsForCurrency(tx.currencyCode)),
        FIAT_MONEY_DECIMALS,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry version re-runs the read
    [transactions, scheduledRows, registryVersion],
  );

  // The running balance beside each row: the backend's starting balance run
  // down the page, with a filtered split's visible total standing in where it
  // differs. A VOID row and a split child take a balance but move none, which
  // is what the backend's own sums exclude.
  //
  // The walk lives in `lib/running-balance.ts` because it has to answer for
  // both directions: the seed is the balance after the page's NEWEST row, so
  // an oldest-first page is reversed before it is walked.
  //
  // With the scheduled occurrences listed (issue #3131), the balance after
  // today is the projection: each occurrence counts from the day the
  // forecast applied it, exactly as the Balance History line does.
  const runningBalances = useMemo(() => {
    const ledger = walkRunningBalances(
      transactions,
      startingBalance,
      dataSort?.direction ?? 'desc',
      displayAmounts,
      runningBalanceDecimals,
    );
    if (scheduledOccurrences.length === 0) return ledger;
    return projectScheduledBalances(
      transactions,
      ledger,
      scheduledOccurrences,
      dataSort?.direction ?? 'desc',
      today,
      runningBalanceDecimals,
      displayAmounts,
      scheduledForecastPoints,
    );
  }, [transactions, startingBalance, dataSort?.direction, displayAmounts, runningBalanceDecimals, scheduledOccurrences, scheduledForecastPoints, today]);

  // Figures the Folio and Pebble layouts draw around the rows. A page holding
  // more than one currency sums in the reporting currency, each row at the
  // factor the server stamped on it (`reportingRate`), never at a rate the
  // client looked up.
  const registerDirection = dataSort?.direction ?? 'desc';
  const styleData = useMemo(
    () => {
      if (uiStyle === 'standard') return null;
      const reporting = pageReportingCurrency(transactions, defaultCurrency);
      // A scheduled row listed on a day already come (overdue) moves the
      // balance tomorrow, not on the day it is listed under, so neither that
      // day's net nor its closing balance counts it.
      const movesOwnDay = rows.filter((row) => !scheduledById.has(row.id) || row.transactionDate > today);
      return {
        // A day's heading nets the projected rows that fall on it as well as
        // the posted ones; the page totals below are what was posted.
        dayNet: netByDate(movesOwnDay, displayAmounts, reporting),
        // A phone's day heading prints the balance the day ended on where the
        // register has one; the rows' own balance column is not drawn there.
        // An empty walk (no seed yet, or one withheld) has no balance to
        // print, so the heading keeps the net rather than a row of dashes.
        dayBalance:
          showRunningBalance && runningBalances.size > 0
            ? balanceByDate(
                movesOwnDay,
                runningBalances,
                registerDirection,
                hasNewerPage(registerDirection, currentPage, totalPages),
              )
            : null,
        totals: pageTotals(transactions, displayAmounts, reporting),
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry version re-reads each currency's precision
    [uiStyle, transactions, rows, scheduledById, displayAmounts, defaultCurrency, runningBalances, showRunningBalance, registerDirection, currentPage, totalPages, registryVersion, today],
  );

  const formatAmount = useCallback((amount: number, currencyCode?: string) => {
    const isNegative = amount < 0;
    const absAmount = Math.abs(amount);
    const formatted = formatCurrency(absAmount, currencyCode);

    return (
      <span className={gainLossColor(amount)}>
        {isNegative ? '-' : '+'}{formatted}
      </span>
    );
  }, [formatCurrency]);

  const formatBalance = useCallback((balance: number, currencyCode?: string) => {
    const formatted = formatCurrency(Math.abs(balance), currencyCode);
    return (
      <span className={balanceColor(balance)}>
        {balance < 0 ? `-${formatted}` : formatted}
      </span>
    );
  }, [formatCurrency]);

  if (rows.length === 0) {
    return (
      <div>
        {/* The switch survives an empty register: "there is nothing here" is
            exactly when a reader reaches for another view of it, and a control
            that vanishes with the last row is one they cannot get back to
            without a transaction. The pager does not come with it -- there are
            no pages of nothing to step through. */}
        {showToolbar && viewToggle && (
          <ListTopToolbar
            densityView={moneyRegister ? undefined : densityView}
            viewToggle={viewToggle}
            actions={moneyRegister ? <MoneyRegisterViewToggle view={densityView} entryToggle={moneyEntryToggle} guardEntryChange={guardEntryModeChange} /> : undefined}
          />
        )}
        {emptyState ?? (
          <EmptyState
            className="bg-gray-50 dark:bg-gray-800 rounded-lg"
            icon={
              <svg fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            }
            title={t('list.empty.title')}
            description={t('list.empty.body')}
            help="transactions"
          />
        )}
      </div>
    );
  }

  // The phone card's header controls: the select-all-on-page box in selection
  // mode and the day/month date toggle. They lead the sort strip where the
  // surface sorts, and stand in a slim row of their own where it does not.
  const wrappedHeaderControls = (
    <>
      {selectionMode && (
        <input
          type="checkbox"
          checked={isAllOnPageSelected || false}
          onChange={() => onToggleAllOnPage?.()}
          className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 h-4 w-4 cursor-pointer"
        />
      )}
      <CompactDatesToggle
        active={compactMobileDates}
        onToggle={toggleCompactMobileDates}
        label={t('list.dateDisplay.toggleLabel')}
        title={t('list.dateDisplay.toggleTitle')}
      />
    </>
  );

  return (
    <div>
      {/* Density toggle and top pagination */}
      {showToolbar && (
        <ListTopToolbar
          densityView={pebbleList || moneyRegister ? undefined : densityView}
          viewToggle={viewToggle}
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={onPageChange}
          itemName={t('list.itemNamePlural')}
          // Withholding a figure is only honest if the reader learns why and
          // what to do: the Balance column is gone because the register is not
          // in date order, or because its rows are in several currencies, which
          // have no sum. Drawn from the server's own flag, so it appears only
          // where a balance would otherwise have been shown. A balance the
          // server did send can still find no room beside the filters.
          note={
            startingBalanceWithheld
              ? t(BALANCE_WITHHELD_HINTS[startingBalanceWithheld])
              : balanceOffered && balanceSqueezed
                ? t(filtersDocked ? 'list.sort.balanceNoRoomFiltersHint' : 'list.sort.balanceNoRoomHint')
                : undefined
          }
          actions={
            <>
              {onToggleSelectionMode && (
                <button
                  type="button"
                  onClick={onToggleSelectionMode}
                  aria-label={t(selectionMode ? 'filter.cancelBulk' : 'filter.bulkUpdate')}
                  title={t(selectionMode ? 'filter.cancelBulk' : 'filter.bulkUpdate')}
                  className={`${LIST_TOOLBAR_BUTTON_CLASS} gap-1`}
                >
                  <ListBulletIcon className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {t(selectionMode ? 'filter.cancelBulk' : 'filter.bulkUpdate')}
                  </span>
                </button>
              )}
              {onExport && (
                <button
                  onClick={onExport}
                  disabled={isExporting}
                  className={`${LIST_TOOLBAR_BUTTON_CLASS} gap-1`}
                  title={t('list.export.title')}
                >
                  {isExporting ? (
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                  ) : (
                    <DocumentArrowDownIcon className="w-4 h-4" aria-hidden="true" />
                  )}
                    <span className="hidden sm:inline">{isExporting ? t('list.export.exporting') : t('list.export.button')}</span>
                  </button>
              )}
              {/* The one way to bring a hidden column back, so it is always
                  drawn; its trigger carries the count of hidden ones. Last of
                  the actions, beside the density toggle: the two controls over
                  how the table is drawn. */}
              {/* Pebble's block list has no columns or row density to set,
                  and Money's register has fixed columns. */}
              {!pebbleList && !fixedColumns && (
                <ColumnChooserMenu
                  columns={hideableColumns}
                  hidden={hiddenColumns}
                  onHide={hideColumn}
                  onShow={showColumn}
                  onShowAll={showAllColumns}
                />
              )}
              {/* Money's "Top Line Only" / "All Details" in the density button's place. */}
              {moneyRegister && <MoneyRegisterViewToggle view={densityView} entryToggle={moneyEntryToggle} guardEntryChange={guardEntryModeChange} />}
            </>
          }
        />
      )}
      {/* The container the column tiers measure: a column appears when the
          REGISTER itself is wide enough, not when the viewport is -- the
          viewport overstates this width by the page padding around it. */}
      {pebbleList ? (
        <PebbleRegister
          transactions={rows}
          scheduledById={scheduledById}
          today={today}
          locale={locale}
          todayDividerIndex={todayDividerIndex}
          showRunningBalance={showRunningBalance}
          balanceBasis={startingBalanceBasis}
          runningBalances={runningBalances}
          displayAmounts={displayAmounts}
          dayNet={styleData?.dayNet ?? NO_DAY_NET}
          dayBalance={styleData?.dayBalance ?? null}
          registerDirection={registerDirection}
          inspectorVisible={inspectorVisible}
          inspectedId={inspectedId}
          deletingId={deletingId}
          selectionMode={selectionMode}
          isRowSelected={isRowSelected}
          onToggleSelection={onToggleSelection}
          highlightTransactionId={highlightTransactionId}
          onRowClick={handlePebbleRowClick}
          onPayeeClick={onPayeeClick}
          onTransferClick={handleGoToLinked}
          canOpenLinked={canOpenLinkedRow}
          onTagClick={onTagClick}
          onLongPressStart={handleLongPressStart}
          onLongPressStartTouch={handleLongPressStartTouch}
          onLongPressEnd={handleLongPressEnd}
          onTouchMove={handleTouchMove}
          onContextMenu={handleContextMenu}
          onCycleStatus={handleCycleStatus}
          onOpenAttachments={setAttachmentsOf}
          canOpenAttachments={isReadersOwnRow}
          onEdit={onEdit}
          onDuplicate={onDuplicate}
          onScheduleRecurring={onScheduleRecurring}
          onShareExpense={onShareExpense}
          canShareExpense={canShareRow}
          onDeleteClick={handleDeleteClick}
          onConfirmAmount={onConfirmAmount}
          canEdit={canEditRow}
          canDelete={canDeleteRow}
          canConfirmAmount={canConfirmAmountRow}
          categoryColorMap={categoryColorMap}
          categoryLabelMap={categoryLabelMap}
          categoryIconMap={categoryIconMap}
          hidden={hiddenColumns}
          sortStrip={
            <table className="ui-pebble-sortstrip">
              <thead>
                {sort && onSortChange ? (
                  <tr role="row" aria-label={t('list.sort.stripLabel')} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <th role="columnheader" className="flex items-center gap-3 pr-1">
                      {wrappedHeaderControls}
                    </th>
                    {sortChipFields.map((field) => (
                      <SortableHeader<TransactionSortField>
                        key={field}
                        field={field}
                        sortField={sort.field}
                        sortDirection={sort.direction}
                        onSort={onSortChange}
                        className={PHONE_HEADER_CLASS}
                      >
                        {sortLabels[field]}
                      </SortableHeader>
                    ))}
                  </tr>
                ) : (
                  <tr>
                    <th className="text-left">
                      <div className="flex items-center gap-3">{wrappedHeaderControls}</div>
                    </th>
                  </tr>
                )}
              </thead>
            </table>
          }
        />
      ) : (
      <div ref={registerWrapperRef} className={`overflow-x-auto ${REGISTER_TABLE_CONTAINER}`}>
        <table ref={registerTableRef} className={`min-w-full divide-y divide-gray-200 dark:divide-gray-700 ${density === 'normal' ? REGISTER_NARROW_INSET : ''} ${splitAmount ? 'ui-register' : ''}${moneyList && inlineEntry ? ' ui-money-inline-open' : ''}`}>
          {/* On a phone the wrapped card labels its own values, so the full
              column header is dropped -- but the two controls that live in the
              header row must not go with it: the day/month date toggle (the
              register keeps it selectable at every width) and, in selection
              mode, the select-all-on-page box. They share one row with the
              sort chips where there are any, so the header costs a phone a
              single line. */}
          <thead className="bg-gray-50 dark:bg-gray-800">
            {wrapped ? (
              // A header that holds controls is replaced, never hidden: the
              // card labels its own values, but the sort controls have to
              // come back or a phone can be left in an order it cannot
              // change. Same component as the column headers, at chip size.
              sort && onSortChange ? (
                <tr role="row" aria-label={t('list.sort.stripLabel')} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2">
                  {/* The same controls-only cell as the slim row below, its
                      role restated because the flex row drops the implicit one. */}
                  <th role="columnheader" className="flex items-center gap-3 pr-1">
                    {wrappedHeaderControls}
                  </th>
                  {sortChipFields.map((field) => (
                    <SortableHeader<TransactionSortField>
                      key={field}
                      field={field}
                      sortField={sort.field}
                      sortDirection={sort.direction}
                      onSort={onSortChange}
                      className={PHONE_HEADER_CLASS}
                    >
                      {sortLabels[field]}
                    </SortableHeader>
                  ))}
                </tr>
              ) : (
                <tr>
                  {/* Controls only, no column label: the single card cell below
                      carries payee, amount, status and the rest, so naming this
                      header "Date" would misdescribe the column to a screen
                      reader. The toggle names itself through its own aria-label. */}
                  <th className={`${headerPadding} text-left`}>
                    <div className="flex items-center gap-3">{wrappedHeaderControls}</div>
                  </th>
                </tr>
              )
            ) : moneyList ? (
              <MoneyRegisterHead
                allDetails={moneyAllDetails}
                showAccount={!isSingleAccountView}
                hidden={hiddenColumns}
                showRunningBalance={showRunningBalance}
                balanceBasis={startingBalanceBasis}
                sort={sort}
                onSortChange={onSortChange}
                headerHandlers={headerHandlers}
                selectionMode={selectionMode}
                isAllOnPageSelected={isAllOnPageSelected}
                onToggleAllOnPage={onToggleAllOnPage}
                compactDates={compactMobileDates}
                onToggleCompactDates={toggleCompactMobileDates}
              />
            ) : (
            <tr>
              {selectionMode && (
                <th className={`${headerPadding} w-10`}>
                  <input
                    type="checkbox"
                    checked={isAllOnPageSelected || false}
                    onChange={() => onToggleAllOnPage?.()}
                    className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 h-4 w-4 cursor-pointer"
                  />
                </th>
              )}
              {!groupedByDate && (
              <RegisterHeader
                field="date"
                sort={sort}
                onSortChange={onSortChange}
                className={`${headerPadding} ${compactPadding.date} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider`}
                controls={
                  /* Drops the year from the Date column. Born on phones -- where the
                     payee is what runs out of room and the year is the part a register
                     row can spare -- and now offered at every width, so the day/month
                     view is a choice rather than something only phones get. It sits in
                     the header's controls slot, which is what stops a press on it also
                     sorting the column. */
                  <CompactDatesToggle
                    active={compactMobileDates}
                    onToggle={toggleCompactMobileDates}
                    label={t('list.dateDisplay.toggleLabel')}
                    title={t('list.dateDisplay.toggleTitle')}
                  />
                }
              >
                {t('list.header.date')}
              </RegisterHeader>
              )}
              {/* Structural, not responsive: on a single account's page every
                  row would repeat the page's own title, so the column is
                  omitted from the DOM entirely (see register-columns.ts). */}
              {!isSingleAccountView && (
                <RegisterHeader
                  field="account"
                  sort={sort}
                  onSortChange={onSortChange}
                  className={`${headerPadding} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('account', filteredColumns)}`}
                >
                  {t('list.header.account')}
                </RegisterHeader>
              )}
              {/* The floor travels with the header: a column's minimum is the
                  largest of its cells', so a `<th>` that does not carry it
                  would leave the label and the values it labels disagreeing
                  about where the column starts. */}
              <RegisterHeader
                field="payee"
                sort={sort}
                onSortChange={onSortChange}
                className={`${headerPadding} ${compactPadding.payee} ${REGISTER_PAYEE_CELL_FLOOR} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${splitAmount ? 'ui-register-payee' : ''}`}
              >
                {groupedByDate && sort && onSortChange && (
                  /* Folio's date groups replace the Date column, so its sort
                     control leads the header row, at the far left beside Payee.
                     Marked as header controls so a press sorts by date only. */
                  <span
                    data-header-controls=""
                    role="presentation"
                    className="mr-4 inline-flex items-center"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onSortChange('date')}
                      className="ui-register-sort whitespace-nowrap"
                      aria-label={`${t('list.header.date')}: ${sort.direction === 'asc' ? '\u2191' : '\u2193'}`}
                    >
                      {t('list.header.date')} {sort.direction === 'asc' ? '\u2191' : '\u2193'}
                    </button>
                  </span>
                )}
                {t('list.header.payee')}
              </RegisterHeader>
              <RegisterHeader
                field="category"
                sort={sort}
                onSortChange={onSortChange}
                className={`${headerPadding} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('category', filteredColumns)}`}
              >
                {t('list.header.category')}
              </RegisterHeader>
              {/* The five hideable columns (description, ref #, tags,
                  attachments, status) are gated on the reader's hidden set:
                  absent from the DOM, never hidden by a class. Each header
                  also takes the long-press / right-click "Hide column" sheet. */}
              {isVisible('description') && (
                <RegisterHeader
                  field="description"
                  sort={sort}
                  onSortChange={onSortChange}
                  className={`${headerPadding} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('description')}`}
                  pressHandlers={headerHandlers('description')}
                >
                  {t('list.header.description')}
                </RegisterHeader>
              )}
              {isVisible('refNumber') && (
                <RegisterHeader
                  field="refNumber"
                  sort={sort}
                  onSortChange={onSortChange}
                  className={`${headerPadding} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('refNumber')}`}
                  pressHandlers={headerHandlers('refNumber')}
                >
                  {t('list.header.refNumber')}
                </RegisterHeader>
              )}
              {isVisible('tags') && (
                <th className={`${headerPadding} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('tags', filteredColumns)}`} {...headerHandlers('tags')}>{t('list.header.tags')}</th>
              )}
              {isVisible('attachments') && (
                <th
                  className={`${headerPadding} text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('attachments')}`}
                  title={t('list.header.attachments')}
                  aria-label={t('list.header.attachments')}
                  {...headerHandlers('attachments')}
                >
                  <svg className="w-4 h-4 inline" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                  </svg>
                </th>
              )}
              {splitAmount ? (
                // Folio: one signed amount drawn as two columns. The sort
                // belongs to the amount, so both headers sort it.
                (['payment', 'deposit'] as const).map((kind) => (
                  <RegisterHeader
                    key={kind}
                    field="amount"
                    sort={sort}
                    onSortChange={onSortChange}
                    align="right"
                    className={`${headerPadding} ui-register-money text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider`}
                  >
                    {t(`list.header.${kind}`)}
                  </RegisterHeader>
                ))
              ) : (
              <RegisterHeader
                field="amount"
                sort={sort}
                onSortChange={onSortChange}
                align="right"
                className={`${headerPadding} text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider`}
              >
                {t('list.header.amount')}
              </RegisterHeader>
              )}
              {showFxColumns && (
                <>
                  <th className={`${headerPadding} text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider`}>{t('list.header.currency')}</th>
                  <th className={`${headerPadding} text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider`}>{t('list.header.paidAmount')}</th>
                  <th className={`${headerPadding} text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider`}>{t('list.header.feePaid')}</th>
                </>
              )}
              {showRunningBalance && (
                <th className={`${headerPadding} ${splitAmount ? 'ui-register-money ui-register-balance' : ''} text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider`}>{t(balanceLabelKey(startingBalanceBasis))}</th>
              )}
              {isVisible('status') && (
                <RegisterHeader
                  field="status"
                  sort={sort}
                  onSortChange={onSortChange}
                  align="center"
                  className={`${headerPadding} text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('status', filteredColumns)}`}
                  pressHandlers={headerHandlers('status')}
                  controls={
                    <InfoTooltip
                      text={t('list.header.statusHelp')}
                      usePortal
                      learnMore="transactionStatus"
                    />
                  }
                >
                  {t('list.header.status')}
                </RegisterHeader>
              )}
              <th className={`${headerPadding} text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider ${registerColumnClass('actions')} ${registerActionsPin(filteredColumns)} bg-gray-50 dark:bg-gray-800`}>{t('list.header.actions')}</th>
            </tr>
            )}
          </thead>
          <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
            {newInlineEntry && !newInlineEntryAtBottom && newInlineEntry}
            {rows.map((transaction, index) => {
              const isFuture = transaction.transactionDate > today;
              const scheduled = scheduledById.get(transaction.id);
              // A joint account's grant decides which of the row's actions it offers.
              const grant = jointPermissionsByAccount?.get(transaction.accountId);
              const rowOnEdit = grant && !grant.canEdit ? undefined : onEdit;
              const rowHideDelete = !!grant && !grant.canDelete;
              const rowSelected = selectionMode && !scheduled
                ? (selectAllMatching ? !excludedIds?.has(transaction.id) : (selectedIds?.has(transaction.id) || false))
                : undefined;
              const startsGroup =
                groupedByDate &&
                (index === 0 || rows[index - 1].transactionDate !== transaction.transactionDate);
              return (
                <React.Fragment key={transaction.id}>
                  {startsGroup && !wrapped && (
                    <FolioDayRow
                      label={registerGroupLabel(transaction.transactionDate, locale, today)}
                      selectionMode={selectionMode}
                      isSingleAccountView={isSingleAccountView}
                      filteredColumns={filteredColumns}
                      showRunningBalance={showRunningBalance}
                      hidden={tableHidden}
                    />
                  )}
                  {/* The phone card is one column, so its date row is one cell. */}
                  {startsGroup && wrapped && (
                    <tr className="ui-register-group-row">
                      <th
                        scope="colgroup"
                        colSpan={1}
                        className="ui-register-group"
                      >
                        <span>{registerGroupLabel(transaction.transactionDate, locale, today)}</span>
                        <span className="ui-register-group-tools">
                          {styleData && (() => {
                            if (styleData.dayBalance) {
                              return (
                                <DayClosingBalance
                                  className="ui-register-group-net"
                                  date={transaction.transactionDate}
                                  closing={styleData.dayBalance}
                                  currencyCode={transaction.currencyCode}
                                  direction={registerDirection}
                                  basis={startingBalanceBasis}
                                />
                              );
                            }
                            const dayNet = styleData.dayNet.get(transaction.transactionDate);
                            return (
                              <span className="ui-register-group-net">
                                {dayNet ? (
                                  <PartialTotal total={dayNet.total} displayCurrency={dayNet.currency}>
                                    {formatCurrency(dayNet.total.value, dayNet.currency)}
                                  </PartialTotal>
                                ) : (
                                  formatCurrency(0, transaction.currencyCode)
                                )}
                              </span>
                            );
                          })()}
                        </span>
                      </th>
                    </tr>
                  )}
                  {index === todayDividerIndex && (
                    <tr>
                      {/* In the wrapped phone layout every header and body row
                          spans one column, so the divider does too; the tier
                          table keeps its full-width span. */}
                      <td colSpan={wrapped ? 1 : moneyList ? moneyRegisterColumnCount({ showAccount: !isSingleAccountView, hidden: hiddenColumns, showRunningBalance, selectionMode }) : colCount} className="px-0 py-0">
                        <div className="flex items-center gap-3 px-4 py-1.5">
                          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
                          <span className="text-xs font-medium text-blue-500 dark:text-blue-400 uppercase tracking-wider whitespace-nowrap">{t('list.today')}</span>
                          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
                        </div>
                      </td>
                    </tr>
                  )}
                  {moneyList && inlineEntry?.rowId === transaction.id ? (
                    renderInlineEntry()
                  ) : moneyList ? (
                    <MoneyRegisterRow
                      transaction={transaction}
                      index={index}
                      allDetails={moneyAllDetails}
                      isSingleAccountView={isSingleAccountView}
                      hidden={hiddenColumns}
                      showRunningBalance={showRunningBalance}
                      runningBalance={runningBalances.get(transaction.id)}
                      displayAmount={displayAmounts.get(transaction.id)}
                      isDeleting={deletingId === transaction.id}
                      isActive={!!activeTransactionId && transaction.id === activeTransactionId}
                      formatDate={formatDate}
                      compactDates={compactMobileDates}
                      formatCompactDate={formatCompactDate}
                      formatBalance={formatBalance}
                      onRowClick={handleRowClick}
                      onLongPressStart={handleLongPressStart}
                      onLongPressStartTouch={handleLongPressStartTouch}
                      onLongPressEnd={handleLongPressEnd}
                      onTouchMove={handleTouchMove}
                      onContextMenu={handleContextMenu}
                      onPayeeClick={onPayeeClick}
                      onTransferClick={canOpenLinkedRow(transaction) ? handleGoToLinked : undefined}
                      onCategoryClick={onCategoryClick}
                      onTagClick={onTagClick}
                      onCycleStatus={handleCycleStatus}
                      onOpenAttachments={isReadersOwnRow(transaction) ? setAttachmentsOf : undefined}
                      onEdit={rowOnEdit}
                      onDuplicate={onDuplicate}
                      onScheduleRecurring={onScheduleRecurring}
                      onShareExpense={canShareRow(transaction) ? onShareExpense : undefined}
                      onConfirmAmount={canConfirmAmountRow(transaction) ? onConfirmAmount : undefined}
                      onDeleteClick={handleDeleteClick}
                      hideDelete={rowHideDelete}
                      selectionMode={selectionMode}
                      isSelected={rowSelected}
                      onToggleSelection={selectionMode ? () => onToggleSelection?.(transaction.id) : undefined}
                      categoryColorMap={categoryColorMap}
                      categoryIconMap={categoryIconMap}
                      categoryLabelMap={categoryLabelMap}
                      budgetStatusMap={budgetStatusMap}
                      isFuture={isFuture}
                      isHighlighted={!!highlightTransactionId && transaction.id === highlightTransactionId}
                      scheduled={scheduled}
                    />
                  ) : (
                    <TransactionRow
                      transaction={transaction}
                      index={index}
                      density={density}
                      cellPadding={cellPadding}
                      isSingleAccountView={isSingleAccountView}
                      filteredColumns={filteredColumns}
                      wrapped={wrapped}
                      showRunningBalance={showRunningBalance}
                      balanceBasis={startingBalanceBasis}
                      runningBalance={runningBalances.get(transaction.id)}
                      displayAmount={displayAmounts.get(transaction.id)}
                      isDeleting={deletingId === transaction.id}
                      formatDate={formatDate}
                      compactDates={compactMobileDates}
                      formatCompactDate={formatCompactDate}
                      formatAmount={formatAmount}
                      formatBalance={formatBalance}
                      onRowClick={handleRowClick}
                      onLongPressStart={handleLongPressStart}
                      onLongPressStartTouch={handleLongPressStartTouch}
                      onLongPressEnd={handleLongPressEnd}
                      onTouchMove={handleTouchMove}
                      onContextMenu={handleContextMenu}
                      onPayeeClick={onPayeeClick}
                      onTransferClick={canOpenLinkedRow(transaction) ? handleGoToLinked : undefined}
                      onCategoryClick={onCategoryClick}
                      onTagClick={onTagClick}
                      onCycleStatus={handleCycleStatus}
                      onOpenAttachments={isReadersOwnRow(transaction) ? setAttachmentsOf : undefined}
                      onEdit={rowOnEdit}
                      onDuplicate={onDuplicate}
                      onScheduleRecurring={onScheduleRecurring}
                      onShareExpense={canShareRow(transaction) ? onShareExpense : undefined}
                      onConfirmAmount={canConfirmAmountRow(transaction) ? onConfirmAmount : undefined}
                      onDeleteClick={handleDeleteClick}
                      hideDelete={rowHideDelete}
                      selectionMode={selectionMode}
                      isSelected={rowSelected}
                      onToggleSelection={selectionMode ? () => onToggleSelection?.(transaction.id) : undefined}
                      categoryColorMap={categoryColorMap}
                      categoryIconMap={categoryIconMap}
                      categoryLabelMap={categoryLabelMap}
                      budgetStatusMap={budgetStatusMap}
                      isFuture={isFuture}
                      isHighlighted={!!highlightTransactionId && transaction.id === highlightTransactionId}
                      showFxColumns={showFxColumns}
                      hidden={tableHidden}
                      hideMemo={hiddenColumns.has('description')}
                      uiStyle={uiStyle}
                      groupedByDate={groupedByDate}
                      scheduled={scheduled}
                    />
                  )}
                </React.Fragment>
              );
            })}
            {newInlineEntry && newInlineEntryAtBottom && newInlineEntry}
          </tbody>
          {groupedByDate && !wrapped && styleData && (
            <FolioRegisterFoot
              totals={styleData.totals}
              cellPadding={cellPadding}
              selectionMode={selectionMode}
              isSingleAccountView={isSingleAccountView}
              filteredColumns={filteredColumns}
              showRunningBalance={showRunningBalance}
              hidden={tableHidden}
            />
          )}
        </table>
      </div>
      )}
      {groupedByDate && !wrapped && (
        <p className="ui-register-legend">
          <span><span className="ui-register-mark">{t('list.folio.markCleared')}</span> {t('list.folio.legendCleared')}</span>
          <span><span className="ui-register-mark">{t('list.folio.markReconciled')}</span> {t('list.folio.legendReconciled')}</span>
        </p>
      )}

      {/* A hideable header's long-press / right-click sheet: "Hide column". */}
      {columnHeaderSheet}

      {/* Long-press Action Sheet */}
      <TransactionActionSheet
        isOpen={actionSheet.isOpen}
        transaction={actionSheet.transaction}
        formatDate={formatDate}
        onClose={handleActionSheetClose}
        onEdit={onEdit}
        onDuplicate={onDuplicate}
        linkedTargets={actionSheet.transaction ? linkedTargetsOf(actionSheet.transaction) : undefined}
        onGoToLinked={handleGoToLinked}
        onGoToRegister={onGoToRegister}
        onScheduleRecurring={onScheduleRecurring}
        onShareExpense={
          actionSheet.transaction && canShareRow(actionSheet.transaction)
            ? onShareExpense
            : undefined
        }
        onConfirmAmount={
          actionSheet.transaction && canConfirmAmountRow(actionSheet.transaction)
            ? onConfirmAmount
            : undefined
        }
        onDeleteClick={handleDeleteClick}
        onDateFilterClick={onDateFilterClick}
        onAccountFilterClick={onAccountFilterClick}
        onPayeeFilterClick={onPayeeFilterClick}
        onCategoryClick={onCategoryClick}
        onTagFilterClick={onTagClick}
        categoryLabelMap={categoryLabelMap}
      />

      {attachmentsOf && (
        <TransactionAttachmentsDialog transaction={attachmentsOf} onClose={closeAttachments} />
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={deleteConfirm.isOpen}
        title={
          deleteConfirm.transaction?.linkedInvestmentTransactionId
            ? t('list.delete.investmentTitle')
            : splitParent
              ? t('list.delete.splitLegTitle')
              : deleteConfirm.transaction?.isTransfer
                ? t('list.delete.transferTitle')
                : t('list.delete.transactionTitle')
        }
        message={
          (deleteConfirm.transaction?.linkedInvestmentTransactionId
            ? t('list.delete.investmentMessage')
            : splitParent
              ? t('list.delete.splitLegMessage', {
                  hasPayee: splitParent.payeeName ? 'true' : 'false',
                  payee: splitParent.payeeName ?? '',
                  date: formatDate(splitParent.transactionDate),
                })
              : deleteConfirm.transaction?.isTransfer
                ? t('list.delete.transferMessage')
                : t('list.delete.transactionMessage')) +
          (deleteConfirm.transaction?.status === TransactionStatus.RECONCILED
            ? ` ${t('list.delete.reconciledWarning')}`
            : '')
        }
        confirmLabel={tc('delete')}
        cancelLabel={tc('cancel')}
        variant="danger"
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
      />
    </div>
  );
}
