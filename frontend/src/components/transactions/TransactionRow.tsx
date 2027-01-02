'use client';

import { memo, type JSX } from 'react';
import { useTranslations } from 'next-intl';
import { HOVER_ROW_ON_PAGE } from '@/components/ui/Card';
import { CategoryPill } from '@/components/transactions/CategoryPill';
import { registerDateColumnPadding } from '@/components/transactions/register-date-columns';
import {
  registerActionsPin,
  registerColumnClass,
  type RegisterColumnId,
  REGISTER_DESCRIPTION_CELL_FLEX,
  REGISTER_ACCOUNT_CELL_CAP,
  REGISTER_PAYEE_CELL_FLOOR,
  REGISTER_PAYEE_NAME_CAP,
  registerPayeeLayout,
} from '@/components/transactions/register-columns';
import { PayeeLogo } from '@/components/payees/PayeeLogo';
import { DeliveryStatusBadge, rowHasDeliveries } from '@/components/deliveries/DeliveryStatusBadge';
import { SharedLinkBadge } from '@/components/shared-expenses/SharedLinkBadge';
import { Transaction, TransactionStatus, type StartingBalanceBasis } from '@/types/transaction';
import { balanceLabelKey } from '@/lib/running-balance';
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
import { ProvisionalAmountBadge } from '@/components/transactions/ProvisionalAmountBadge';
import { Badge } from '@/components/ui/Badge';
import { ScheduledRowBadge } from '@/components/transactions/ScheduledRowBadge';
import type { ScheduledRegisterRow } from '@/lib/scheduled-register-rows';
import { registerSplitsAmount, type UiStyle } from '@/lib/ui-styles';
import { RegisterAttachmentBadges } from '@/components/transactions/RegisterAttachmentBadges';
import {
  CAPSULE_CATEGORY_MAX_WIDTH,
  LEDGER_CATEGORY_MAX_WIDTH,
  RegisterCategoryContent,
} from '@/components/transactions/RegisterCategoryContent';
import { RegisterRowActions } from '@/components/transactions/RegisterRowActions';
import { RegisterSplitAmountCells } from '@/components/transactions/RegisterSplitAmountCells';
import { RegisterTagChips } from '@/components/transactions/RegisterTagChips';

/**
 * The default for `hidden`: nothing hidden. A module constant so a caller
 * that omits the prop hands the memoised row the same reference every render.
 */
const NO_HIDDEN_COLUMNS: ReadonlySet<string> = new Set();

