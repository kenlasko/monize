'use client';

import { useState, memo, type JSX, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useFrequencyLabel } from './useFrequencyLabel';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useLocalizedAmount } from '@/hooks/useLocalizedAmount';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import {
  estimatedOccurrenceOriginalAmount,
  nextOccurrenceDueDate,
  nextOccurrenceEffectiveAmount,
  occurrenceFollowsEstimate,
  overrideEffectiveAmount,
  scheduleEffectiveAmount,
} from '@/lib/scheduled-effective-amount';
import { estimateSubjectOf, useAmountEstimateText } from './useAmountEstimateText';
import { useLongPress, type LongPressRowHandlers } from '@/hooks/useLongPress';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { RowActions } from '@/components/ui/row-actions/RowActions';
import { RowActionSheet } from '@/components/ui/row-actions/RowActionSheet';
import {
  HIGHLIGHT_FLASH,
  HIGHLIGHT_FLASH_CELL,
  useScrollIntoViewWhen,
} from '@/hooks/useHighlightTarget';
import { useTableDensity, type DensityLevel } from '@/hooks/useTableDensity';
import { useDensityPreference } from '@/store/densityStore';
import { useIsMobile } from '@/hooks/useIsMobile';
import { CellLabel, TABLE_BODY_CLASS, TABLE_CLASS } from '@/components/ui/Table';
import { Badge } from '@/components/ui/Badge';
import { useAccountPickerIcon } from '@/components/accounts/shared/AccountPickerIcon';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { ScheduledSplitTooltip } from '@/components/scheduled-transactions/ScheduledSplitTooltip';
import {
  buildScheduledActions,
  RowActionsButton,
  runScheduledAction,
  scheduledConfirmConfig,
  ScheduledEmptyState,
  ScheduledLastPaid,
  useDueDateStatus,
  useScheduledAmountFormatter,
  type ConfirmAction,
  type ConfirmState,
  type DueDateStatus,
} from '@/components/scheduled-transactions/ScheduledTransactionListParts';
import {
  BILLS_ACTIONS_BUTTON,
  BILLS_ACTIONS_INLINE,
  BILLS_COLUMN_CLASS,
  ScheduledTransactionListHead,
} from '@/components/scheduled-transactions/ScheduledTransactionListHead';
import {
  autoPostState,
  DEFAULT_BILLS_SORT,
  scheduledCategoryText,
  type BillsSort,
  type BillsSortField,
} from '@/lib/bills-sort';

/**
 * Cash impact of a scheduled transaction occurrence, taking nextOverride into
 * account when `useOverride` is true. This is the server's effective amount --
 * what the occurrence would post *today* -- not the persisted `amount` and not a
 * locally recomputed one (issue #1247). A scheduled investment's stored `amount`
 * is its security-currency cash impact, converted at the *current* settlement
 * rate; recomputing the pre-FX figure here (which this list used to do) showed a
 * number in one currency under another currency's code, and disagreed with both
 * the cash-flow forecast and the posting. `null` means the amount is unknown.
 */
function scheduledOccurrenceAmount(
  transaction: ScheduledTransaction,
  useOverride: boolean,
): number | null {
  const override = useOverride ? transaction.nextOverride : null;
  return override
    ? overrideEffectiveAmount(transaction, override).amount
    : scheduleEffectiveAmount(transaction).amount;
}

/**
 * A scheduled transfer's `transferAccount` is its DESTINATION -- the account the
 * money lands in when the occurrence posts -- so the tooltip's direction is
 * fixed here rather than read off the amount's sign with `transferDirection`.
 * That helper answers a different question: which way a POSTED leg moved, asked
 * with that leg's own amount, and a schedule has one row rather than two.
 * Changing this to derive from the sign would be a behaviour change, not a
 * localization, and needs its own decision.
 */
const SCHEDULED_TRANSFER_DIRECTION = 'to';

/** The account's mark, as `useAccountPickerIcon` hands it out. */
type AccountIconFn = ReturnType<typeof useAccountPickerIcon>;

/**
 * What the Category column shows, in BOTH of this row's layouts: a five-way
 * decision -- an investment chip naming the action and the security, a transfer
 * chip, a split chip counting its lines, the category's own colour-mixed pill,
 * or the muted em dash for a row with no category at all -- so it lives in one
 * place rather than being re-decided by a layout mode. It stays in THIS file
 * rather than beside the other shared pieces because these chips spell the
 * recorded pill fingerprint, and that baseline is keyed per file.
 *
 * The chip takes `max-w-full` and truncates its label inside itself the way
 * `CategoryPill` does -- `title` included, since a label its track cut has to
 * stay recoverable.
 */
