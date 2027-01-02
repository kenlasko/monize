'use client';

import { LinkifiedText } from '@/components/ui/LinkifiedText';
import React, { useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Transaction, TransactionStatus, type StartingBalanceBasis } from '@/types/transaction';
import { HOVER_ROW_ON_PAGE } from '@/components/ui/Card';
import { MoneyFigure } from '@/components/ui/MoneyFigure';
import { PayeeLogo } from '@/components/payees/PayeeLogo';
import { CategoryGlyph } from '@/components/categories/CategoryGlyph';
import { StatusCellButton } from '@/components/transactions/StatusCellButton';
import { INTERACTIVE_ROW_FOCUS_CLASS, activateOnKey } from '@/components/ui/interactive-row';
import { useDateFormat } from '@/hooks/useDateFormat';
import { usePayeeDisplay } from '@/hooks/usePayeeDisplay';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { HIGHLIGHT_FLASH, useScrollIntoViewWhen } from '@/hooks/useHighlightTarget';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { ProvisionalAmountBadge } from '@/components/transactions/ProvisionalAmountBadge';
import { isProvisionalAmount } from '@/lib/provisional-amount';
import { transferArrowLabel, transferDirection } from '@/lib/transfer-label';
import {
  registerGroupLabel,
  rowAmount,
  previousDay,
  type DayClosingBalances,
  type RegisterFigure,
} from '../register-style-data';
import type { SortDirection } from '@/hooks/useSortableTable';
import { DayClosingBalance } from './DayClosingBalance';
import { ScheduledRowBadge } from '@/components/transactions/ScheduledRowBadge';
import type { ScheduledRegisterRow } from '@/lib/scheduled-register-rows';
import {
  PEBBLE_INSPECTOR_DELETE_PILL,
  PEBBLE_INSPECTOR_PILL,
  PebbleInspectorAside,
  PebbleInspectorRow,
  usePebbleFirstBlockOffset,
} from './PebbleInspectorFrame';
import { InspectorAttachments, InspectorSplits, InspectorWarranties } from './PebbleInspectorDetails';
import { AttachmentBadge } from '@/components/transactions/AttachmentBadge';
import { WarrantyBadge, rowHasWarranties } from '@/components/transactions/WarrantyBadge';
import { PebbleRowTags, PebbleTagPill } from './PebbleRowTags';
import { DeliveryStatusBadge, rowHasDeliveries } from '@/components/deliveries/DeliveryStatusBadge';
import { SharedLinkBadge } from '@/components/shared-expenses/SharedLinkBadge';

/**
 * The transactions register in the Pebble UI style: rows grouped by day in
 * white blocks, round payee avatars, large amounts, and (from `lg`) an
 * inspector for the selected row.
 *
 * A renderer only. `TransactionList` owns every handler and figure -- balances
 * from `walkRunningBalances`, day nets, delete confirmation, status cycling --
 * and this draws them. The inspector offers the actions a row already has
 * (edit, copy, schedule, delete, cycle status) and shows fields the row
 * already carries; it adds none. Its split lines, attachments and warranties
 * are `PebbleInspectorDetails`. A row with a tracked package shows the
 * register's `DeliveryStatusBadge` beside the payee, and the inspector lists
 * it as Delivery (docs/specs/delivery-tracking.md section 10).
 */
