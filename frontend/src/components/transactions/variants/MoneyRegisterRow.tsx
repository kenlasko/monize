'use client';

import { memo, type JSX } from 'react';
import { useTranslations } from 'next-intl';
import { DeliveryStatusBadge, rowHasDeliveries } from '@/components/deliveries/DeliveryStatusBadge';
import { SharedLinkBadge } from '@/components/shared-expenses/SharedLinkBadge';
import { HOVER_ROW_ON_PAGE } from '@/components/ui/Card';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { HIGHLIGHT_FLASH, HIGHLIGHT_FLASH_CELL, useScrollIntoViewWhen } from '@/hooks/useHighlightTarget';
import { usePayeeDisplay } from '@/hooks/usePayeeDisplay';
import type { ScheduledRegisterRow } from '@/lib/scheduled-register-rows';
import type { CategoryBudgetStatus } from '@/types/budget';
import { Transaction, TransactionStatus } from '@/types/transaction';
import { RegisterAttachmentBadges, rowHasAttachmentBadges } from '../RegisterAttachmentBadges';
import { RegisterCategoryContent } from '../RegisterCategoryContent';
import { RegisterRowActions } from '../RegisterRowActions';
import { RegisterSplitAmountCells } from '../RegisterSplitAmountCells';
import { RegisterTagChips } from '../RegisterTagChips';
import { ScheduledRowBadge } from '../ScheduledRowBadge';
import { StatusCellButton } from '../StatusCellButton';
import { registerColumnClass } from '../register-columns';
import { MONEY_REGISTER_CELL } from './money-register';

export interface MoneyRegisterRowProps {
  transaction: Transaction;
  index: number;
  /** "All Details": the payee cell carries the category and memo lines under the payee. */
  allDetails: boolean;
  isSingleAccountView: boolean;
  /** The reader's hidden columns, which here drop a column or a detail line. */
  hidden: ReadonlySet<string>;
  showRunningBalance: boolean;
  runningBalance: number | undefined;
  displayAmount?: number;
  isDeleting: boolean;
  formatDate: (date: string) => string;
  compactDates: boolean;
  formatCompactDate: (date: string) => string;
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
  /** Open the row's files from its paperclip; omitted, the paperclip is a plain mark. */
  onOpenAttachments?: (transaction: Transaction) => void;
  hideDelete?: boolean;
  onEdit?: (transaction: Transaction) => void;
  onDuplicate?: (transaction: Transaction) => void;
  onScheduleRecurring?: (transaction: Transaction) => void;
  onShareExpense?: (transaction: Transaction) => void;
  onConfirmAmount?: (transaction: Transaction) => void;
  onDeleteClick: (transaction: Transaction) => void;
  isSelected?: boolean;
  selectionMode?: boolean;
  onToggleSelection?: () => void;
  categoryColorMap?: Map<string, string | null>;
  categoryIconMap?: Map<string, string | null>;
  categoryLabelMap?: Map<string, string>;
  budgetStatusMap?: Record<string, CategoryBudgetStatus>;
  isFuture?: boolean;
  isHighlighted?: boolean;
  /** The row open in the docked form beside the register: Money's current row. */
  isActive?: boolean;
  scheduled?: ScheduledRegisterRow;
}

/**
 * One row of the Money register, laid out as Microsoft Money's was: Num,
 * Date, Payee, C, Payment, Deposit, Balance, then Monize's row actions, led
 * by Account on a register of more than one account. "Top Line Only" keeps
 * every row to that one line; "All Details" writes the category under the
 * payee and the memo under that, inside the payee cell, so the columns stay
 * where they are. The reader's hidden columns drop Num, C, the category line
 * or the memo line; tags and attachments ride on the detail lines, so nothing
 * a standard row says is lost.
 */