function ScheduledCategoryMarker({
  transaction,
  badgePadding,
  categoryColor,
  categoryLabel,
  categoryLabelMap,
  accountNameMap,
}: {
  transaction: ScheduledTransaction;
  badgePadding: string;
  categoryColor: string | null;
  /** The category's whole "Parent: Child" path; its own name when none is known. */
  categoryLabel: string | null;
  /** For the split tooltip's lines: "Parent: Child" per category id. */
  categoryLabelMap?: Map<string, string>;
  /** For the split tooltip's lines: account name per id. */
  accountNameMap?: Map<string, string>;
}) {
  const t = useTranslations('scheduledTransactions');
  // The transfer tooltip below reuses a string another surface already owns
  // rather than adding a second spelling of it: `common.transferPayee` is the
  // same "Transfer to <account>" the register resolves for a blank transfer
  // payee. The split badge's lines are `ScheduledSplitTooltip`'s.
  const tCommon = useTranslations('common');
  const bound = (n: ReactNode) => <span className="truncate">{n}</span>;
  const transferAccountName = transaction.transferAccount?.name;
  // The words the sort ranks by (`scheduledCategoryText`), so the order and
  // the chip cannot disagree.
  const text = scheduledCategoryText(
    transaction,
    {
      investment: t('form.tabs.investment'),
      transfer: t('form.tabs.transfer'),
      split: (count) => t('list.splitBadge', { count }),
    },
    categoryLabel,
  );
  return transaction.isInvestment ? (
    <Badge
      className={`${badgePadding} max-w-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200`}
      title={
        transaction.investmentSecurity
          ? `${transaction.investmentAction || ''} ${transaction.investmentSecurity.symbol || transaction.investmentSecurity.name}`.trim()
          : (text ?? undefined)
      }
    >
      {bound(text)}
    </Badge>
  ) : transaction.isTransfer ? (
    <Badge
      variant="blue"
      className={`${badgePadding} max-w-full`}
      // No counterpart name means no label, exactly as `transferPayeeParams`
      // decides it for the register: the filler word it used to interpolate
      // ("Transfer to account") named nothing the reader could act on.
      title={
        transferAccountName
          ? tCommon('transferPayee', {
              direction: SCHEDULED_TRANSFER_DIRECTION,
              name: transferAccountName,
            })
          : undefined
      }
    >
      {bound(text)}
    </Badge>
  ) : transaction.isSplit ? (
    // The lines of the next occurrence, each with its amount, one per row.
    <ScheduledSplitTooltip
      transaction={transaction}
      categoryLabelMap={categoryLabelMap}
      accountNameMap={accountNameMap}
      badge={
        <Badge variant="purple" className={`${badgePadding} max-w-full`}>
          {bound(text)}
        </Badge>
      }
    />
  ) : transaction.category ? (
    <Badge
      className={`${badgePadding} max-w-full`}
      // The label can be cut: `CategoryPill` pairs its inner `truncate` with a
      // `title`, and copying the truncation without the recovery leaves the one
      // surface that shows a category unable to read it.
      title={text ?? undefined}
      style={{
        backgroundColor: categoryColor
          ? `color-mix(in srgb, ${categoryColor} 15%, var(--category-bg-base, #e5e7eb))`
          : 'var(--category-bg-base, #e5e7eb)',
        color: categoryColor
          ? `color-mix(in srgb, ${categoryColor} 85%, var(--category-text-mix, #000))`
          : 'var(--category-text-base, #6b7280)',
      }}
    >
      {bound(text)}
    </Badge>
  ) : (
    <span className="text-xs text-gray-400 dark:text-gray-500">{'\u2014'}</span>
  );
}

/**
 * The Account column, in BOTH layouts: the account's mark (its institution's
 * favicon, else the account-type icon, as the pickers and the accounts list
 * draw it) ahead of its name. The name is the one thing that may truncate, and
 * keeps a `title` so a cut name stays readable.
 */