export interface PebbleRegisterProps {
  transactions: Transaction[];
  /**
   * The rows among `transactions` that are scheduled occurrences drawn as a
   * projection (issue #3131): marked, never selected or inspected, no status.
   */
  scheduledById?: ReadonlyMap<string, ScheduledRegisterRow>;
  today: string;
  locale: string;
  todayDividerIndex: number;
  showRunningBalance: boolean;
  /** Whether that balance is an account's, or the total of the filtered rows. */
  balanceBasis?: StartingBalanceBasis;
  runningBalances: ReadonlyMap<string, number>;
  displayAmounts: ReadonlyMap<string, number>;
  /** Each day's net, in the currency it names. */
  dayNet: ReadonlyMap<string, RegisterFigure>;
  /**
   * Each day's closing balance, or null when the register has no running
   * balance. A phone's day heading prints it in place of the net, since the
   * rows' balance is not drawn below `md` (issue #2486).
   */
  dayBalance: DayClosingBalances | null;
  /** The register's order, which says which page holds a continued day's close. */
  registerDirection: SortDirection;
  inspectorVisible: boolean;
  inspectedId: string | null;
  deletingId: string | null;
  selectionMode?: boolean;
  isRowSelected: (id: string) => boolean;
  onToggleSelection?: (id: string) => void;
  highlightTransactionId?: string | null;
  onRowClick: (transaction: Transaction) => void;
  onPayeeClick?: (payeeId: string) => void;
  /** Go to a transfer's other side from its label, on the rows `canOpenLinked` allows. */
  onTransferClick?: (linkedAccountId: string, linkedTransactionId: string) => void;
  canOpenLinked?: (transaction: Transaction) => boolean;
  /** Filter the register by a tag a row shows; absent, the row's tags are plain pills. */
  onTagClick?: (tagId: string) => void;
  onLongPressStart: (transaction: Transaction, e: React.MouseEvent) => void;
  onLongPressStartTouch: (transaction: Transaction, e: React.TouchEvent) => void;
  onLongPressEnd: () => void;
  onTouchMove: (e: React.TouchEvent) => void;
  onContextMenu: (transaction: Transaction, e: React.MouseEvent) => void;
  onCycleStatus: (transaction: Transaction) => void;
  /** Open a row's files from its paperclip, on the rows `canOpenAttachments` allows. */
  onOpenAttachments?: (transaction: Transaction) => void;
  canOpenAttachments?: (transaction: Transaction) => boolean;
  onEdit?: (transaction: Transaction) => void;
  onDuplicate?: (transaction: Transaction) => void;
  onScheduleRecurring?: (transaction: Transaction) => void;
  /** "Split With People", offered only where `canShareExpense` allows. */
  onShareExpense?: (transaction: Transaction) => void;
  canShareExpense?: (transaction: Transaction) => boolean;
  onDeleteClick: (transaction: Transaction) => void;
  /** Confirm a provisional amount as it stands; offered only where `canConfirmAmount` allows. */
  onConfirmAmount?: (transaction: Transaction) => void;
  canEdit: (transaction: Transaction) => boolean;
  canDelete: (transaction: Transaction) => boolean;
  /** The reader may confirm this row's amount (they own it). Absent: never. */
  canConfirmAmount?: (transaction: Transaction) => boolean;
  categoryColorMap?: Map<string, string | null>;
  categoryLabelMap?: Map<string, string>;
  /** Inherited-aware icon per category id; see buildCategoryIconMap. */
  categoryIconMap?: Map<string, string | null>;
  /**
   * The reader's hidden columns; a hidden Description drops the memo after
   * the payee, a hidden Attachments drops the row's paperclip and shield,
   * a hidden Tags drops the tags beside the category.
   */
  hidden: ReadonlySet<string>;
  sortStrip: React.ReactNode;
}

/** A category's colour as a wash behind its avatar; the data's own colour, never a literal. */
function washStyle(color: string | null | undefined): React.CSSProperties | undefined {
  return color ? { backgroundColor: `${color}33` } : undefined;
}

function useCategoryLabel(
  categoryLabelMap: Map<string, string> | undefined,
) {
  const t = useTranslations('transactions');
  return (tx: Transaction): string | null => {
    if (tx.linkedInvestmentTransactionId) return t('list.row.investmentLabel');
    if (tx.isTransfer) {
      const name = tx.linkedTransaction?.account?.name;
      return name
        ? t('list.pebble.transferLabel', { direction: transferDirection(tx.amount), name })
        : t('list.row.transfer');
    }
    if (tx.isSplit) return t('list.row.split');
    if (!tx.category) return null;
    return categoryLabelMap?.get(tx.category.id) ?? tx.category.name;
  };
}

/**
 * A transfer's category on a phone keeps the other styles' arrow: the line is
 * shared with the status, and the words would cut the account's name short.
 * Null where the row's ordinary category label stands.
 */
function phoneTransferLabel(tx: Transaction): string | null {
  const name = tx.linkedTransaction?.account?.name;
  if (tx.linkedInvestmentTransactionId || !tx.isTransfer || !name) return null;
  return transferArrowLabel(name, tx.amount);
}

/**
 * A transfer's category label, made a button that goes to its other side when
 * `onTransferClick` is given, as the other styles' arrow chip is. Any other
 * row's label is plain text.
 */
