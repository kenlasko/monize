'use client';

import { memo, useState, useRef, useEffect, useCallback, type JSX } from 'react';
import { useTranslations } from 'next-intl';
import { ACTION_LABEL_KEYS } from '@/components/securities/detail/bond-labels';
import { figuresUnknown, unknownPairs } from '@/components/budgets/utils/line-completeness';
import { useBudgetPartialReason } from '@/hooks/useBudgetPartialReason';
import { useClickOutside } from '@/hooks/useClickOutside';
import { createPortal } from 'react-dom';
import { getIconComponent } from '@/components/ui/IconPicker';
import { HOVER_ROW_ON_PAGE } from '@/components/ui/Card';
import { CategoryPill } from '@/components/transactions/CategoryPill';
import { registerDateColumnPadding } from '@/components/transactions/register-date-columns';
import {
  registerColumnClass,
  REGISTER_DESCRIPTION_CELL_FLEX,
  REGISTER_PAYEE_CELL_FLOOR,
  REGISTER_PAYEE_NAME_CAP,
  registerPayeeLayout,
} from '@/components/transactions/register-columns';
import { PayeeLogo } from '@/components/payees/PayeeLogo';
import { DeliveryStatusBadge, rowHasDeliveries } from '@/components/deliveries/DeliveryStatusBadge';
import { Transaction, TransactionSplit, TransactionStatus } from '@/types/transaction';
import { StatusCellButton } from '@/components/transactions/StatusCellButton';
import { CategoryBudgetStatus } from '@/types/budget';
import { DensityLevel } from '@/hooks/useTableDensity';
import { HIGHLIGHT_FLASH, HIGHLIGHT_FLASH_CELL, useScrollIntoViewWhen } from '@/hooks/useHighlightTarget';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import { foreignTransactionFee } from '@/lib/fx-fees';
import { transferDirection } from '@/lib/transfer-label';
import { usePayeeDisplay } from '@/hooks/usePayeeDisplay';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useLocalizedAmount } from '@/hooks/useLocalizedAmount';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { WarrantyBadge, rowHasWarranties } from '@/components/transactions/WarrantyBadge';
import { AttachmentBadge } from '@/components/transactions/AttachmentBadge';
import { CalendarIcon, DocumentDuplicateIcon } from '@heroicons/react/24/outline';
import { ActionIcon, TONE_TEXT_CLASS } from '@/components/ui/row-actions';
import { ProvisionalAmountBadge } from '@/components/transactions/ProvisionalAmountBadge';
import { isProvisionalAmount } from '@/lib/provisional-amount';
import { Badge } from '@/components/ui/Badge';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { ScheduledRowBadge } from '@/components/transactions/ScheduledRowBadge';
import type { ScheduledRegisterRow } from '@/lib/scheduled-register-rows';
import { registerSplitsAmount, type UiStyle } from '@/lib/ui-styles';

/**
 * The default for `hidden`: nothing hidden. A module constant so a caller
 * that omits the prop hands the memoised row the same reference every render.
 */
/** Folio's category is plain text with the room to name the whole "Parent: Child". */
const LEDGER_CATEGORY_MAX_WIDTH = 'max-w-[24rem]';

/** The capsule's room for "Parent: Child". */
const CAPSULE_CATEGORY_MAX_WIDTH = 'max-w-[240px]';

const NO_HIDDEN_COLUMNS: ReadonlySet<string> = new Set();

function describeInvestmentSplit(
  split: TransactionSplit,
  uncategorizedLabel: string,
  actionLabel: (action: string) => string,
): string {
  const inv = split.investmentTransaction;
  if (!inv) return uncategorizedLabel;
  const action = actionLabel(inv.action);
  const symbol = inv.security?.symbol;
  return symbol ? `${action}: ${symbol}` : action;
}

/**
 * What a split line is, as the register names it: the transfer account with
 * the arrow its own sign points, the investment action and symbol, or the
 * category's full "Parent: Child" path, else Uncategorized. One answer for the
 * Normal row's inline lines and the Compact / Dense tooltip.
 */
function splitLineLabel(
  split: TransactionSplit,
  uncategorizedLabel: string,
  actionLabel: (action: string) => string,
  categoryLabelMap: Map<string, string> | undefined,
): string {
  if (split.transferAccount) {
    return transferDirection(split.amount) === 'to'
      ? `\u2192 ${split.transferAccount.name}`
      : `${split.transferAccount.name} \u2192`;
  }
  if (split.investmentTransaction) {
    return describeInvestmentSplit(split, uncategorizedLabel, actionLabel);
  }
  return (
    (split.category ? (categoryLabelMap?.get(split.category.id) ?? split.category.name) : '') ||
    uncategorizedLabel
  );
}