export interface TransactionRowProps {
  transaction: Transaction;
  index: number;
  density: DensityLevel;
  cellPadding: string;
  isSingleAccountView: boolean;
  /** The columns the rows are filtered by, kept on screen below their tier. */
  filteredColumns?: ReadonlySet<RegisterColumnId>;
  /**
   * Render the row as a wrapped two-line card instead of the tier table's
   * cells. The list sets it for phones at Normal density only (Model B: on a
   * phone the density toggle picks the layout); every other width and level
   * renders the tier row below, unchanged.
   */
  wrapped?: boolean;
  showRunningBalance?: boolean;
  /** Whether that balance is an account's, or the total of the filtered rows. */
  balanceBasis?: StartingBalanceBasis;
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
  /**
   * Open the row's files from its paperclip, without opening the transaction.
   * Omitted (a row whose files the reader cannot list), it is a plain mark.
   */
  onOpenAttachments?: (transaction: Transaction) => void;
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
  balanceBasis,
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
  onOpenAttachments,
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
  filteredColumns,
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
  const { formatCurrency } = useNumberFormat();
  // Read-only amounts, grouped in the user's number locale (en-US unchanged).
  const formatAmountLocal = useLocalizedAmount();
  const isVoid = transaction.status === TransactionStatus.VOID;
  const hasWarranties = rowHasWarranties(transaction);
  const attachmentCount = transaction.attachmentCount ?? 0;
  const openAttachments = onOpenAttachments && (() => onOpenAttachments(transaction));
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
                {transaction.sharedLink && <SharedLinkBadge transaction={transaction} />}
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
                  {attachmentCount > 0 && (
                    <AttachmentBadge count={attachmentCount} onOpen={openAttachments} />
                  )}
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
                      {t(balanceLabelKey(balanceBasis))}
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
              <RegisterTagChips
                tags={transaction.tags}
                onTagClick={onTagClick}
                className="col-span-3 flex flex-wrap items-center gap-1.5"
              />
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
        <td
          title={transaction.account?.name}
          className={`${cellPadding} ${REGISTER_ACCOUNT_CELL_CAP} text-sm text-gray-900 dark:text-gray-100 ${isVoid ? 'line-through' : ''} ${registerColumnClass('account', filteredColumns)}`}
        >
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
          {/* The Attachments column's stand-in while the register is too narrow
              to draw it, first after the name so a long payee truncates or
              wraps beside it and never pushes it out. */}
          {isVisible('attachments') && attachmentCount > 0 && (
            <AttachmentBadge count={attachmentCount} besidePayee onOpen={openAttachments} />
          )}
          {scheduled && <ScheduledRowBadge overdue={scheduled.occurrence.overdue} />}
          {/* Hidden on phones like the brand badge: this tier row is what a phone
              draws at Compact and Dense, where the pill would take the payee's
              width (the Normal card above keeps it, on a line with room). */}
          {rowHasDeliveries(transaction) && (
            <DeliveryStatusBadge transaction={transaction} className="max-sm:hidden" />
          )}
          {transaction.sharedLink && (
            <SharedLinkBadge transaction={transaction} className="max-sm:hidden" />
          )}
          {splitAmount && !hideMemo && transaction.description && (
            <span className="ui-register-memo truncate text-sm" title={transaction.description}>
              {'\u00B7 '}<LinkifiedText text={transaction.description} />
            </span>
          )}
        </div>
      </td>
      <td className={`${cellPadding} ${density !== 'normal' ? 'whitespace-nowrap' : ''} ${registerColumnClass('category', filteredColumns)}`}>
        <RegisterCategoryContent
          transaction={transaction}
          density={density}
          ledger={splitAmount}
          categoryColorMap={categoryColorMap}
          categoryIconMap={categoryIconMap}
          categoryLabelMap={categoryLabelMap}
          budgetStatusMap={budgetStatusMap}
          onCategoryClick={onCategoryClick}
          onTransferClick={onTransferClick}
        />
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
      <td className={`${cellPadding} text-sm ${registerColumnClass('tags', filteredColumns)}`}>
        {transaction.tags && transaction.tags.length > 0 ? (
          <RegisterTagChips tags={transaction.tags} onTagClick={onTagClick} className="flex flex-wrap gap-1" />
        ) : (
          <span className="text-gray-400 dark:text-gray-500">-</span>
        )}
      </td>
      )}
      {isVisible('attachments') && (
        <td className={`${cellPadding} whitespace-nowrap text-center text-sm ${registerColumnClass('attachments')}`}>
          <RegisterAttachmentBadges
            transaction={transaction}
            onOpenAttachments={onOpenAttachments}
            empty={<span className="text-gray-400 dark:text-gray-500">-</span>}
          />
        </td>
      )}
      {splitAmount ? (
        <RegisterSplitAmountCells
          transaction={transaction}
          displayAmount={displayAmount}
          cellPadding={cellPadding}
          isVoid={isVoid}
        />
      ) : (
      <td className={`${cellPadding} whitespace-nowrap text-sm font-medium text-right ${isVoid ? 'line-through' : ''}`}>
        {displayAmount !== undefined ? (
          <span className="inline-flex flex-col items-end">
            <span className="inline-flex items-center gap-1 justify-end">
            {formatAmount(displayAmount, transaction.currencyCode)}
            <span className="text-purple-500 dark:text-purple-400 text-xs font-normal">*</span>
            </span>
            {/* What the asterisk means is written out, not left to a hover-only
                title. It wraps, so the note never widens the column until the
                figures beside it are pushed off screen. */}
            <span className="whitespace-normal text-xs font-normal text-gray-500 dark:text-gray-400">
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
        <td className={`${cellPadding} whitespace-nowrap text-center ${registerColumnClass('status', filteredColumns)}`}>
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
      <td className={`${cellPadding} whitespace-nowrap text-right text-sm font-medium ${density === 'dense' ? 'space-x-0.5' : 'space-x-1'} ${registerColumnClass('actions')} ${registerActionsPin(filteredColumns)} ${stickyCellBg} group-hover:bg-gray-100 dark:group-hover:bg-gray-800 ${isHighlighted ? HIGHLIGHT_FLASH_CELL : ''}`}>
        <RegisterRowActions
          transaction={transaction}
          density={density}
          scheduled={!!scheduled}
          isDeleting={isDeleting}
          hideDelete={hideDelete}
          onRowClick={onRowClick}
          onEdit={onEdit}
          onDuplicate={onDuplicate}
          onScheduleRecurring={onScheduleRecurring}
          onShareExpense={onShareExpense}
          onConfirmAmount={onConfirmAmount}
          onDeleteClick={onDeleteClick}
        />
      </td>
    </tr>
  );
});