function TransferLabel({
  tx,
  children,
  className = '',
  onTransferClick,
}: {
  tx: Transaction;
  children: React.ReactNode;
  className?: string;
  onTransferClick?: PebbleRegisterProps['onTransferClick'];
}) {
  const t = useTranslations('transactions');
  const account = tx.linkedTransaction?.account;
  if (!onTransferClick || !tx.isTransfer || !account?.id || !tx.linkedTransactionId) {
    return <span className={className}>{children}</span>;
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onTransferClick(account.id, tx.linkedTransactionId!);
      }}
      title={t('list.row.viewInAccountTitle', { name: account.name })}
      className={`${className} rounded-sm text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
    >
      {children}
    </button>
  );
}

function Avatar({
  tx,
  label,
  color,
  size,
  onInk = false,
}: {
  tx: Transaction;
  label: string | null;
  color: string | null | undefined;
  size: 'md' | 'lg';
  /**
   * The avatar sits on the inspected row's inked fill. The category wash is
   * translucent, so over ink it would turn the disc as dark as the row and
   * hide the letter; a solid disc in the row's opposite tone is used instead.
   */
  onInk?: boolean;
}) {
  const dim = size === 'lg' ? 'h-13 w-13 text-xl' : 'h-9 w-9 text-sm';
  // The payee's own logo, when it has one, replaces the letter disc.
  if (tx.payee?.hasLogo) {
    return (
      <PayeeLogo
        payee={tx.payee}
        name={label}
        size={size === 'lg' ? 52 : 36}
        className="shrink-0"
      />
    );
  }
  const tone = onInk
    ? 'bg-gray-50 text-gray-900 dark:bg-gray-900 dark:text-gray-50'
    : 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100';
  return (
    <span
      aria-hidden="true"
      className={`${dim} shrink-0 rounded-full flex items-center justify-center font-bold ${tone}`}
      style={onInk ? undefined : washStyle(color)}
    >
      {tx.isTransfer ? (
        <svg width="16" height="12" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.3">
          <path d="M1 3 H12 M9 0.5 L12 3 L9 5.5 M13 7 H2 M5 4.5 L2 7 L5 9.5" />
        </svg>
      ) : (
        (label ?? '-').trim().charAt(0).toUpperCase() || '-'
      )}
    </span>
  );
}

/**
 * The avatar, made a button when the row's payee can be opened. A transfer
 * or a payee-less row has no `payeeId` and stays the plain, non-interactive
 * disc.
 */
function PayeeAvatar({
  tx,
  label,
  color,
  size,
  onInk = false,
  onPayeeClick,
}: {
  tx: Transaction;
  label: string | null;
  color: string | null | undefined;
  size: 'md' | 'lg';
  onInk?: boolean;
  onPayeeClick?: (payeeId: string) => void;
}) {
  const t = useTranslations('transactions');
  if (!tx.payeeId || !onPayeeClick) {
    return <Avatar tx={tx} label={label} color={color} size={size} onInk={onInk} />;
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onPayeeClick(tx.payeeId!);
      }}
      aria-label={t('list.row.viewPayeeTitle', { name: label ?? '' })}
      title={t('list.row.viewPayeeTitle', { name: label ?? '' })}
      className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <Avatar tx={tx} label={label} color={color} size={size} onInk={onInk} />
    </button>
  );
}

function amountTone(amount: number, onDark: boolean): string {
  if (amount > 0) return onDark ? 'text-green-300 dark:text-green-700' : 'text-green-700 dark:text-green-400';
  return '';
}

/**
 * One row. Memoised on primitive props and the parent's stable handlers, so
 * an inspector click re-renders the two rows whose `inspected` changed, not
 * the page. The parent resolves the label, category, colour, amount and
 * balance text, so the row subscribes to no store of its own.
 */
interface PebbleRowProps {
  tx: Transaction;
  label: string | null;
  categoryLabel: string | null;
  color: string | null | undefined;
  categoryIcon: string | null | undefined;
  amount: number;
  /** The amount shown is a display conversion, marked with an asterisk. */
  converted: boolean;
  /** The formatted running balance; null when the column is off. */
  balanceText: string | null;
  showDescription: boolean;
  showAttachments: boolean;
  showTags: boolean;
  selectionMode: boolean;
  selected: boolean;
  inspected: boolean;
  isFuture: boolean;
  highlighted: boolean;
  /** The row is a scheduled occurrence, not a posted transaction. */
  scheduled: ScheduledRegisterRow | undefined;
  onRowClick: PebbleRegisterProps['onRowClick'];
  onPayeeClick: PebbleRegisterProps['onPayeeClick'];
  onTransferClick: PebbleRegisterProps['onTransferClick'];
  onTagClick: PebbleRegisterProps['onTagClick'];
  onToggleSelection: PebbleRegisterProps['onToggleSelection'];
  onLongPressStart: PebbleRegisterProps['onLongPressStart'];
  onLongPressStartTouch: PebbleRegisterProps['onLongPressStartTouch'];
  onLongPressEnd: PebbleRegisterProps['onLongPressEnd'];
  onTouchMove: PebbleRegisterProps['onTouchMove'];
  onContextMenu: PebbleRegisterProps['onContextMenu'];
  onCycleStatus: PebbleRegisterProps['onCycleStatus'];
  onOpenAttachments: PebbleRegisterProps['onOpenAttachments'];
}

/**
 * The paperclip and shield a row with attachments or warranties shows, the
 * same badges the other registers draw; nothing for a row with neither.
 */
function RowFileBadges({
  tx,
  onInk,
  onOpenAttachments,
}: {
  tx: Transaction;
  onInk: boolean;
  onOpenAttachments: PebbleRowProps['onOpenAttachments'];
}) {
  const attachments = tx.attachmentCount ?? 0;
  const hasWarranties = rowHasWarranties(tx);
  if (attachments <= 0 && !hasWarranties) return null;
  return (
    <span data-testid="pebble-row-files" className="ml-auto flex shrink-0 items-center gap-2 pl-1 text-xs">
      {attachments > 0 && (
        <AttachmentBadge
          count={attachments}
          onInk={onInk}
          onOpen={onOpenAttachments && (() => onOpenAttachments(tx))}
        />
      )}
      {hasWarranties && <WarrantyBadge count={tx.warrantyCount!} onInk={onInk} />}
    </span>
  );
}

const PebbleRow = React.memo(function PebbleRow({
  tx,
  label,
  categoryLabel,
  color,
  categoryIcon,
  amount,
  converted,
  balanceText,
  showDescription,
  showAttachments,
  showTags,
  selectionMode,
  selected,
  inspected,
  isFuture,
  highlighted,
  scheduled,
  ...p
}: PebbleRowProps) {
  const isVoid = tx.status === TransactionStatus.VOID;
  const open = () => p.onRowClick(tx);
  // The deep-link target scrolls itself into view, as the table registers do.
  const rowRef = useScrollIntoViewWhen<HTMLLIElement>(highlighted);
  // The flash paints over the inspected row's ink, which would leave its light
  // text on the pale amber, so the row takes its ink once the flash is over.
  const inked = inspected && !highlighted;
  return (
    <li
      ref={rowRef}
      data-testid="pebble-row"
      data-scheduled={scheduled ? 'true' : undefined}
      tabIndex={0}
      aria-current={inspected ? 'true' : undefined}
      onClick={open}
      onKeyDown={(e) => {
        // A key on the status button is the button's, not the row's.
        if (e.target !== e.currentTarget) return;
        activateOnKey(open)(e);
      }}
      onContextMenu={(e) => p.onContextMenu(tx, e)}
      onMouseDown={(e) => p.onLongPressStart(tx, e)}
      onMouseUp={p.onLongPressEnd}
      onMouseLeave={p.onLongPressEnd}
      onTouchStart={(e) => p.onLongPressStartTouch(tx, e)}
      onTouchMove={p.onTouchMove}
      onTouchEnd={p.onLongPressEnd}
      onTouchCancel={p.onLongPressEnd}
      className={`ui-pebble-row flex items-center gap-3 sm:gap-3.5 min-h-[60px] px-3 sm:px-3.5 rounded-2xl cursor-pointer select-none touch-manipulation border-t border-gray-100 first:border-t-0 dark:border-gray-800 ${INTERACTIVE_ROW_FOCUS_CLASS} ${
        inked
          ? 'bg-gray-900 text-gray-50 dark:bg-gray-100 dark:text-gray-900'
          : selected
            ? 'bg-blue-50 dark:bg-blue-900/20'
            : scheduled
              ? `italic bg-purple-50/60 dark:bg-purple-900/10 ${HOVER_ROW_ON_PAGE}`
              : HOVER_ROW_ON_PAGE
      } ${isVoid ? 'opacity-50' : ''} ${isFuture && !isVoid && !scheduled ? 'opacity-60' : ''} ${highlighted ? HIGHLIGHT_FLASH : ''}`}
    >
      {selectionMode && !scheduled && (
        <span onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={selected}
            onChange={() => p.onToggleSelection?.(tx.id)}
            aria-label={label ?? undefined}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus-visible:ring-blue-500 h-4 w-4 cursor-pointer"
          />
        </span>
      )}
      <PayeeAvatar tx={tx} label={label} color={color} size="md" onInk={inked} onPayeeClick={p.onPayeeClick} />
      <span className="min-w-0 flex-1 sm:flex-[3_1_0%]">
        {/* The name line: the payee truncates, the pills beside it keep their
            width, and the memo only fills what is left (`basis-0`), so a long
            memo never pushes the name or a pill out. */}
        <span className="flex items-center gap-2 min-w-0 font-semibold text-[15px]">
          <span className={`truncate ${isVoid ? 'line-through' : ''}`}>{label || '-'}</span>
          {scheduled && (
            <span className="shrink-0 not-italic">
              <ScheduledRowBadge overdue={scheduled.occurrence.overdue} />
            </span>
          )}
          {/* The badge carries its own fill and ink, so it reads on the inked
              (inspected) row in both modes without an onInk variant. */}
          {rowHasDeliveries(tx) && <DeliveryStatusBadge transaction={tx} className="not-italic" />}
          {tx.sharedLink && <SharedLinkBadge transaction={tx} />}
          {tx.description && showDescription && (
            <span
              className={`min-w-0 flex-1 basis-0 truncate font-normal ${inked ? 'opacity-70' : 'text-gray-500 dark:text-gray-400'} max-sm:hidden ${isVoid ? 'line-through' : ''}`}
            >
              {' · '}<LinkifiedText text={tx.description} />
            </span>
          )}
        </span>
        {/* Phones put the category under the name, as the mockup's phone
            does, and the status beside it as the same tappable control the
            wider row has (a tap cycles it; it never opens the row). */}
        <span className={`sm:hidden flex items-center gap-1 min-w-0 text-xs ${inked ? 'opacity-70' : 'text-gray-500 dark:text-gray-400'}`}>
          <TransferLabel tx={tx} className="truncate" onTransferClick={p.onTransferClick}>
            {phoneTransferLabel(tx) ?? categoryLabel}
          </TransferLabel>
          {!scheduled && (
          <span className="shrink-0 -ml-1 [&>button]:text-xs [&>button]:px-2">
            <StatusCellButton status={tx.status} dense={false} onInk={inked} onCycle={() => p.onCycleStatus(tx)} disabled={tx.account?.isClosed === true} />
          </span>
          )}
          {showAttachments && <RowFileBadges tx={tx} onInk={inked} onOpenAttachments={p.onOpenAttachments} />}
        </span>
      </span>
      {/* The category column is the container the tags measure: they show
          beside the category only once the column has room for them. */}
      <span className={`@container/pebble-category hidden sm:flex items-center gap-2 min-w-0 sm:flex-[2_1_0%] text-sm ${inked ? 'opacity-80' : 'text-gray-500 dark:text-gray-400'}`}>
        {categoryIcon && !tx.isTransfer ? (
          <CategoryGlyph icon={categoryIcon} color={color} size={16} className="shrink-0" />
        ) : (
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${tx.isTransfer ? 'border-2 border-current box-border' : 'bg-gray-400'}`}
            style={!tx.isTransfer && color ? { backgroundColor: color } : undefined}
          />
        )}
        <TransferLabel tx={tx} className="truncate" onTransferClick={p.onTransferClick}>
          {categoryLabel}
        </TransferLabel>
        {showTags && <PebbleRowTags tx={tx} onInk={inked} onTagClick={p.onTagClick} />}
        {showAttachments && <RowFileBadges tx={tx} onInk={inked} onOpenAttachments={p.onOpenAttachments} />}
      </span>
      <span className="hidden sm:flex shrink-0 w-24 justify-start">
        {!scheduled && (
        <StatusCellButton status={tx.status} dense={false} onInk={inked} onCycle={() => p.onCycleStatus(tx)} disabled={tx.account?.isClosed === true} />
        )}
      </span>
      <span className={`shrink-0 text-right font-semibold text-[15px] sm:w-28 whitespace-nowrap ${isVoid ? 'line-through' : ''} ${amountTone(amount, inked)}`}>
        <MoneyFigure amount={amount} currencyCode={tx.currencyCode} />
        {converted && <span className="ml-0.5 text-xs font-normal">*</span>}
        <ProvisionalAmountBadge transaction={tx} onInk={inked} />
      </span>
      {balanceText !== null && (
        <span className={`hidden md:block shrink-0 w-24 text-right text-sm ${inked ? 'opacity-70' : 'text-gray-500 dark:text-gray-400'}`}>
          {balanceText}
        </span>
      )}
    </li>
  );
});