function ScheduledAccountMarker({
  account,
  accountIcon,
  className,
}: {
  account: ScheduledTransaction['account'];
  accountIcon: AccountIconFn;
  className: string;
}) {
  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`}>
      {account && <span className="flex flex-shrink-0 items-center">{accountIcon(account)}</span>}
      <span className="min-w-0 truncate" title={account?.name}>
        {account?.name}
      </span>
    </div>
  );
}

/**
 * What the Auto column shows, in BOTH layouts: the auto-post chip, or the muted
 * em dash for a schedule the user posts by hand -- a decision, not a label, so a
 * layout mode never re-makes it. It is a READ-ONLY marker, never a toggle: the
 * schedule's flag is set on its own form, an occurrence's on Edit Occurrence.
 *
 * When the next occurrence's own choice departs from the schedule's (it opts in
 * on a schedule posted by hand, or out on one that posts itself), the chip says
 * so for that occurrence, with the date in its help. The answer is the
 * server's (`nextOccurrenceAutoPosts`). An inactive schedule posts nothing, so
 * it shows its own setting as before.
 */
function ScheduledAutoMarker({
  transaction,
  badgePadding,
}: {
  transaction: ScheduledTransaction;
  badgePadding: string;
}) {
  const t = useTranslations('scheduledTransactions');
  const { formatDate } = useDateFormat();
  const state = autoPostState(transaction);
  if (state === 'nextOn' || state === 'nextOff') {
    const nextAutoPosts = state === 'nextOn';
    const date = formatDate(nextOccurrenceDueDate(transaction));
    const label = nextAutoPosts ? t('list.autoPostNextOnBadge') : t('list.autoPostNextOffBadge');
    const help = nextAutoPosts
      ? t('list.autoPostNextOnTitle', { date })
      : t('list.autoPostNextOffTitle', { date });
    return (
      <span className="inline-flex items-center gap-1">
        <Badge variant={nextAutoPosts ? 'blue' : 'amber'} className={badgePadding}>
          {label}
        </Badge>
        <InfoTooltip text={help} iconClassName="h-3.5 w-3.5" usePortal />
      </span>
    );
  }
  // The schedule's own setting as the cron reads it: an estimated schedule
  // never auto-posts, whatever a legacy `auto_post` says.
  return state === 'on' ? (
    <Badge variant="green" className={badgePadding}>
      {t('list.autoPostBadge')}
    </Badge>
  ) : (
    <span className="text-xs text-gray-400 dark:text-gray-500">{'\u2014'}</span>
  );
}

/**
 * What the Schedule column shows, in BOTH layouts: the next due date (with the
 * slot's own date struck through when an override moved the occurrence), then
 * the frequency, the occurrences remaining and the "N modified" chip.
 *
 * `dueDateStatus` is passed rather than derived so the CARD can pass `null`:
 * there the overdue chip sits beside the name on line 1, exactly where the tier
 * row's own phone sub-line puts it, and drawing it here too would print it
 * twice on one card.
 */
function ScheduledScheduleDetails({
  transaction,
  formatDate,
  dueDateStatus,
  stackedLines,
}: {
  transaction: ScheduledTransaction;
  formatDate: (date: string) => string;
  dueDateStatus: DueDateStatus | null;
  stackedLines: string;
}) {
  const t = useTranslations('scheduledTransactions');
  const frequencyLabel = useFrequencyLabel();
  return (
    <div className={stackedLines}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-gray-900 dark:text-gray-100">
        <span className="ui-sched-date whitespace-nowrap">
        {/* Show override date if it differs from the original next due date */}
        {transaction.nextOverride?.overrideDate &&
         transaction.nextDueDate &&
         transaction.nextOverride.overrideDate !== String(transaction.nextDueDate).split('T')[0] ? (
          <span className="inline-flex flex-col align-middle">
            <span className="text-xs text-gray-400 dark:text-gray-500 line-through leading-tight">
              {formatDate(transaction.nextDueDate)}
            </span>
            {/* What the struck-through pair means is an InfoTooltip, not a
                hover-only `title`: a phone and a keyboard reach it too. */}
            <span className="inline-flex items-center gap-1 leading-tight">
              <span>{formatDate(transaction.nextOverride.overrideDate)}</span>
              <InfoTooltip
                text={t('list.modifiedDateTitle')}
                iconClassName="h-3.5 w-3.5"
                usePortal
              />
            </span>
          </span>
        ) : (
          transaction.nextDueDate ? formatDate(transaction.nextDueDate) : '\u2014'
        )}
        </span>
        {dueDateStatus && (
          <Badge className={`px-1.5 ${dueDateStatus.className}`}>{dueDateStatus.label}</Badge>
        )}
      </div>
      <div className="ui-sched-freq text-xs text-gray-500 dark:text-gray-400">
        {frequencyLabel(transaction)}
        {transaction.occurrencesRemaining !== null && (
          <span className="ml-1">{'\u00b7'} {t('list.occurrencesRemaining', { count: transaction.occurrencesRemaining })}</span>
        )}
        {transaction.overrideCount !== undefined && transaction.overrideCount > 0 && (
          <span className="ml-1.5 inline-flex items-center gap-1 align-middle">
            <Badge variant="purple" className="px-1.5">
              {t('list.modifiedBadge', { count: transaction.overrideCount })}
            </Badge>
            <InfoTooltip
              text={t('list.modifiedTitle', { count: transaction.overrideCount })}
              iconClassName="h-3.5 w-3.5"
              usePortal
            />
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The Amount column's figure, in BOTH layouts: the occurrence's EFFECTIVE
 * amount and its settlement currency -- what it would post today -- never the
 * persisted snapshot (issue #1247). Nothing here is re-decided by a layout
 * mode: the struck-through base beside an overridden amount, the foreign-
 * currency line under a converted estimate and the muted placeholder a null
 * amount falls to are one implementation, called twice.
 */
function ScheduledAmountValue({
  transaction,
  formatAmount,
}: {
  transaction: ScheduledTransaction;
  formatAmount: (amount: number | null | undefined, currencyCode?: string) => JSX.Element;
}) {
  const t = useTranslations('scheduledTransactions');
  const formatAmountLocal = useLocalizedAmount();
  const estimateText = useAmountEstimateText();
  const baseAmount = scheduledOccurrenceAmount(transaction, false);
  // The currency the effective amount is expressed in -- the settlement
  // account's for an investment schedule, not the brokerage's `currencyCode`
  // (issue #1247).
  const amountCurrency = scheduleEffectiveAmount(transaction).currencyCode;
  const overrideAmount = transaction.nextOverride
    ? scheduledOccurrenceAmount(transaction, true)
    : null;
  // An occurrence that follows the estimate is priced at its own month's
  // figure, which an override moving it into another month changes without
  // anyone changing the amount (issue #2096): only a stated amount is a
  // modification.
  const followsEstimate = occurrenceFollowsEstimate(transaction, transaction.nextOverride);
  const isModified =
    !followsEstimate &&
    overrideAmount != null &&
    baseAmount != null &&
    Number(overrideAmount) !== Number(baseAmount);
  // A foreign-currency schedule shows the fixed amount the biller charges
  // under the converted estimate, as a foreign-entered transaction row does.
  // An estimated one shows its month's biller-currency estimate (issue
  // #2458), and nothing while that is unknown, never the stored snapshot.
  const foreignFigure = !transaction.originalCurrencyCode
    ? null
    : followsEstimate
      ? (estimatedOccurrenceOriginalAmount(transaction, nextOccurrenceDueDate(transaction)) ??
        null)
      : transaction.originalAmount != null
        ? Number(transaction.originalAmount)
        : null;
  const foreignLine =
    transaction.originalCurrencyCode && foreignFigure !== null ? (
      <div className="flex items-center justify-end gap-1 text-xs font-normal text-gray-500 dark:text-gray-400">
        <span>
          {transaction.originalCurrencyCode}{' '}
          {formatAmountLocal(
            Math.abs(foreignFigure),
            getDecimalPlacesForCurrency(transaction.originalCurrencyCode),
          )}
        </span>
        <InfoTooltip
          text={t('list.foreignAmountTitle')}
          iconClassName="h-3.5 w-3.5"
          align="right"
          usePortal
        />
      </div>
    ) : null;
  // The next occurrence's amount is the history estimate (issue #2096): say
  // so, and where it comes from or why it is unknown.
  const estimatedLine = followsEstimate ? (
    <div className="flex items-center justify-end gap-1 text-xs font-normal text-gray-500 dark:text-gray-400">
      <span>{t('list.estimatedLabel')}</span>
      <InfoTooltip
        text={estimateText(
          transaction.amountEstimate,
          estimateSubjectOf(transaction),
          nextOccurrenceDueDate(transaction),
        )}
        iconClassName="h-3.5 w-3.5"
        align="right"
        usePortal
      />
    </div>
  ) : null;
  if (isModified) {
    return (
      <div className="flex flex-col items-end">
        <span className="text-xs text-gray-400 dark:text-gray-500 line-through">
          {formatAmount(baseAmount, amountCurrency)}
        </span>
        <span className="inline-flex items-center gap-1">
          <span>{formatAmount(overrideAmount, amountCurrency)}</span>
          <InfoTooltip
            text={t('list.modifiedAmountTitle')}
            iconClassName="h-3.5 w-3.5"
            align="right"
            usePortal
          />
        </span>
        {foreignLine}
      </div>
    );
  }
  // A paycheque's yearly deduction maximums change what it pays without anyone
  // editing it, so that figure stands alone, with nothing struck through.
  const shownAmount =
    transaction.nextOccurrenceAmount !== undefined
      ? nextOccurrenceEffectiveAmount(transaction).amount
      : followsEstimate && transaction.nextOverride
        ? overrideAmount
        : baseAmount;
  return (
    <>
      {formatAmount(shownAmount, amountCurrency)}
      {foreignLine}
      {estimatedLine}
    </>
  );
}

interface ScheduledTransactionRowProps {
  transaction: ScheduledTransaction;
  isProcessing: boolean;
  density: DensityLevel;
  cellPadding: string;
  /** Row position, for the striping that carries a row across a dense table. */
  index: number;
  /** The row above falls due the same day: Folio prints the day once. */
  sameDay?: boolean;
  formatDate: (date: string) => string;
  formatAmount: (amount: number | null | undefined, currencyCode?: string) => JSX.Element;
  getDueDateStatus: (nextDueDate: string | undefined | null) => DueDateStatus | null;
  getRowHandlers: (transaction: ScheduledTransaction) => LongPressRowHandlers;
  onPost?: (transaction: ScheduledTransaction) => void;
  onOpenConfirm: (action: 'post' | 'skip' | 'delete', transaction: ScheduledTransaction) => void;
  onEdit?: (transaction: ScheduledTransaction) => void;
  onEditOccurrence?: (transaction: ScheduledTransaction) => void;
  /** Opens the row's action sheet, the one a long press opens. */
  onOpenActions: (transaction: ScheduledTransaction) => void;
  categoryColorMap?: Map<string, string | null>;
  /** "Parent: Child" per category id (`buildCategoryLabelMap`), the whole path the chip names. */
  categoryLabelMap?: Map<string, string>;
  /** Account name per id, for the split tooltip's override lines. */
  accountNameMap?: Map<string, string>;
  /** The account's mark, drawn once by the list (`useAccountPickerIcon`). */
  accountIcon: AccountIconFn;
  isHighlighted?: boolean;
  /**
   * Render the row as a wrapped card instead of the tier table's cells. The
   * list sets it for phones at Normal density only (Model B: on a phone the
   * density toggle picks the layout); every other width and density renders
   * the tier row below, unchanged.
   *
   * The card carries SIX of this table's seven columns: Name / Payee, Amount,
   * Schedule, Account, Category and Auto. FOUR of them a phone-width tier row
   * does not show at all (`BILLS_COLUMN_CLASS`), so the card is how they get
   * back on screen; Name / Payee and Amount are the two a phone already shows.
   *
   * ONE column is left out: **Actions**. Its five verbs are in the sheet that a
   * long press, a right-click and the card's own "More actions" button open.
   * Nothing else is dropped -- everything hanging under a cell rides
   * along: the payee sub-line, the struck-through original date of a moved
   * occurrence, the occurrences-remaining count, the "N modified" chip, the
   * struck-through base beside an overridden amount and the foreign-currency
   * line under a converted estimate. The tier's own `sm:hidden` sub-line is not
   * an omission either -- it restates the due date and frequency that line 2
   * carries captioned and in full, and its overdue chip survives on line 1
   * beside the name, where that sub-line puts it.
   *
   * The three lines are: Name (with the payee sub-line and the due-status chip)
   * and Amount; Schedule and Account; Category and Auto.
   *
   * The tier row draws its five actions inline where the list is wide enough
   * (`BILLS_ACTIONS_INLINE`), and carries the same button below that.
   */
  wrapped?: boolean;
}

const ScheduledTransactionRow = memo(function ScheduledTransactionRow({
  transaction,
  isProcessing,
  density,
  cellPadding,
  index,
  sameDay = false,
  formatDate,
  formatAmount,
  getDueDateStatus,
  getRowHandlers,
  onPost,
  onOpenConfirm,
  onEdit,
  onEditOccurrence,
  categoryColorMap,
  categoryLabelMap,
  accountNameMap,
  accountIcon,
  isHighlighted,
  wrapped = false,
  onOpenActions,
}: ScheduledTransactionRowProps) {
  const rowRef = useScrollIntoViewWhen<HTMLTableRowElement>(!!isHighlighted);
  const t = useTranslations('scheduledTransactions');
  const frequencyLabel = useFrequencyLabel();
  const categoryColor = transaction.category
    ? (categoryColorMap?.get(transaction.category.id) ?? transaction.category.color)
    : null;
  const categoryLabel = transaction.category
    ? (categoryLabelMap?.get(transaction.category.id) ?? null)
    : null;
  const effectiveDueDate = transaction.nextOverride?.overrideDate || transaction.nextDueDate || '';
  const dueDateStatus = effectiveDueDate ? getDueDateStatus(effectiveDueDate) : null;
  const payee = transaction.payeeName || transaction.payee?.name;
  const isOverdue = dueDateStatus?.label === t('list.dueDateStatus.overdue');
  // One expression, used by the row and by the sticky actions cell that has to
  // sit on the same ground as the row it belongs to.
  const rowBackground = isOverdue
    ? 'bg-red-50 dark:bg-table-overdue-dark'
    : density !== 'normal' && index % 2 === 1
      ? 'bg-gray-50 dark:bg-table-stripe-dark'
      : 'bg-white dark:bg-gray-900';
  const badgePadding = density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-0.5';
  // At dense a row is one line: the secondary line each of these cells carries
  // sits beside its primary rather than under it. Nothing is dropped -- the
  // payee, the frequency and the occurrence count are all still on screen.
  const stackedLines = density === 'dense' ? 'flex items-baseline gap-1.5 flex-wrap' : '';

  // Phone + Normal density: one wrapped card per row instead of the tier
  // table's cells (see the `wrapped` prop). It is a LAYOUT mode, not a different
  // set of facts -- the amount, the schedule details, the category chip and the
  // auto-post marker are the same components the tier renders, so the two cannot
  // disagree about what an occurrence costs, when it falls due or what an absent
  // category looks like. The row's handlers own the click and the long press;
  // the one control inside, the actions button, stops its own click.
  if (wrapped) {
    return (
      <tr
        ref={rowRef}
        className={`ui-sched-row group hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer select-none ${!transaction.isActive ? 'opacity-50' : ''} ${rowBackground} ${isHighlighted ? HIGHLIGHT_FLASH : ''}`}
        data-same-day={sameDay || undefined}
        {...getRowHandlers(transaction)}
      >
        <td className="p-0">
          {/* The inset is the density table's, not a hand-picked one. */}
          <div className={cellPadding}>
            {/* A grid, not a flex row, and `minmax(0,1fr)` rather than a plain
                `1fr`: a track that may be zero lets the name and the account
                shrink, where a flex item's `min-w-0` still contributes its
                nowrap text's full width to the table's minimum -- and on a phone
                that is not merely a scrollbar, since mobile Chrome sizes the
                `position: fixed` viewport from the page's widest content. */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 items-start">
              {/* Line 1, left: the row's identity. The tier cell lets the name
                  WRAP, so `truncate` would cut it to one line; `line-clamp-2`
                  keeps two, and a wrapping box adds no minimum width, so
                  containment is identical to `truncate`. What that costs: a name
                  past two lines IS shortened here where the tier wrapped it
                  whole, recoverable through `title` for a pointer and for
                  assistive technology but not for a tap. Two lines is the bound
                  the register, securities and payees cards use -- unclamped, one
                  name pushes the amount and the schedule down a screen.
                  `flex-wrap` then keeps the name the IDENTITY of the card: it is
                  the only shrinkable item here, while the overdue chip cannot
                  shrink below its own words ("Yakında Vadesi Doluyor" in `tr`)
                  and would otherwise take its width out of the name's. Wrapping
                  drops the chip to its own line instead; a short name keeps it
                  inline. The chip describes itself, so no caption. */}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div
                    className="min-w-0 text-sm font-medium text-gray-900 dark:text-gray-100 line-clamp-2"
                    title={transaction.name}
                  >
                    {transaction.name}
                  </div>
                  {dueDateStatus && (
                    <Badge className={`px-1.5 ${dueDateStatus.className}`}>{dueDateStatus.label}</Badge>
                  )}
                </div>
                {payee && payee !== transaction.name && (
                  <div className="text-xs text-gray-500 dark:text-gray-400 line-clamp-2" title={payee}>
                    {payee}
                  </div>
                )}
              </div>
              {/* Line 1, right: the key figure, under the header label the card
                  dropped. The caption is its own node above the value's, so a
                  test still matches the amount alone. `whitespace-nowrap` goes
                  on the VALUE, never the wrapper: this is an `auto` track whose
                  minimum is its item's min-content, so a nowrap wrapper would
                  size it from whichever is wider, the figure or the CAPTION. The
                  figure must not wrap (a locale grouping thousands with a thin
                  space breaks it in two) and is never truncated. */}
              <div className="text-right">
                <CellLabel>{t('list.columns.amount')}</CellLabel>
                <div className="text-sm font-medium whitespace-nowrap">
                  <ScheduledAmountValue transaction={transaction} formatAmount={formatAmount} />
                </div>
              </div>
              {/* Line 2: two EQUAL zero-minimum tracks (`grid-cols-2` is
                  `repeat(2, minmax(0,1fr))`), never an `auto` beside a `1fr`.
                  An `auto` track takes its item's MAX-content when there is any
                  room, so a captioned value in one starves the `1fr` beside it
                  -- and a caption is a locale-sized width input
                  ("Pianificazione" in `it`), while the frequency runs to
                  "Toutes les 4 semaines" in `fr`. Equal tracks let a long
                  caption buy a second line of height instead of the column
                  beside it. The schedule slot's values are deliberately NOT
                  nowrap: it holds a sentence-like frequency line, and a wrapped
                  date is untidy where a wrapped money figure is unreadable. The
                  account NAME is the one thing here that may truncate. */}
              <div className="col-span-2 grid grid-cols-2 items-start gap-x-4">
                <div className="min-w-0">
                  <CellLabel>{t('list.columns.schedule')}</CellLabel>
                  <ScheduledScheduleDetails
                    transaction={transaction}
                    formatDate={formatDate}
                    dueDateStatus={null}
                    stackedLines=""
                  />
                  {/* Under the schedule rather than in a slot of its own: a
                      date is short, and a third slot on this line would take
                      width from the account name beside it. */}
                  <div className="mt-1">
                    <CellLabel>{t('list.columns.lastPaid')}</CellLabel>
                    <div className="ui-sched-last-paid text-sm text-gray-900 dark:text-gray-100">
                      <ScheduledLastPaid transaction={transaction} formatDate={formatDate} />
                    </div>
                  </div>
                </div>
                <div className="min-w-0">
                  <CellLabel>{t('list.columns.account')}</CellLabel>
                  <ScheduledAccountMarker
                    account={transaction.account}
                    accountIcon={accountIcon}
                    className="text-sm text-gray-900 dark:text-gray-100"
                  />
                </div>
              </div>
              {/* Line 3: the category chip in a zero-minimum track, the
                  auto-post marker in an `auto` one. `auto` is safe for the
                  second slot alone because BOTH its caption and its value are
                  bounded and short in every locale (longest caption "Otomatis",
                  longest chip "Увімк."), while the chip beside it carries a
                  category name of any length -- and a chip does not shrink
                  inside a squeezed track, it overflows into its neighbour, so
                  here it takes `max-w-full` and truncates.

                  Both slots are captioned even though a chip normally describes
                  itself, because each has a branch that does not: a schedule
                  with no category and one that does not auto-post both render a
                  bare em dash, which uncaptioned says nothing about what it is
                  of -- the job the column header used to do. The caption sits on
                  the slot rather than the dash branch, so the line keeps its
                  shape row to row. */}
              <div className="col-span-2 grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-x-3">
                <div className="min-w-0">
                  <CellLabel>{t('list.columns.category')}</CellLabel>
                  <ScheduledCategoryMarker
                    transaction={transaction}
                    badgePadding={badgePadding}
                    categoryColor={categoryColor}
                    categoryLabel={categoryLabel}
                    categoryLabelMap={categoryLabelMap}
                    accountNameMap={accountNameMap}
                  />
                </div>
                <div className="text-right">
                  <CellLabel>{t('list.columns.auto')}</CellLabel>
                  <ScheduledAutoMarker transaction={transaction} badgePadding={badgePadding} />
                </div>
                <RowActionsButton transaction={transaction} onOpen={onOpenActions} />
              </div>
            </div>
          </div>
        </td>
      </tr>
    );
  }

  // Built below the card branch, not above it: the row actions are consumed by
  // the tier `RowActions` cell alone -- the card sends them to the long-press
  // sheet the list mounts -- so building them for a wrapped row would be five
  // objects and five catalog lookups per row, per render, on the one surface
  // that never uses them (the same reason `SecurityList` builds them here).
  const actions = buildScheduledActions(
    transaction,
    isProcessing,
    {
      post: t('list.contextMenu.postTransaction'),
      skip: t('list.contextMenu.skipOccurrence'),
      editOccurrence: t('list.contextMenu.editOccurrence'),
      editSchedule: t('list.contextMenu.editSchedule'),
      delete: t('list.contextMenu.delete'),
    },
    { onPost, onOpenConfirm, onEdit, onEditOccurrence },
  );

  return (
    <tr
      ref={rowRef}
      className={`ui-sched-row group hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer select-none ${!transaction.isActive ? 'opacity-50' : ''} ${rowBackground} ${isHighlighted ? HIGHLIGHT_FLASH : ''}`}
      data-same-day={sameDay || undefined}
      {...getRowHandlers(transaction)}
    >
      {/* Name / Payee */}
      <td className={cellPadding}>
        <div className={`min-w-32 ${stackedLines}`}>
          <div className="text-sm font-medium text-gray-900 dark:text-gray-100">{transaction.name}</div>
          {payee && payee !== transaction.name && (
            <div className="text-xs text-gray-500 dark:text-gray-400">{payee}</div>
          )}
        </div>
        {/* Mobile-only: show schedule info under name */}
        <div className="sm:hidden mt-0.5">
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {effectiveDueDate ? formatDate(effectiveDueDate) : '\u2014'}
            {' \u00b7 '}{frequencyLabel(transaction)}
          </div>
          {dueDateStatus && (
            <Badge className={`mt-0.5 px-1.5 ${dueDateStatus.className}`}>{dueDateStatus.label}</Badge>
          )}
        </div>
      </td>

      {/* Account */}
      <td className={`${cellPadding} ${BILLS_COLUMN_CLASS.account}`}>
        {/* Between a floor and a cap: one long account name must not take the
            width the bills need, and a language with longer headings takes its
            room from here, not from the date and the amount. The cap loosens
            where the list has the room to spare. */}
        <div className="grid grid-cols-[minmax(6rem,11rem)] @min-[1680px]/bills:grid-cols-[minmax(6rem,15rem)]">
          <ScheduledAccountMarker
            account={transaction.account}
            accountIcon={accountIcon}
            className="text-sm text-gray-900 dark:text-gray-100"
          />
        </div>
      </td>

      {/* Category */}
      <td className={`${cellPadding} ${BILLS_COLUMN_CLASS.category}`}>
        {/* `justify-items-start`: the pill is as wide as its text, not the column.
            It caps itself (`max-w-full`); the account beside it cannot. */}
        <div className="grid grid-cols-[minmax(7rem,12rem)] justify-items-start @min-[1680px]/bills:grid-cols-[minmax(7rem,15rem)]">
          <ScheduledCategoryMarker
            transaction={transaction}
            badgePadding={badgePadding}
            categoryColor={categoryColor}
            categoryLabel={categoryLabel}
            categoryLabelMap={categoryLabelMap}
            accountNameMap={accountNameMap}
          />
        </div>
      </td>

      {/* Amount */}
      <td className={`${cellPadding} ui-sched-amount whitespace-nowrap text-sm font-medium text-right`}>
        <ScheduledAmountValue transaction={transaction} formatAmount={formatAmount} />
      </td>

      {/* Schedule (Frequency + Next Due + Remaining) */}
      <td className={`${cellPadding} ui-sched-when ${BILLS_COLUMN_CLASS.schedule}`}>
        <ScheduledScheduleDetails
          transaction={transaction}
          formatDate={formatDate}
          dueDateStatus={dueDateStatus}
          stackedLines={stackedLines}
        />
      </td>

      {/* Last paid: the day the schedule last posted, or a dash if never */}
      <td className={`${cellPadding} ui-sched-last-paid whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 ${BILLS_COLUMN_CLASS.lastPaid}`}>
        <ScheduledLastPaid transaction={transaction} formatDate={formatDate} />
      </td>

      {/* Auto-post */}
      <td className={`${cellPadding} ui-sched-auto text-center ${BILLS_COLUMN_CLASS.autoPost}`}>
        <ScheduledAutoMarker transaction={transaction} badgePadding={badgePadding} />
      </td>

      {/* Actions */}
      <td className={`${cellPadding} whitespace-nowrap text-right sticky right-0 ${rowBackground} group-hover:bg-gray-100 dark:group-hover:bg-gray-800 ${isHighlighted ? HIGHLIGHT_FLASH_CELL : ''}`} onClick={(e) => e.stopPropagation()}>
        {/* Icon-only from `compact` up: five verbs as text labels would widen
            the cell past the data it sits beside. Dense still tightens them.
            On a narrower list five would take the width of the date and the
            amount beside them, so one button opens the sheet that holds them. */}
        <div className={BILLS_ACTIONS_INLINE}>
          <RowActions actions={actions} density={density === 'dense' ? 'dense' : 'compact'} />
        </div>
        <div className={BILLS_ACTIONS_BUTTON}>
          <RowActionsButton transaction={transaction} onOpen={onOpenActions} />
        </div>
      </td>
    </tr>
  );
});

interface ScheduledTransactionListProps {
  transactions: ScheduledTransaction[];
  onEdit?: (transaction: ScheduledTransaction) => void;
  onEditOccurrence?: (transaction: ScheduledTransaction) => void;
  onPost?: (transaction: ScheduledTransaction) => void;
  onRefresh?: () => void;
  categoryColorMap?: Map<string, string | null>;
  /** "Parent: Child" per category id (`buildCategoryLabelMap`), the whole path the chip names. */
  categoryLabelMap?: Map<string, string>;
  /** Account name per id, for the split tooltip's override lines. */
  accountNameMap?: Map<string, string>;
  /** Scheduled-transaction id to flash/scroll to (deep-link target). */
  highlightId?: string | null;
  /** The order the rows arrive in (the page sorts them); the headers show it. */
  sort?: BillsSort;
  /** A header click; absent, the headers are plain labels. */
  onSortChange?: (field: BillsSortField) => void;
}

export function ScheduledTransactionList({
  transactions,
  onEdit,
  onEditOccurrence,
  onPost,
  onRefresh,
  categoryColorMap,
  categoryLabelMap,
  accountNameMap,
  highlightId,
  sort = DEFAULT_BILLS_SORT,
  onSortChange,
}: ScheduledTransactionListProps) {
  const t = useTranslations('scheduledTransactions');
  const frequencyLabel = useFrequencyLabel();
  const accountIcon = useAccountPickerIcon();
  const { formatDate } = useDateFormat();
  const formatAmount = useScheduledAmountFormatter();
  const getDueDateStatus = useDueDateStatus();
  const { density } = useDensityPreference('bills');
  const { cellPadding, headerPadding } = useTableDensity(density);
  // Model B: on a phone, density picks the LAYOUT rather than only the row
  // height. At Normal each schedule is a wrapped card carrying the columns this
  // table hides at that width; Compact and Dense keep the tier table, unchanged, as does every
  // non-phone width. Exactly one branch renders per row, chosen here. This list
  // has one mounting surface (`app/bills/page.tsx`), so there is no caller
  // whose columns the card cannot carry to exclude from wrapping.
  const isMobile = useIsMobile();
  const wrapped = isMobile && density === 'normal';
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>({
    isOpen: false,
    action: null,
    transaction: null,
  });

  // Long-press opens a per-row action sheet on mobile (and via right-click).
  const [contextTransaction, setContextTransaction] = useState<ScheduledTransaction | null>(null);

  const { getRowHandlers } = useLongPress<ScheduledTransaction>({
    onLongPress: setContextTransaction,
    onClick: (transaction) => onEdit?.(transaction),
  });

  const openConfirm = (action: ConfirmAction, transaction: ScheduledTransaction) => {
    setConfirmState({ isOpen: true, action, transaction });
  };

  const closeConfirm = () => {
    setConfirmState({ isOpen: false, action: null, transaction: null });
  };

  const handleConfirm = async () => {
    const { action, transaction } = confirmState;
    if (!action || !transaction) return;

    closeConfirm();
    setActionInProgress(transaction.id);

    try {
      // A failed action refreshes nothing: a refetch claims the ledger moved.
      // A 409 is the exception: the row was stale, so the list is refetched.
      if (await runScheduledAction(action, transaction, t)) {
        onRefresh?.();
      }
    } finally {
      setActionInProgress(null);
    }
  };

  if (transactions.length === 0) {
    return <ScheduledEmptyState />;
  }

  return (
    // `relative`, so what a cell hides by clipping (Folio's repeated day, a
    // header only read aloud) is held by this scroller, not by the page.
    <div className="@container/bills relative overflow-x-auto">
      <table className={TABLE_CLASS}>
        <ScheduledTransactionListHead
          wrapped={wrapped}
          headerPadding={headerPadding}
          sort={sort}
          onSortChange={onSortChange}
        />
        <tbody className={`bg-white dark:bg-gray-900 ${TABLE_BODY_CLASS}`}>
          {transactions.map((transaction, index) => (
            <ScheduledTransactionRow
              key={transaction.id}
              transaction={transaction}
              isProcessing={actionInProgress === transaction.id}
              density={density}
              cellPadding={cellPadding}
              index={index}
              sameDay={
                // Days group only while the rows run in date order.
                sort.field === 'schedule' &&
                index > 0 &&
                nextOccurrenceDueDate(transactions[index - 1]) === nextOccurrenceDueDate(transaction)
              }
              formatDate={formatDate}
              formatAmount={formatAmount}
              getDueDateStatus={getDueDateStatus}
              getRowHandlers={getRowHandlers}
              onPost={onPost}
              onOpenConfirm={openConfirm}
              onEdit={onEdit}
              onEditOccurrence={onEditOccurrence}
              categoryColorMap={categoryColorMap}
              categoryLabelMap={categoryLabelMap}
              accountNameMap={accountNameMap}
              accountIcon={accountIcon}
              isHighlighted={!!highlightId && transaction.id === highlightId}
              wrapped={wrapped}
              onOpenActions={setContextTransaction}
            />
          ))}
        </tbody>
      </table>

      {/* Long-press action sheet */}
      <RowActionSheet
        isOpen={!!contextTransaction}
        title={contextTransaction?.name ?? ''}
        subtitle={contextTransaction
          ? `${frequencyLabel(contextTransaction)}${!contextTransaction.isActive ? t('list.inactiveSuffix') : ''}`
          : undefined}
        actions={contextTransaction
          ? buildScheduledActions(
              contextTransaction,
              actionInProgress === contextTransaction.id,
              {
                post: t('list.contextMenu.postTransaction'),
                skip: t('list.contextMenu.skipOccurrence'),
                editOccurrence: t('list.contextMenu.editOccurrence'),
                editSchedule: t('list.contextMenu.editSchedule'),
                delete: t('list.contextMenu.delete'),
              },
              { onPost, onOpenConfirm: openConfirm, onEdit, onEditOccurrence },
            )
          : []}
        onClose={() => setContextTransaction(null)}
      />

      <ConfirmDialog
        isOpen={confirmState.isOpen}
        onConfirm={handleConfirm}
        onCancel={closeConfirm}
        {...scheduledConfirmConfig(confirmState.action, confirmState.transaction, t)}
      />
    </div>
  );
}