export const MoneyRegisterRow = memo(function MoneyRegisterRow({
  transaction,
  index,
  allDetails,
  isSingleAccountView,
  hidden,
  showRunningBalance,
  runningBalance,
  displayAmount,
  isDeleting,
  formatDate,
  compactDates,
  formatCompactDate,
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
  isActive,
  scheduled,
}: MoneyRegisterRowProps) {
  const t = useTranslations('transactions');
  const rowRef = useScrollIntoViewWhen<HTMLTableRowElement>(!!isHighlighted);
  const payeeLabel = usePayeeDisplay()(transaction);
  const isVoid = transaction.status === TransactionStatus.VOID;
  const shows = (id: string) => !hidden.has(id);
  const cell = MONEY_REGISTER_CELL;

  const showAccount = !isSingleAccountView;
  const showCategory = shows('category');
  const memo = shows('description') ? transaction.description : null;
  const tags = shows('tags') && transaction.tags && transaction.tags.length > 0 ? transaction.tags : null;
  const badges = shows('attachments') && rowHasAttachmentBadges(transaction);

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
      data-selected={isSelected ? 'true' : undefined}
      data-active={isActive ? 'true' : undefined}
      aria-current={isActive ? 'true' : undefined}
      data-money-details={allDetails ? 'all' : 'top'}
      className={`ui-register-row ui-money-register-row group ${HOVER_ROW_ON_PAGE} select-none touch-manipulation align-top ${scheduled ? 'italic' : ''} ${isVoid ? 'opacity-50' : ''} ${isFuture && !isVoid && !scheduled ? 'opacity-60' : ''} ${onEdit || scheduled ? 'cursor-pointer' : ''} ${isHighlighted ? HIGHLIGHT_FLASH : ''}`}
    >
      {selectionMode && (
        <td className={`${cell} w-8 text-center`} onClick={(e) => e.stopPropagation()}>
          {/* A projected occurrence is not a transaction a bulk command can act on. */}
          {!scheduled && (
            <input
              type="checkbox"
              checked={isSelected || false}
              onChange={() => onToggleSelection?.()}
              className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus-visible:ring-blue-500 h-4 w-4 cursor-pointer align-middle"
            />
          )}
        </td>
      )}
      {showAccount && (
        <td className={`${cell} ui-money-register-account-cell whitespace-nowrap text-sm ${isVoid ? 'line-through' : ''}`}>
          <div className="truncate max-w-[10rem]" title={transaction.account?.name || undefined}>
            {transaction.account?.name || '-'}
          </div>
        </td>
      )}
      {shows('refNumber') && (
        <td className={`${cell} ui-money-register-num whitespace-nowrap text-sm ${isVoid ? 'line-through' : ''}`}>
          <div className="truncate max-w-[6rem]" title={transaction.referenceNumber || undefined}>
            {transaction.referenceNumber || ''}
          </div>
        </td>
      )}
      <td className={`${cell} whitespace-nowrap text-sm ${isVoid ? 'line-through' : ''}`}>
        {compactDates ? (
          <span title={formatDate(transaction.transactionDate)}>
            {formatCompactDate(transaction.transactionDate)}
          </span>
        ) : (
          formatDate(transaction.transactionDate)
        )}
      </td>
      <td className={`${cell} ui-register-payee text-sm`}>
        <div className="flex items-center gap-1.5 min-w-0">
          {transaction.payeeId && onPayeeClick ? (
            <button
              onClick={(e) => { e.stopPropagation(); onPayeeClick(transaction.payeeId!); }}
              className={`ui-register-payee-name text-left hover:underline ${isVoid ? 'line-through' : ''}`}
              title={t('list.row.viewPayeeTitle', { name: payeeLabel ?? '' })}
            >
              {payeeLabel || '-'}
            </button>
          ) : (
            <span className={`ui-register-payee-name ${isVoid ? 'line-through' : ''}`} title={payeeLabel || undefined}>
              {payeeLabel || '-'}
            </span>
          )}
          {scheduled && <ScheduledRowBadge overdue={scheduled.occurrence.overdue} />}
          {rowHasDeliveries(transaction) && <DeliveryStatusBadge transaction={transaction} />}
          {transaction.sharedLink && <SharedLinkBadge transaction={transaction} />}
        </div>
        {allDetails && showCategory && (
          <div className="ui-money-register-detail flex items-center gap-2 min-w-0 overflow-hidden">
            {showCategory && (
              <span className="min-w-0 overflow-hidden">
                <RegisterCategoryContent
                  transaction={transaction}
                  density="normal"
                  ledger
                  categoryColorMap={categoryColorMap}
                  categoryIconMap={categoryIconMap}
                  categoryLabelMap={categoryLabelMap}
                  budgetStatusMap={budgetStatusMap}
                  onCategoryClick={onCategoryClick}
                  onTransferClick={onTransferClick}
                />
              </span>
            )}
          </div>
        )}
        {allDetails && (memo || tags || badges) && (
          <div className="ui-money-register-detail flex items-center gap-2 min-w-0 overflow-hidden">
            {memo && (
              <span className={`ui-register-memo truncate ${isVoid ? 'line-through' : ''}`} title={memo}>
                <LinkifiedText text={memo} />
              </span>
            )}
            {tags && (
              <RegisterTagChips tags={tags} onTagClick={onTagClick} className="flex flex-none items-center gap-1" />
            )}
            {badges && <RegisterAttachmentBadges transaction={transaction} onOpenAttachments={onOpenAttachments} />}
          </div>
        )}
      </td>
      {shows('status') && (
        <td className={`${cell} whitespace-nowrap text-center`}>
          {/* Not posted, so it has no status to cycle. */}
          {!scheduled && (
            <StatusCellButton
              status={transaction.status}
              dense
              onCycle={() => onCycleStatus(transaction)}
              disabled={transaction.account?.isClosed === true}
            />
          )}
        </td>
      )}
      <RegisterSplitAmountCells
        transaction={transaction}
        displayAmount={displayAmount}
        cellPadding={cell}
        isVoid={isVoid}
      />
      {showRunningBalance && (
        <td className={`${cell} ui-register-money ui-register-balance whitespace-nowrap text-sm text-right`}>
          {runningBalance !== undefined ? formatBalance(runningBalance, transaction.currencyCode) : '-'}
        </td>
      )}
      <td className={`${cell} whitespace-nowrap text-right text-sm space-x-0.5 ${registerColumnClass('actions')} sticky right-0 ${isHighlighted ? HIGHLIGHT_FLASH_CELL : ''}`}>
        <RegisterRowActions
          transaction={transaction}
          density="dense"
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