function Inspector({ tx, p }: { tx: Transaction; p: PebbleRegisterProps }) {
  const t = useTranslations('transactions');
  const td = useTranslations('deliveries');
  const ts = useTranslations('sharedExpenses');
  const tc = useTranslations('common');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const payeeDisplay = usePayeeDisplay();
  const label = payeeDisplay(tx);
  const categoryLabel = useCategoryLabel(p.categoryLabelMap)(tx);
  const color = tx.category
    ? (p.categoryColorMap?.get(tx.category.id) ?? tx.category.color)
    : null;
  const amount = rowAmount(tx, p.displayAmounts);
  const balance = p.runningBalances.get(tx.id);
  const linked = !!tx.linkedInvestmentTransactionId;
  const showEdit = !!p.onEdit && p.canEdit(tx);
  const showCopy = !linked && !!p.onDuplicate;
  const showSchedule = !linked && !!p.onScheduleRecurring;
  const showShare = !!p.onShareExpense && (p.canShareExpense?.(tx) ?? false);
  // A linked row's Delete removes the investment transaction it belongs to
  // (`TransactionList` routes it), so the row offers it like any other.
  const showDelete = p.canDelete(tx);
  const showConfirm =
    isProvisionalAmount(tx) && !!p.onConfirmAmount && (p.canConfirmAmount?.(tx) ?? false);
  return (
    <PebbleInspectorAside label={t('list.pebble.inspectorLabel')}>
      <div className="flex items-center gap-3.5">
        <PayeeAvatar tx={tx} label={label} color={color} size="lg" onPayeeClick={p.onPayeeClick} />
        <div className="min-w-0">
          <div className="ui-page-title truncate text-2xl leading-tight">{label || '-'}</div>
          <div className="text-gray-500 dark:text-gray-400">
            {amount < 0 ? t('list.header.payment') : t('list.header.deposit')}
            {' · '}
            {formatDate(tx.transactionDate)}
          </div>
        </div>
      </div>
      <div className="ui-page-title ui-pebble-inspector-amount">
        <MoneyFigure amount={amount} currencyCode={tx.currencyCode} display />
        <ProvisionalAmountBadge transaction={tx} align="start" />
      </div>
      <dl className="flex flex-col">
        <PebbleInspectorRow label={t('list.header.date')}>{formatDate(tx.transactionDate)}</PebbleInspectorRow>
        {categoryLabel && (
          <PebbleInspectorRow label={t('list.header.category')}>
            <TransferLabel tx={tx} onTransferClick={p.canOpenLinked?.(tx) ? p.onTransferClick : undefined}>
              {categoryLabel}
            </TransferLabel>
          </PebbleInspectorRow>
        )}
        {tx.account?.name && <PebbleInspectorRow label={t('list.header.account')}>{tx.account.name}</PebbleInspectorRow>}
        <PebbleInspectorRow label={t('list.header.status')}>
          <StatusCellButton
            status={tx.status}
            dense={false}
            onCycle={() => p.onCycleStatus(tx)}
            disabled={tx.account?.isClosed === true}
          />
        </PebbleInspectorRow>
        {rowHasDeliveries(tx) && (
          <PebbleInspectorRow label={td('title')}>
            <DeliveryStatusBadge transaction={tx} />
          </PebbleInspectorRow>
        )}
        {tx.sharedLink && (
          <PebbleInspectorRow label={ts('linkSection')}>
            <SharedLinkBadge transaction={tx} />
          </PebbleInspectorRow>
        )}
        {p.showRunningBalance && balance !== undefined && (
          <PebbleInspectorRow label={t(p.balanceBasis === 'filtered' ? 'list.pebble.filteredTotalAfter' : 'list.pebble.balanceAfter')}>
            {formatCurrency(balance, tx.currencyCode)}
          </PebbleInspectorRow>
        )}
        {tx.description && (
          <PebbleInspectorRow label={t('list.header.description')}>
            <LinkifiedText text={tx.description} />
          </PebbleInspectorRow>
        )}
        {tx.referenceNumber && (
          <PebbleInspectorRow label={t('list.header.refNumber')}>{tx.referenceNumber}</PebbleInspectorRow>
        )}
        {tx.tags && tx.tags.length > 0 && (
          <PebbleInspectorRow label={tx.isSplit ? t('list.pebble.transactionTags') : t('list.header.tags')}>
            <span
              role="list"
              aria-label={tx.isSplit ? t('list.pebble.transactionTags') : t('list.header.tags')}
              data-testid="pebble-inspector-tags"
              className="flex flex-wrap justify-end gap-1"
            >
              {tx.tags.map((tag) => (
                <PebbleTagPill key={tag.id} tag={tag} role="listitem" />
              ))}
            </span>
          </PebbleInspectorRow>
        )}
      </dl>
      <InspectorSplits
        tx={tx}
        categoryLabelMap={p.categoryLabelMap}
        categoryColorMap={p.categoryColorMap}
        categoryIconMap={p.categoryIconMap}
      />
      <InspectorAttachments tx={tx} />
      <InspectorWarranties tx={tx} />
      {(showEdit || showCopy || showSchedule || showShare || showDelete || showConfirm) && (
        <div className="flex flex-wrap gap-2">
          {showConfirm && (
            <button
              type="button"
              className={PEBBLE_INSPECTOR_PILL}
              title={t('provisional.confirmActionTitle')}
              onClick={() => p.onConfirmAmount?.(tx)}
            >
              {t('provisional.confirmAction')}
            </button>
          )}
          {showEdit && (
            <button type="button" className={PEBBLE_INSPECTOR_PILL} onClick={() => p.onEdit?.(tx)}>
              {tc('edit')}
            </button>
          )}
          {showCopy && (
            <button type="button" className={PEBBLE_INSPECTOR_PILL} onClick={() => p.onDuplicate?.(tx)}>
              {t('row.copyOptions.copy')}
            </button>
          )}
          {showSchedule && (
            <button type="button" className={PEBBLE_INSPECTOR_PILL} onClick={() => p.onScheduleRecurring?.(tx)}>
              {t('row.copyOptions.scheduleRecurring')}
            </button>
          )}
          {showShare && (
            <button type="button" className={PEBBLE_INSPECTOR_PILL} onClick={() => p.onShareExpense?.(tx)}>
              {ts('splitWithPeople')}
            </button>
          )}
          {showDelete && (
            <button
              type="button"
              disabled={p.deletingId === tx.id}
              className={PEBBLE_INSPECTOR_DELETE_PILL}
              onClick={() => p.onDeleteClick(tx)}
            >
              {tc('delete')}
            </button>
          )}
        </div>
      )}
    </PebbleInspectorAside>
  );
}