/** A split line's amount as a number, or null when the payload did not carry one. */
function splitLineAmount(split: TransactionSplit): number | null {
  const raw: unknown = split.amount;
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * The register's row actions are icons at every density, named by their
 * `aria-label` and explained by their `title`: words in the sticky Actions
 * column made it the widest column on the row, and an over-wide row scrolls
 * Amount out from behind it. The icons are the shared row-action set, so a
 * verb looks the same here as in every other list.
 */
const REGISTER_ACTION_BUTTON =
  'inline-flex items-center justify-center p-1 rounded align-middle hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed';

function registerActionIconClass(density: DensityLevel): string {
  return density === 'dense' ? 'w-3.5 h-3.5' : 'w-4 h-4';
}

/** Keep the portalled share action from opening the row's editor or action sheet. */
const STOP_ROW_PRESS = {
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
  onContextMenu: (e: React.MouseEvent) => e.stopPropagation(),
};

function CopyDropdown({ density, onDuplicate, onScheduleRecurring, onShareExpense }: {
  density: DensityLevel;
  onDuplicate?: () => void;
  onScheduleRecurring?: () => void;
  onShareExpense?: () => void;
}) {
  const t = useTranslations('transactions');
  const ts = useTranslations('sharedExpenses');
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPos, setDropdownPos] = useState({ top: 0, left: 0 });

  const updatePosition = useCallback(() => {
    if (buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setDropdownPos({ top: rect.bottom + 4, left: rect.right });
    }
  }, []);

  useClickOutside([dropdownRef, buttonRef], () => setIsOpen(false), { enabled: isOpen });

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const handleScroll = () => setIsOpen(false);
    window.addEventListener('scroll', handleScroll, true);
    return () => window.removeEventListener('scroll', handleScroll, true);
  }, [isOpen, updatePosition]);

  // If only one action is available, render a simple button
  if (onDuplicate && !onScheduleRecurring && !onShareExpense) {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onDuplicate(); }}
        className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.neutral}`}
        title={t('row.copyOptions.duplicateTitle')}
        aria-label={t('row.copyOptions.copy')}
      >
        <ActionIcon name="duplicate" className={registerActionIconClass(density)} />
      </button>
    );
  }

  return (
    <div className="relative inline-block">
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => { e.stopPropagation(); setIsOpen(prev => !prev); }}
        className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.neutral}`}
        title={t('row.copyOptions.title')}
        aria-label={t('row.copyOptions.copy')}
        aria-haspopup="menu"
        aria-expanded={isOpen}
      >
        <ActionIcon name="duplicate" className={registerActionIconClass(density)} />
      </button>
      {isOpen && createPortal(
        <div ref={dropdownRef} className="fixed z-50 w-56 rounded-md shadow-lg bg-white dark:bg-gray-800 ring-1 ring-black/5 dark:ring-white/10 py-1" style={{ top: dropdownPos.top, left: dropdownPos.left, transform: 'translateX(-100%)' }}>
          {onDuplicate && (
            <button
              onClick={(e) => { e.stopPropagation(); setIsOpen(false); onDuplicate(); }}
              className="w-full px-3 py-2 text-left text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2"
            >
              <DocumentDuplicateIcon className="w-4 h-4 text-gray-400" aria-hidden="true" />
              {t('row.copyOptions.duplicate')}
            </button>
          )}
          {onScheduleRecurring && (
            <button
              onClick={(e) => { e.stopPropagation(); setIsOpen(false); onScheduleRecurring(); }}
              className="w-full px-3 py-2 text-left text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2 whitespace-nowrap"
            >
              <CalendarIcon className="w-4 h-4 shrink-0 text-gray-400" aria-hidden="true" />
              {t('row.copyOptions.scheduleRecurring')}
            </button>
          )}
          {onShareExpense && (
            <button
              onClick={(event) => { event.stopPropagation(); setIsOpen(false); onShareExpense(); }}
              {...STOP_ROW_PRESS}
              className="w-full px-3 py-2 text-left text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 whitespace-nowrap"
            >
              {ts('splitWithPeople')}
            </button>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}

export interface TransactionRowProps {
  transaction: Transaction;
  index: number;
  density: DensityLevel;
  cellPadding: string;
  isSingleAccountView: boolean;
  /**
   * Render the row as a wrapped two-line card instead of the tier table's
   * cells. The list sets it for phones at Normal density only (Model B: on a
   * phone the density toggle picks the layout); every other width and level
   * renders the tier row below, unchanged.
   */
  wrapped?: boolean;
  showRunningBalance?: boolean;
  runningBalance: number | undefined;
  /** When set, a filter has reduced which splits are visible.  Show this
   *  amount instead of the full transaction amount and flag as partial. */
  displayAmount?: number;
  isDeleting: boolean;
  formatDate: (date: string) => string;
  /**
   * Drop the year from the Date column, at every width. On phones this hands
   * the freed width to the payee; on wider screens it is simply the user's
   * chosen date view. The long-press action sheet still shows the full date,
   * so the year stays reachable.
   */
  compactDates?: boolean;
  /** Day and month in the user's own ordering (useDateFormat's formatDateWithoutYear). */
  formatCompactDate?: (date: string) => string;
  formatAmount: (amount: number, currencyCode?: string) => JSX.Element;
  formatBalance: (balance: number, currencyCode?: string) => JSX.Element;
  onRowClick: (transaction: Transaction) => void;
  onLongPressStart: (transaction: Transaction, e: React.MouseEvent) => void;
  onLongPressStartTouch: (transaction: Transaction, e: React.TouchEvent) => void;
  onLongPressEnd: () => void;
  onTouchMove: (e: React.TouchEvent) => void;
  onContextMenu: (transaction: Transaction, e: React.MouseEvent) => void;
  onPayeeClick?: (payeeId: string) => void;
  onTransferClick?: (linkedAccountId: string, linkedTransactionId: string) => void;
  onCategoryClick?: (categoryId: string) => void;
  onTagClick?: (tagId: string) => void;
  onCycleStatus: (transaction: Transaction) => void;
  /** Joint accounts: hides the delete button when the grant lacks delete. */
  hideDelete?: boolean;
  onEdit?: (transaction: Transaction) => void;
  onDuplicate?: (transaction: Transaction) => void;
  onScheduleRecurring?: (transaction: Transaction) => void;
  onShareExpense?: (transaction: Transaction) => void;
  /**
   * Confirm a provisional amount as it stands. The button shows only on a
   * provisional row, and only when the list passes this (a row the reader
   * may confirm); the phone card offers it from the action sheet instead.
   */
  onConfirmAmount?: (transaction: Transaction) => void;
  onDeleteClick: (transaction: Transaction) => void;
  isSelected?: boolean;
  selectionMode?: boolean;
  onToggleSelection?: () => void;
  categoryColorMap?: Map<string, string | null>;
  /** Inherited-aware icon per category id; see buildCategoryIconMap. */
  categoryIconMap?: Map<string, string | null>;
  /**
   * "Parent: Child" per category id (`buildCategoryLabelMap`): the joined row
   * carries only the category's own name. Folio's ledger form names the full
   * path, as the Pebble register does; the filled pill keeps the short name.
   */
  categoryLabelMap?: Map<string, string>;
  budgetStatusMap?: Record<string, CategoryBudgetStatus>;
  isFuture?: boolean;
  /** Flash and scroll to this row (e.g. when arriving from a deep link). */
  isHighlighted?: boolean;
  /** Render the foreign-currency columns (paid currency, paid amount, fee paid). */
  showFxColumns?: boolean;
  /**
   * The register's hidden columns (`useHiddenColumns('transactions').hidden`,
   * read once by the list and passed down as the set itself, which keeps its
   * reference while the preference is unchanged so this memoised row is not
   * re-rendered by a fresh callback). A hidden column's cell is absent from
   * the DOM at every width -- never hidden by a class -- in the tier row and
   * the phone card alike; the width tiers go on deciding whether what is left
   * fits. Omitted means nothing hidden.
   */
  hidden?: ReadonlySet<string>;
  /**
   * The reader has hidden Description. Folio always leaves the column out of
   * `hidden` (the memo is printed inline after the payee), so the set alone
   * cannot say the reader asked for the text gone too.
   */
  hideMemo?: boolean;
  /**
   * The active UI style. Only 'folio' and 'money' change this row
   * (`registerSplitsAmount`): Payment and Deposit columns in place of Amount,
   * the memo inline after the payee, a status mark, and ruled money columns.
   * Anything else draws the standard row.
   */
  uiStyle?: UiStyle;
  /** The list draws this row's date as a group row above it, so the Date cell is omitted. */
  groupedByDate?: boolean;
  /**
   * The row is a scheduled occurrence from Bills & Deposits drawn as a
   * projection, not a posted transaction (issue #3131). It is marked as such,
   * cannot be selected, has no status, and its one action opens the
   * occurrence's choices through `onRowClick`.
   */
  scheduled?: ScheduledRegisterRow;
}

export const TransactionRow = memo(function TransactionRow({
  transaction,
  index,
  density,
  cellPadding,
  isSingleAccountView,
  wrapped = false,
  showRunningBalance = isSingleAccountView,
  runningBalance,
  displayAmount,
  isDeleting,
  formatDate,
  compactDates,
  formatCompactDate,
  formatAmount,
  formatBalance,
  onRowClick,
  onLongPressStart,
  onLongPressStartTouch,
  onLongPressEnd,
  onTouchMove,
  onContextMenu,
  onPayeeClick,
  onTransferClick,
  onCategoryClick,
  onTagClick,
  onCycleStatus,
  hideDelete,
  onEdit,
  onDuplicate,
  onScheduleRecurring,
  onShareExpense,
  onConfirmAmount,
  onDeleteClick,
  isSelected,
  selectionMode,
  onToggleSelection,
  categoryColorMap,
  categoryIconMap,
  categoryLabelMap,
  budgetStatusMap,
  isFuture,
  isHighlighted,
  showFxColumns = false,
  hidden = NO_HIDDEN_COLUMNS,
  hideMemo = false,
  uiStyle = 'standard',
  groupedByDate = false,
  scheduled,
}: TransactionRowProps) {
  // Folio and Money split Amount into Payment / Deposit; the foreign-currency
  // fee surface keeps its own columns, so it keeps one Amount.
  const splitAmount = registerSplitsAmount(uiStyle) && !showFxColumns;
  const compactPadding = registerDateColumnPadding(compactDates);
  // True for every column not hidden, structural ones included; the register
  // column guard reads the `isVisible('<id>') &&` gates out of this file.
  const isVisible = (id: string) => !hidden.has(id);
  const payeeLayout = registerPayeeLayout(density, isVisible('description'));
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const tb = useTranslations('budgets');
  const tInv = useTranslations('investments');
  // An investment split names its action by the investment screens' own label.
  const investmentActionLabel = (action: string): string => {
    const key = ACTION_LABEL_KEYS[action];
    return key === undefined ? action : tInv(`transactionList.${key}`);
  };
  const partialReasonOf = useBudgetPartialReason();
  const { formatCurrency, formatPercent } = useNumberFormat();
  // Read-only amounts, grouped in the user's number locale (en-US unchanged).
  const formatAmountLocal = useLocalizedAmount();
  const isVoid = transaction.status === TransactionStatus.VOID;
  const hasWarranties = rowHasWarranties(transaction);
  // A projected row reads as one at a glance: italic on a purple tint, beside
  // the Scheduled badge, never the plain look of a posted future-dated row.
  const scheduledRowClass = scheduled ? 'italic bg-purple-50/60 dark:bg-purple-900/10' : '';
  // The sticky Actions cell must stay opaque (cells scroll under it), so it
  // cannot take the row's translucent tint: it takes the same tint already
  // composited over the tbody's white / gray-900, which reads identically.
  const stickyCellBg = isSelected
    ? 'bg-blue-50 dark:bg-blue-900/20'
    : scheduled
      ? 'bg-[color-mix(in_srgb,var(--color-purple-50)_60%,var(--color-white))] dark:bg-[color-mix(in_srgb,var(--color-purple-900)_10%,var(--color-gray-900))]'
      : density !== 'normal' && index % 2 === 1
        ? 'bg-gray-50 dark:bg-table-stripe-dark'
        : 'bg-white dark:bg-gray-900';

  // When this row is the deep-link target, scroll it into view once it mounts
  // and keep it there while the page above it settles, so the user lands on
  // it rather than hunting through the page.
  const rowRef = useScrollIntoViewWhen<HTMLTableRowElement>(!!isHighlighted);
  // Prefer the denormalized payeeName, then the linked payee's name (a
  // transaction with only payeeId set still shows its payee), then -- for a
  // transfer leg with no payee at all -- the label resolved from the linked
  // account's current name, localized (issue #1214).
  const payeeDisplay = usePayeeDisplay();
  const payeeLabel = payeeDisplay(transaction);

  // Fee paid, as a positive cost in the account currency. 0 means no fee
  // applied (e.g. recorded before the account's fee percentage was configured).
  const fxFeePaid = showFxColumns ? foreignTransactionFee(transaction) : 0;
  const categoryColor = transaction.category
    ? (categoryColorMap?.get(transaction.category.id) ?? transaction.category.color)
    : null;
  // Same inheritance as the colour: the joined row carries only its own icon,
  // so a child of an icon-bearing parent needs the map to show one.
  const categoryIcon = transaction.category
    ? (categoryIconMap?.get(transaction.category.id) ?? transaction.category.icon)
    : null;
  // Every style names the whole "Parent: Child" path; the capsule is wider
  // than it was so the path fits, and truncates with the title as a fallback.
  const categoryPillName = transaction.category
    ? (categoryLabelMap?.get(transaction.category.id) ?? transaction.category.name)
    : '';
  const ledgerMaxWidth = splitAmount ? LEDGER_CATEGORY_MAX_WIDTH : CAPSULE_CATEGORY_MAX_WIDTH;

  // Phone + Normal density: one wrapped card per row instead of the tier
  // table's cells (see the `wrapped` prop). It is a LAYOUT mode, not a
  // different set of facts -- every value below is the same value the tier
  // branch renders, from the same helper. Edit/Copy/Delete are deliberately
  // absent: on a phone those live in the long-press action sheet the same
  // handlers below open. Description, Ref # and the three FX columns are left
  // out to keep the card to two lines -- three when the row carries tags,
  // which take a line of their own under the category. Attachments keep
  // their place left of the category, but only on a row that has some.
  if (wrapped) {
    return (
      <tr
        ref={rowRef}
        onClick={() => onRowClick(transaction)}
        onContextMenu={(e) => onContextMenu(transaction, e)}
        onMouseDown={(e) => onLongPressStart(transaction, e)}
        onMouseUp={onLongPressEnd}
        onMouseLeave={onLongPressEnd}
        onTouchStart={(e) => onLongPressStartTouch(transaction, e)}
        onTouchMove={onTouchMove}
        onTouchEnd={onLongPressEnd}
        onTouchCancel={onLongPressEnd}
        data-band={index % 2}
        data-scheduled={scheduled ? 'true' : undefined}
        className={`ui-register-row group ${HOVER_ROW_ON_PAGE} select-none touch-manipulation ${scheduled ? scheduledRowClass : 'bg-white dark:bg-gray-900'} ${isVoid ? 'opacity-50' : ''} ${isFuture && !isVoid && !scheduled ? 'opacity-60' : ''} ${onEdit || scheduled ? 'cursor-pointer' : ''} ${isSelected ? 'bg-blue-50 dark:bg-blue-900/20' : ''} ${isHighlighted ? HIGHLIGHT_FLASH : ''}`}
      >
        <td className="p-0">
          <div className={`px-4 py-3 grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 items-start ${groupedByDate ? 'ui-register-card-grouped' : ''}`}>
            <div className="ui-register-card-lead flex items-center gap-2">
              {selectionMode && !scheduled && (
                <span onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={isSelected || false}
                    onChange={() => onToggleSelection?.()}
                    className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 h-4 w-4 cursor-pointer"
                  />
                </span>
              )}
              {!groupedByDate && (
              <span
                className={`flex items-center gap-1.5 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 ${isVoid ? 'line-through' : ''}`}
              >
                {compactDates && formatCompactDate ? (
                  <span title={formatDate(transaction.transactionDate)}>
                    {formatCompactDate(transaction.transactionDate)}
                  </span>
                ) : (
                  formatDate(transaction.transactionDate)
                )}
              </span>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {/* The card has room for the brand badge at every phone width,
                    so unlike the tier cell it is not dropped here. */}
                {payeeLabel && (
                  <PayeeLogo payee={transaction.payee} name={payeeLabel} size={20} />
                )}
                {transaction.payeeId && onPayeeClick ? (
                  <button
                    onClick={(e) => { e.stopPropagation(); onPayeeClick(transaction.payeeId!); }}
                    className={`text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 hover:underline block truncate text-left ${isVoid ? 'line-through' : ''}`}
                    title={t('list.row.viewPayeeTitle', { name: payeeLabel ?? '' })}
                  >
                    {payeeLabel || '-'}
                  </button>
                ) : (
                  <div
                    className={`text-sm font-medium text-gray-900 dark:text-gray-100 truncate ${isVoid ? 'line-through' : ''}`}
                    title={payeeLabel || undefined}
                  >
                    {payeeLabel || '-'}
                  </div>
                )}
                {scheduled && <ScheduledRowBadge overdue={scheduled.occurrence.overdue} />}
                {rowHasDeliveries(transaction) && <DeliveryStatusBadge transaction={transaction} />}
              </div>
            </div>
            <div
              className={`text-right whitespace-nowrap text-sm font-medium ${isVoid ? 'line-through' : ''}`}
            >
              {displayAmount !== undefined ? (
                <span className="inline-flex flex-col items-end">
                  <span className="inline-flex items-center gap-1 justify-end">
                  {formatAmount(displayAmount, transaction.currencyCode)}
                  <span className="text-purple-500 dark:text-purple-400 text-xs font-normal">*</span>
                  </span>
                  {/* What the asterisk means is written out, not left to a hover-only title. */}
                  <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                  {t('list.row.filteredAmountTitle', { amount: formatAmountLocal(Math.abs(transaction.amount), getDecimalPlacesForCurrency(transaction.currencyCode)) })}
                  </span>
                </span>
              ) : (
                formatAmount(transaction.amount, transaction.currencyCode)
              )}
              {!showFxColumns &&
                transaction.originalCurrencyCode &&
                transaction.originalAmount !== null && (
                  <div className="text-xs font-normal text-gray-500 dark:text-gray-400">
                    {transaction.originalCurrencyCode}{' '}
                    {formatAmountLocal(
                      Math.abs(Number(transaction.originalAmount)),
                      getDecimalPlacesForCurrency(transaction.originalCurrencyCode),
                    )}
                  </div>
                )}
              <ProvisionalAmountBadge transaction={transaction} />
            </div>
            <div className="col-span-3 flex flex-wrap items-center gap-1.5">
              {/* Structural, not responsive, exactly as in the tier row: a
                  single-account page never repeats its own title. */}
              {!isSingleAccountView && (
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {transaction.account?.name || '-'}
                </span>
              )}
              {/* Attachments, and the warranty shield beside them, sit left
                  of the category, as the tier table's column does (both under
                  the Attachments column's gate). A row with neither renders
                  nothing here -- not the tier cell's dash, and no empty
                  element either -- so the category stays flush to the card's
                  left edge. */}
              {isVisible('attachments') && (
                <>
                  {transaction.attachmentCount && transaction.attachmentCount > 0 ? (
                    <AttachmentBadge count={transaction.attachmentCount} />
                  ) : null}
                  {hasWarranties ? <WarrantyBadge count={transaction.warrantyCount!} /> : null}
                </>
              )}
              {transaction.linkedInvestmentTransactionId ? (
                // No `title` here, unlike the tier cell: a hover tooltip is
                // unreachable on a phone, and the pill's own label already
                // says what it says.
                <Badge variant="green">{t('list.row.investmentLabel')}</Badge>
              ) : transaction.isTransfer ? (
                <>
                  {transaction.category && (
                    <CategoryPill
                      ledger={splitAmount}
                      name={categoryPillName}
                      color={categoryColor}
                      icon={categoryIcon}
                      density={density}
                      maxWidthClass={ledgerMaxWidth}
                      title={
                        onCategoryClick
                          ? t('list.row.filterByCategory', { name: categoryPillName })
                          : undefined
                      }
                      onClick={
                        onCategoryClick
                          ? (e) => { e.stopPropagation(); onCategoryClick(transaction.category!.id); }
                          : undefined
                      }
                    />
                  )}
                  {onTransferClick && transaction.linkedTransaction?.account?.id && transaction.linkedTransactionId ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onTransferClick(transaction.linkedTransaction!.account!.id, transaction.linkedTransactionId!);
                      }}
                      className="inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 truncate max-w-[160px] hover:bg-blue-200 dark:hover:bg-blue-800 transition-colors px-2 py-1"
                      title={t('list.row.transferTitle', { direction: transferDirection(transaction.amount), name: transaction.linkedTransaction.account.name })}
                    >
                      {transferDirection(transaction.amount) === 'to'
                        ? `\u2192 ${transaction.linkedTransaction.account.name}`
                        : `${transaction.linkedTransaction.account.name} \u2192`}
                    </button>
                  ) : (
                    <span
                      className="inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 truncate max-w-[160px] px-2 py-1"
                      title={transaction.linkedTransaction?.account?.name
                        ? t('list.row.transferTitle', { direction: transferDirection(transaction.amount), name: transaction.linkedTransaction.account.name })
                        : t('list.row.transfer')}
                    >
                      {transaction.linkedTransaction?.account?.name
                        ? (transferDirection(transaction.amount) === 'to'
                            ? `\u2192 ${transaction.linkedTransaction.account.name}`
                            : `${transaction.linkedTransaction.account.name} \u2192`)
                        : t('list.row.transfer')}
                    </span>
                  )}
                </>
              ) : transaction.isSplit ? (
                <span className="inline-flex text-xs leading-5 font-semibold rounded-full bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200 px-2 py-1">
                  {t('list.row.split')}{transaction.splits ? ` (${transaction.splits.length})` : ''}
                </span>
              ) : transaction.category ? (
                <CategoryPill
                  ledger={splitAmount}
                  name={categoryPillName}
                  color={categoryColor}
                  icon={categoryIcon}
                  density={density}
                  maxWidthClass={ledgerMaxWidth}
                  title={
                    onCategoryClick
                      ? t('list.row.filterByCategory', { name: categoryPillName })
                      : undefined
                  }
                  onClick={
                    onCategoryClick
                      ? (e) => { e.stopPropagation(); onCategoryClick(transaction.category!.id); }
                      : undefined
                  }
                />
              ) : null}
              <span className="ml-auto flex items-center gap-2">
                {/* StatusCellButton stops the click itself, so it needs no
                    wrapper here -- the tier branch mounts it bare too. */}
                {isVisible('status') && !scheduled && (
                  <StatusCellButton
                    status={transaction.status}
                    dense={false}
                    onCycle={() => onCycleStatus(transaction)}
                    disabled={transaction.account?.isClosed === true}
                  />
                )}
                {showRunningBalance && (
                  <span className="text-right whitespace-nowrap text-sm font-medium">
                    <span className="block text-[10px] uppercase tracking-wide text-gray-400 dark:text-gray-500 leading-tight">
                      {t('list.header.balance')}
                    </span>
                    {runningBalance !== undefined
                      ? formatBalance(runningBalance, transaction.currencyCode)
                      : '-'}
                  </span>
                )}
              </span>
            </div>
            {/* Line 3, only when the row carries tags: under the category
                rather than beside it. Inline after the category, one tag was
                enough to push the status and balance onto a line of their
                own, so the card grew a line anyway -- with the pills and the
                figures interleaved. On their own line the tags wrap among
                themselves and line 2 keeps its shape. */}
            {isVisible('tags') && transaction.tags && transaction.tags.length > 0 && (
              <div className="col-span-3 flex flex-wrap items-center gap-1.5">
                {transaction.tags.map((tag) => onTagClick ? (
                  <button
                    key={tag.id}
                    onClick={(e) => { e.stopPropagation(); onTagClick(tag.id); }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium hover:opacity-80 transition-opacity"
                    style={{
                      backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
                      color: tag.color || '#6b7280',
                    }}
                    title={t('list.row.filterByTag', { name: tag.name })}
                  >
                    {tag.icon && (
                      <span className="w-3 h-3 flex-shrink-0 [&>svg]:w-3 [&>svg]:h-3">
                        {getIconComponent(tag.icon)}
                      </span>
                    )}
                    {tag.name}
                  </button>
                ) : (
                  <span
                    key={tag.id}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium"
                    style={{
                      backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
                      color: tag.color || '#6b7280',
                    }}
                    title={tag.name}
                  >
                    {tag.icon && (
                      <span className="w-3 h-3 flex-shrink-0 [&>svg]:w-3 [&>svg]:h-3">
                        {getIconComponent(tag.icon)}
                      </span>
                    )}
                    {tag.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr
      ref={rowRef}
      onClick={() => onRowClick(transaction)}
      onContextMenu={(e) => onContextMenu(transaction, e)}
      onMouseDown={(e) => onLongPressStart(transaction, e)}
      onMouseUp={onLongPressEnd}
      onMouseLeave={onLongPressEnd}
      onTouchStart={(e) => onLongPressStartTouch(transaction, e)}
      onTouchMove={onTouchMove}
      onTouchEnd={onLongPressEnd}
      onTouchCancel={onLongPressEnd}
      data-band={index % 2}
      data-scheduled={scheduled ? 'true' : undefined}
      className={`ui-register-row group ${HOVER_ROW_ON_PAGE} select-none touch-manipulation ${scheduled ? scheduledRowClass : density !== 'normal' && index % 2 === 1 ? 'bg-gray-50 dark:bg-table-stripe-dark' : 'bg-white dark:bg-gray-900'} ${isVoid ? 'opacity-50' : ''} ${isFuture && !isVoid && !scheduled ? 'opacity-60' : ''} ${onEdit || scheduled ? 'cursor-pointer' : ''} ${isSelected ? 'bg-blue-50 dark:bg-blue-900/20' : ''} ${isHighlighted ? HIGHLIGHT_FLASH : ''}`}
    >
      {selectionMode && (
        <td className={`${cellPadding} whitespace-nowrap w-10`} onClick={e => e.stopPropagation()}>
          {/* A projected occurrence is not a transaction a bulk command can act on. */}
          {!scheduled && (
          <input
            type="checkbox"
            checked={isSelected || false}
            onChange={() => onToggleSelection?.()}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 h-4 w-4 cursor-pointer"
          />
          )}
        </td>
      )}
      {!groupedByDate && (
      <td className={`${cellPadding} ${compactPadding.date} whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 ${isVoid ? 'line-through' : ''}`}>
        <span className={`flex items-center gap-1.5 ${isVoid ? 'line-through' : ''}`}>
          {compactDates && formatCompactDate ? (
            // The full date stays reachable without leaving the row: on
            // hover here, and in the long-press action sheet.
            <span title={formatDate(transaction.transactionDate)}>
              {formatCompactDate(transaction.transactionDate)}
            </span>
          ) : (
            formatDate(transaction.transactionDate)
          )}
        </span>
      </td>
      )}
      {/* Structural, not responsive: a single-account page omits the Account
          column entirely (see register-columns.ts). */}
      {!isSingleAccountView && (
        <td className={`${cellPadding} whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 ${isVoid ? 'line-through' : ''} ${registerColumnClass('account')}`}>
          {transaction.account?.name || '-'}
        </td>
      )}
      {/* Two things give the payee room when the year is hidden: this
          phone-width cap widens, and the inset between this column and the
          date closes (registerDateColumnPadding). It stays a cap, with the
          name wrapping or truncating below, so a long payee cannot push
          Amount off screen.
          REGISTER_PAYEE_CELL_FLOOR is the other half: Description's w-full is
          a claim on the whole table settled against this column's content, so
          without a floor a filtered register hands Description the width the
          payee was using (see register-columns.ts). */}
      <td className={`${cellPadding} ${compactPadding.payee} ${compactDates ? 'max-w-[160px]' : 'max-w-[100px]'} sm:max-w-none ${REGISTER_PAYEE_CELL_FLOOR} overflow-hidden ${splitAmount ? 'ui-register-payee' : ''}`}>
        {/* Normal wraps a long payee, Compact and Dense ellipsize it; neither
            lets it push Amount off screen (registerPayeeLayout). */}
        <div className={payeeLayout.container}>
          {/* Brand badge beside the name, never inside the button: the button's
              text is the payee name, and a decorative glyph in it changes what
              every textContent assertion reads. Hidden at dense, where the row
              is one line of data and a 20px chip per row is noise, and on
              phones, where the payee column has no width to spare. */}
          {density !== 'dense' && payeeLabel && (
            <PayeeLogo
              payee={transaction.payee}
              name={payeeLabel}
              size={20}
              className="max-sm:hidden"
            />
          )}
          {transaction.payeeId && onPayeeClick ? (
            <button
              onClick={(e) => { e.stopPropagation(); onPayeeClick(transaction.payeeId!); }}
              className={`ui-register-payee-name text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 hover:underline block ${payeeLayout.name} ${REGISTER_PAYEE_NAME_CAP} text-left ${isVoid ? 'line-through' : ''}`}
              title={t('list.row.viewPayeeTitle', { name: payeeLabel ?? '' })}
            >
              {payeeLabel || '-'}
            </button>
          ) : (
            <div
              className={`ui-register-payee-name text-sm font-medium text-gray-900 dark:text-gray-100 ${payeeLayout.name} ${REGISTER_PAYEE_NAME_CAP} ${isVoid ? 'line-through' : ''}`}
              title={payeeLabel || undefined}
            >
              {payeeLabel || '-'}
            </div>
          )}
          {scheduled && <ScheduledRowBadge overdue={scheduled.occurrence.overdue} />}
          {/* Hidden on phones like the brand badge: this tier row is what a phone
              draws at Compact and Dense, where the pill would take the payee's
              width (the Normal card above keeps it, on a line with room). */}
          {rowHasDeliveries(transaction) && (
            <DeliveryStatusBadge transaction={transaction} className="max-sm:hidden" />
          )}
          {splitAmount && !hideMemo && transaction.description && (
            <span className="ui-register-memo truncate text-sm" title={transaction.description}>
              {'\u00B7 '}<LinkifiedText text={transaction.description} />
            </span>
          )}
        </div>
      </td>
      <td className={`${cellPadding} ${density !== 'normal' ? 'whitespace-nowrap' : ''} ${registerColumnClass('category')}`}>
        {transaction.linkedInvestmentTransactionId ? (
          <Badge variant="green">{t('list.row.investmentLabel')}</Badge>
        ) : transaction.isTransfer ? (
          // A transfer shows where the money moved (the linked-account arrow
          // chip). When it also carries a spending category (e.g. a monthly
          // investment contribution surfaced in the category breakdown), show
          // the category chip alongside the arrow so the assigned category is
          // visible, not hidden behind the transfer chip.
          <span className="inline-flex items-center gap-1 flex-wrap">
            {transaction.category && (
              <CategoryPill
                ledger={splitAmount}
                name={categoryPillName}
                color={categoryColor}
                icon={categoryIcon}
                density={density}
                maxWidthClass={ledgerMaxWidth}
                title={
                  onCategoryClick
                    ? t('list.row.filterByCategory', { name: categoryPillName })
                    : undefined
                }
                onClick={
                  onCategoryClick
                    ? (e) => { e.stopPropagation(); onCategoryClick(transaction.category!.id); }
                    : undefined
                }
              />
            )}
            {onTransferClick && transaction.linkedTransaction?.account?.id && transaction.linkedTransactionId ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onTransferClick(transaction.linkedTransaction!.account!.id, transaction.linkedTransactionId!);
                }}
                className={`inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 truncate max-w-[160px] hover:bg-blue-200 dark:hover:bg-blue-800 transition-colors ${density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-1'}`}
                title={t('list.row.viewInAccountTitle', { name: transaction.linkedTransaction.account.name })}
              >
                {transferDirection(transaction.amount) === 'to'
                  ? `\u2192 ${transaction.linkedTransaction.account.name}`
                  : `${transaction.linkedTransaction.account.name} \u2192`}
              </button>
            ) : (
              <span
                className={`inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 truncate max-w-[160px] ${density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-1'}`}
                title={transaction.linkedTransaction?.account?.name
                  ? t('list.row.transferTitle', { direction: transferDirection(transaction.amount), name: transaction.linkedTransaction.account.name })
                  : t('list.row.transfer')}
              >
                {transaction.linkedTransaction?.account?.name
                  ? (transferDirection(transaction.amount) === 'to'
                      ? `\u2192 ${transaction.linkedTransaction.account.name}`
                      : `${transaction.linkedTransaction.account.name} \u2192`)
                  : t('list.row.transfer')}
              </span>
            )}
          </span>
        ) : transaction.isSplit ? (
          <div>
            {(() => {
              const pill = (
                <span className={`inline-flex text-xs leading-5 font-semibold rounded-full bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200 ${density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-1'}`}>
                  {transaction.splits
                    ? t('list.row.splitWithCount', { count: transaction.splits.length })
                    : t('list.row.split')}
                </span>
              );
              // Normal lists the lines under the pill; Compact and Dense keep
              // the row to one line, so the pill opens them as a tooltip.
              if (density === 'normal' || !transaction.splits || transaction.splits.length === 0) {
                return pill;
              }
              const lines = transaction.splits.map((split) => {
                const amount = splitLineAmount(split);
                const args = {
                  label: splitLineLabel(split, t('list.row.uncategorized'), investmentActionLabel, categoryLabelMap),
                  amount: amount === null
                    ? t('list.row.splitAmountUnknown')
                    : formatCurrency(amount, transaction.currencyCode),
                };
                return split.memo
                  ? t('list.row.splitTooltipLineMemo', { ...args, memo: split.memo })
                  : t('list.row.splitTooltipLine', args);
              });
              return (
                <InfoTooltip
                  usePortal
                  multiline
                  trigger={pill}
                  text={[
                    t('list.row.splitTooltipHeading', { count: transaction.splits.length }),
                    ...lines,
                  ].join('\n')}
                />
              );
            })()}
            {density === 'normal' && transaction.splits && transaction.splits.length > 0 && (
              <div className="mt-1 text-xs text-gray-500 dark:text-gray-400 space-y-0.5">
                {[...transaction.splits]
                  .sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)))
                  .slice(0, 3)
                  .map((split, idx) => {
                  const label = splitLineLabel(split, t('list.row.uncategorized'), investmentActionLabel, categoryLabelMap);
                  return (
                  <div key={split.id || idx} className="truncate max-w-[180px]">
                    {split.transferAccount ? (
                      <span className="text-blue-600 dark:text-blue-400">
                        {label}: {formatCurrency(Math.abs(Number(split.amount)), transaction.currencyCode)}
                      </span>
                    ) : split.investmentTransaction ? (
                      <span className="text-green-600 dark:text-green-400">
                        {label}: {formatCurrency(Math.abs(Number(split.amount)), transaction.currencyCode)}
                      </span>
                    ) : (
                      <>{label}: {formatCurrency(Math.abs(Number(split.amount)), transaction.currencyCode)}</>
                    )}
                  </div>
                  );
                })}
                {transaction.splits.length > 3 && (
                  <div className="text-gray-400 dark:text-gray-500">{t('list.row.splitMore', { count: transaction.splits.length - 3 })}</div>
                )}
              </div>
            )}
          </div>
        ) : transaction.category ? (
          (() => {
            const budgetStatus = budgetStatusMap?.[transaction.category!.id];
            // A subcategory a parent's line includes reads that line's
            // figures, and a category no line claims reads the float's; the
            // tooltip names the line they belong to.
            const budgetLineName =
              budgetStatus?.isFloat === true
                ? tb('lineNames.float')
                : budgetStatus?.lineCategoryId !== undefined &&
                    budgetStatus.lineCategoryId !== transaction.category!.id
                  ? (budgetStatus.lineCategoryName ?? null)
                  : null;
            // A partial figure (a row with no exchange rate) must not light an
            // over-budget or approaching-limit dot: a neutral dot says why.
            const budgetIndicator = budgetStatus && figuresUnknown(budgetStatus) && budgetStatus.budgeted > 0 ? (
              <span
                className="inline-block w-1.5 h-1.5 rounded-full ml-1 flex-shrink-0 bg-gray-400"
                title={partialReasonOf(unknownPairs(budgetStatus))}
              />
            ) : budgetStatus && budgetStatus.budgeted > 0 ? (
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ml-1 flex-shrink-0 ${
                  budgetStatus.percentUsed > 100
                    ? 'bg-red-500'
                    : budgetStatus.percentUsed >= 80
                      ? 'bg-amber-500'
                      : ''
                }`}
                title={
                  budgetStatus.percentUsed > 100
                    ? t(budgetLineName ? 'list.row.overBudgetTitleIn' : 'list.row.overBudgetTitle', {
                        percent: formatPercent(budgetStatus.percentUsed, 0),
                        spent: formatCurrency(budgetStatus.spent, transaction.currencyCode),
                        budgeted: formatCurrency(budgetStatus.budgeted, transaction.currencyCode),
                        ...(budgetLineName ? { name: budgetLineName } : {}),
                      })
                    : budgetStatus.percentUsed >= 80
                      ? t(budgetLineName ? 'list.row.approachingLimitTitleIn' : 'list.row.approachingLimitTitle', {
                          percent: formatPercent(budgetStatus.percentUsed, 0),
                          remaining: formatCurrency(budgetStatus.remaining, transaction.currencyCode),
                          ...(budgetLineName ? { name: budgetLineName } : {}),
                        })
                      : undefined
                }
              />
            ) : null;

            return (
              <span className="inline-flex items-center">
                <CategoryPill
                  ledger={splitAmount}
                  name={categoryPillName}
                  color={categoryColor}
                  icon={categoryIcon}
                  density={density}
                  maxWidthClass={ledgerMaxWidth}
                  title={
                    onCategoryClick
                      ? t('list.row.filterByCategory', { name: categoryPillName })
                      : undefined
                  }
                  onClick={
                    onCategoryClick
                      ? (e) => { e.stopPropagation(); onCategoryClick(transaction.category!.id); }
                      : undefined
                  }
                />
                {budgetIndicator}
              </span>
            );
          })()
        ) : (
          <span className="text-sm text-gray-400 dark:text-gray-500">-</span>
        )}
      </td>
      {/* The column that yields: it takes whatever width the content-sized
          columns leave and shrinks first when there is none, so its arrival
          can never push Status off the visible edge of the register. The
          data attribute is what the list's description fit measures
          (REGISTER_DESCRIPTION_CELL_ATTR). */}
      {isVisible('description') && (
        <td data-register-description="" className={`${cellPadding} text-sm text-gray-500 dark:text-gray-400 ${registerColumnClass('description')} ${REGISTER_DESCRIPTION_CELL_FLEX}`}>
          <div
            className={`truncate ${isVoid ? 'line-through' : ''}`}
            title={transaction.description || undefined}
          >
            {transaction.description ? (
              <LinkifiedText text={transaction.description} />
            ) : (
              '-'
            )}
          </div>
        </td>
      )}
      {isVisible('refNumber') && (
        <td className={`${cellPadding} text-sm text-gray-500 dark:text-gray-400 ${registerColumnClass('refNumber')}`}>
          <div
            className={`truncate max-w-[160px] ${isVoid ? 'line-through' : ''}`}
            title={transaction.referenceNumber || undefined}
          >
            {transaction.referenceNumber || '-'}
          </div>
        </td>
      )}
      {isVisible('tags') && (
      <td className={`${cellPadding} text-sm ${registerColumnClass('tags')}`}>
        {transaction.tags && transaction.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {transaction.tags.map((tag) => onTagClick ? (
              <button
                key={tag.id}
                onClick={(e) => { e.stopPropagation(); onTagClick(tag.id); }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium hover:opacity-80 transition-opacity"
                style={{
                  backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
                  color: tag.color || '#6b7280',
                }}
                title={t('list.row.filterByTag', { name: tag.name })}
              >
                {tag.icon && (
                  <span className="w-3 h-3 flex-shrink-0 [&>svg]:w-3 [&>svg]:h-3">
                    {getIconComponent(tag.icon)}
                  </span>
                )}
                {tag.name}
              </button>
            ) : (
              <span
                key={tag.id}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium"
                style={{
                  backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
                  color: tag.color || '#6b7280',
                }}
                title={tag.name}
              >
                {tag.icon && (
                  <span className="w-3 h-3 flex-shrink-0 [&>svg]:w-3 [&>svg]:h-3">
                    {getIconComponent(tag.icon)}
                  </span>
                )}
                {tag.name}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-gray-400 dark:text-gray-500">-</span>
        )}
      </td>
      )}
      {isVisible('attachments') && (
        <td className={`${cellPadding} whitespace-nowrap text-center text-sm ${registerColumnClass('attachments')}`}>
          {hasWarranties ? (
            <span className="inline-flex items-center gap-2">
              {transaction.attachmentCount && transaction.attachmentCount > 0 ? (
                <AttachmentBadge count={transaction.attachmentCount} />
              ) : null}
              <WarrantyBadge count={transaction.warrantyCount!} />
            </span>
          ) : transaction.attachmentCount && transaction.attachmentCount > 0 ? (
            <AttachmentBadge count={transaction.attachmentCount} />
          ) : (
            <span className="text-gray-400 dark:text-gray-500">-</span>
          )}
        </td>
      )}
      {splitAmount ? (
        <>
          {[false, true].map((isDeposit) => {
            const signed = displayAmount ?? Number(transaction.amount);
            const here = isDeposit ? signed >= 0 : signed < 0;
            return (
              <td
                key={isDeposit ? 'deposit' : 'payment'}
                className={`${cellPadding} ui-register-money ${isDeposit ? 'ui-register-deposit' : 'ui-register-payment'} whitespace-nowrap text-sm text-right ${isVoid ? 'line-through' : ''}`}
              >
                {here && (
                  <>
                    {formatCurrency(Math.abs(signed), transaction.currencyCode)}
                    {displayAmount !== undefined && (
                      <span
                        className="ml-0.5 text-xs font-normal"
                        title={t('list.row.filteredAmountTitle', { amount: formatAmountLocal(Math.abs(transaction.amount), getDecimalPlacesForCurrency(transaction.currencyCode)) })}
                      >
                        *
                      </span>
                    )}
                    <ProvisionalAmountBadge transaction={transaction} />
                  </>
                )}
              </td>
            );
          })}
        </>
      ) : (
      <td className={`${cellPadding} whitespace-nowrap text-sm font-medium text-right ${isVoid ? 'line-through' : ''}`}>
        {displayAmount !== undefined ? (
          <span className="inline-flex flex-col items-end">
            <span className="inline-flex items-center gap-1 justify-end">
            {formatAmount(displayAmount, transaction.currencyCode)}
            <span className="text-purple-500 dark:text-purple-400 text-xs font-normal">*</span>
            </span>
            {/* What the asterisk means is written out, not left to a hover-only title. */}
            <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
            {t('list.row.filteredAmountTitle', { amount: formatAmountLocal(Math.abs(transaction.amount), getDecimalPlacesForCurrency(transaction.currencyCode)) })}
            </span>
          </span>
        ) : (
          formatAmount(transaction.amount, transaction.currencyCode)
        )}
        {!showFxColumns &&
          transaction.originalCurrencyCode &&
          transaction.originalAmount !== null && (
            <div className="text-xs font-normal text-gray-500 dark:text-gray-400">
              {transaction.originalCurrencyCode}{' '}
              {formatAmountLocal(
                Math.abs(Number(transaction.originalAmount)),
                getDecimalPlacesForCurrency(transaction.originalCurrencyCode),
              )}
            </div>
          )}
        <ProvisionalAmountBadge transaction={transaction} />
      </td>
      )}
      {showFxColumns && (
        <>
          <td className={`${cellPadding} whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 ${isVoid ? 'line-through' : ''}`}>
            {transaction.originalCurrencyCode || '-'}
          </td>
          <td className={`${cellPadding} whitespace-nowrap text-sm font-medium text-right ${isVoid ? 'line-through' : ''}`}>
            {transaction.originalCurrencyCode && transaction.originalAmount !== null
              ? formatAmount(
                  Number(transaction.originalAmount),
                  transaction.originalCurrencyCode,
                )
              : '-'}
          </td>
          <td className={`${cellPadding} whitespace-nowrap text-sm font-medium text-right ${isVoid ? 'line-through' : ''}`}>
            {fxFeePaid !== 0 ? (
              <span className={fxFeePaid > 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}>
                {formatCurrency(fxFeePaid, transaction.currencyCode)}
              </span>
            ) : (
              <span className="text-gray-400 dark:text-gray-500">-</span>
            )}
          </td>
        </>
      )}
      {showRunningBalance && (
        <td
          className={`${cellPadding} whitespace-nowrap text-sm font-medium text-right ${splitAmount ? 'ui-register-money ui-register-balance' : ''}`}
        >
          {runningBalance !== undefined
            ? formatBalance(runningBalance, transaction.currencyCode)
            : '-'}
        </td>
      )}
      {isVisible('status') && (
        <td className={`${cellPadding} whitespace-nowrap text-center ${registerColumnClass('status')}`}>
          {/* Not posted, so it has no status to cycle. */}
          {!scheduled && (
          <StatusCellButton
            status={transaction.status}
            dense={density === 'dense' || splitAmount}
            onCycle={() => onCycleStatus(transaction)}
            disabled={transaction.account?.isClosed === true}
          />
          )}
        </td>
      )}
      <td className={`${cellPadding} whitespace-nowrap text-right text-sm font-medium ${density === 'dense' ? 'space-x-0.5' : 'space-x-1'} ${registerColumnClass('actions')} sticky right-0 ${stickyCellBg} group-hover:bg-gray-100 dark:group-hover:bg-gray-800 ${isHighlighted ? HIGHLIGHT_FLASH_CELL : ''}`}>
        {scheduled ? (
          // One action: the occurrence's choices (this one, the schedule,
          // post, skip), opened through the list exactly as a row click is.
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRowClick(transaction); }}
            className={`${REGISTER_ACTION_BUTTON} not-italic ${TONE_TEXT_CLASS.primary}`}
            title={t('list.scheduled.optionsTitle')}
            aria-label={tc('edit')}
          >
            <ActionIcon name="edit" className={registerActionIconClass(density)} />
          </button>
        ) : (
        <>
        {onEdit && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onEdit(transaction); }}
            className={`${REGISTER_ACTION_BUTTON} ${transaction.linkedInvestmentTransactionId ? TONE_TEXT_CLASS.success : TONE_TEXT_CLASS.primary}`}
            title={transaction.linkedInvestmentTransactionId ? t('list.row.linkedInvestmentTitle') : tc('edit')}
            aria-label={transaction.linkedInvestmentTransactionId ? t('list.row.viewButton') : tc('edit')}
          >
            <ActionIcon
              name={transaction.linkedInvestmentTransactionId ? 'view' : 'edit'}
              className={registerActionIconClass(density)}
            />
          </button>
        )}
        {onConfirmAmount && isProvisionalAmount(transaction) && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onConfirmAmount(transaction); }}
            className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.primary}`}
            title={t('provisional.confirmActionTitle')}
            aria-label={t('provisional.confirmAction')}
          >
            <ActionIcon name="reconcile" className={registerActionIconClass(density)} />
          </button>
        )}
        {!transaction.linkedInvestmentTransactionId && (onDuplicate || onScheduleRecurring || onShareExpense) && (
          <CopyDropdown
            density={density}
            onShareExpense={onShareExpense ? () => onShareExpense(transaction) : undefined}
            onDuplicate={onDuplicate ? () => onDuplicate(transaction) : undefined}
            onScheduleRecurring={onScheduleRecurring ? () => onScheduleRecurring(transaction) : undefined}
          />
        )}
        {!transaction.linkedInvestmentTransactionId && !hideDelete && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onDeleteClick(transaction); }}
            disabled={isDeleting}
            aria-busy={isDeleting || undefined}
            className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.delete}`}
            title={tc('delete')}
            aria-label={tc('delete')}
          >
            <ActionIcon name="delete" className={registerActionIconClass(density)} />
          </button>
        )}
        </>
        )}
      </td>
    </tr>
  );
});