export function PebbleRegister(p: PebbleRegisterProps) {
  const t = useTranslations('transactions');
  const { formatCurrency } = useNumberFormat();
  const payeeDisplay = usePayeeDisplay();
  const categoryLabelOf = useCategoryLabel(p.categoryLabelMap);
  const registerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // The inspector shows a posted transaction; a scheduled row opens its own
  // choices instead, so it is never the one inspected.
  const isScheduled = (tx: Transaction) => p.scheduledById?.has(tx.id) === true;
  const inspected =
    p.transactions.find((tx) => tx.id === p.inspectedId && !isScheduled(tx)) ??
    p.transactions.find((tx) => !isScheduled(tx)) ??
    null;

  const groupTitle = (date: string) =>
    date === p.today
      ? t('list.today')
      : date === previousDay(p.today)
        ? t('list.pebble.yesterday')
        : registerGroupLabel(date, p.locale, p.today);

  const nodes: React.ReactNode[] = [];
  const cur: { open: { date: string; rows: React.ReactNode[] } | null } = { open: null };
  const flush = () => {
    const open = cur.open;
    if (!open) return;
    const figure = p.dayNet.get(open.date);
    const net = figure?.total.value ?? 0;
    const currency =
      figure?.currency ?? p.transactions.find((x) => x.transactionDate === open.date)?.currencyCode;
    const title = groupTitle(open.date);
    // One account's register is one currency: the balance is in the rows'.
    const closingCurrency = p.transactions.find((x) => x.transactionDate === open.date)?.currencyCode;
    nodes.push(
      <section key={open.date} aria-label={title}>
        <div className="flex items-baseline justify-between px-1.5 pt-4 pb-2">
          <h3 className="!font-sans !text-sm font-semibold text-gray-900 dark:text-gray-100">
            {title}
          </h3>
          <span
            className={`${net > 0 ? 'text-green-700 dark:text-green-400' : 'text-gray-500 dark:text-gray-400'}${p.dayBalance ? ' hidden md:inline' : ''}`}
          >
            {figure ? (
              <PartialTotal total={figure.total} displayCurrency={figure.currency}>
                {net > 0 ? '+' : ''}{formatCurrency(net, currency)}
              </PartialTotal>
            ) : (
              formatCurrency(net, currency)
            )}
          </span>
          {p.dayBalance && (
            <DayClosingBalance
              className="md:hidden"
              date={open.date}
              closing={p.dayBalance}
              currencyCode={closingCurrency}
              direction={p.registerDirection}
              basis={p.balanceBasis}
            />
          )}
        </div>
        <ul className="rounded-2xl bg-white p-1 shadow-card dark:bg-gray-900 dark:shadow-card-dark">
          {open.rows}
        </ul>
      </section>,
    );
    cur.open = null;
  };
  p.transactions.forEach((tx, index) => {
    if (cur.open && cur.open.date !== tx.transactionDate) flush();
    if (index === p.todayDividerIndex) {
      flush();
      nodes.push(
        <div key="today-divider" className="flex items-center gap-3 px-1.5 pt-4">
          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
          <span className="text-xs font-medium text-blue-500 dark:text-blue-400 uppercase tracking-wider">
            {t('list.today')}
          </span>
          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
        </div>,
      );
    }
    if (!cur.open) cur.open = { date: tx.transactionDate, rows: [] };
    const balance = p.runningBalances.get(tx.id);
    cur.open.rows.push(
      <PebbleRow
        key={tx.id}
        tx={tx}
        label={payeeDisplay(tx)}
        categoryLabel={categoryLabelOf(tx)}
        color={tx.category ? (p.categoryColorMap?.get(tx.category.id) ?? tx.category.color) : null}
        categoryIcon={tx.category ? (p.categoryIconMap?.get(tx.category.id) ?? tx.category.icon) : null}
        amount={rowAmount(tx, p.displayAmounts)}
        converted={p.displayAmounts.has(tx.id)}
        balanceText={
          p.showRunningBalance
            ? (balance !== undefined ? formatCurrency(balance, tx.currencyCode) : '-')
            : null
        }
        showDescription={!p.hidden.has('description')}
        showAttachments={!p.hidden.has('attachments')}
        showTags={!p.hidden.has('tags')}
        selectionMode={!!p.selectionMode}
        selected={p.selectionMode && !isScheduled(tx) ? p.isRowSelected(tx.id) : false}
        inspected={p.inspectorVisible && inspected?.id === tx.id}
        isFuture={tx.transactionDate > p.today}
        highlighted={!!p.highlightTransactionId && p.highlightTransactionId === tx.id}
        scheduled={p.scheduledById?.get(tx.id)}
        onRowClick={p.onRowClick}
        onPayeeClick={p.onPayeeClick}
        onTransferClick={p.canOpenLinked?.(tx) ? p.onTransferClick : undefined}
        onTagClick={p.onTagClick}
        onToggleSelection={p.onToggleSelection}
        onLongPressStart={p.onLongPressStart}
        onLongPressStartTouch={p.onLongPressStartTouch}
        onLongPressEnd={p.onLongPressEnd}
        onTouchMove={p.onTouchMove}
        onContextMenu={p.onContextMenu}
        onCycleStatus={p.onCycleStatus}
        onOpenAttachments={p.canOpenAttachments?.(tx) ? p.onOpenAttachments : undefined}
      />,
    );
  });
  flush();

  const showInspector = p.inspectorVisible && !!inspected;
  usePebbleFirstBlockOffset(registerRef, listRef, showInspector, p.transactions);

  return (
    <div ref={registerRef} className="ui-pebble-register flex items-start gap-6 px-4 pb-4">
      <div ref={listRef} className="min-w-0 flex-1">
        {p.sortStrip}
        {nodes}
      </div>
      {showInspector && <Inspector tx={inspected} p={p} />}
    </div>
  );
}
