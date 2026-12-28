'use client';

import { CARD_CLASS } from '@/components/ui/Card';
import { useState, useMemo, useCallback, memo, Fragment } from 'react';
import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { DateInput } from '@/components/ui/DateInput';
import { InvestmentTransaction, type InvestmentRegisterFilterSecurity } from '@/types/investment';
import { MultiSelect, type MultiSelectOption } from '@/components/ui/MultiSelect';
import { RegisterSearchField } from '@/components/investments/RegisterSearchField';
import type { SearchInterpretation } from '@/types/transaction';
import {
  buildInvestmentTxActions,
  InvestmentChargesValue,
  InvestmentPriceValue,
  InvestmentSharesValue,
  InvestmentTotalValue,
  InvestmentTransactionCardBody,
  useInvestmentActionInfo,
} from '@/components/investments/InvestmentTransactionListParts';
import { TransactionStatus } from '@/types/transaction';
import { investmentsApi } from '@/lib/investments';
import { getErrorMessage } from '@/lib/errors';
import { offerUnsplitForRefusal } from '@/store/unsplitCashLegStore';
import { nextCycleStatus } from '@/lib/transaction-status-cycle';
import { StatusCellButton } from '@/components/transactions/StatusCellButton';
import toast from 'react-hot-toast';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useExchangeRates } from '@/hooks/useExchangeRates';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DensityLevel, useTableDensity } from '@/hooks/useTableDensity';
import { useDensityPreference, type DensityView } from '@/store/densityStore';
import { Account } from '@/types/account';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useLongPress, type LongPressRowHandlers } from '@/hooks/useLongPress';
import { useIsLgUp, useIsMobile } from '@/hooks/useIsMobile';
import { useUiStyle } from '@/hooks/useUiStyle';
import { InvestmentDayHeading } from '@/components/investments/variants/InvestmentDayHeading';
import { InvestmentChargePills } from '@/components/investments/InvestmentChargePills';
import { LinkedInvestmentRowsProvider } from '@/components/investments/linked-investment-rows';
import { InvestmentChargeReviewNotice } from '@/components/investments/InvestmentChargeReviewNotice';
import { InvestmentPebbleRegister } from '@/components/investments/variants/InvestmentPebbleRegister';
import { RowActions } from '@/components/ui/row-actions/RowActions';
import { RowActionSheet } from '@/components/ui/row-actions/RowActionSheet';
import { DensityToggle } from '@/components/ui/DensityToggle';
import { ListTopToolbar } from '@/components/ui/ListTopToolbar';
import { ColumnChooserMenu, type ColumnChooserItem } from '@/components/ui/ColumnChooserMenu';
import { useHiddenColumns } from '@/hooks/useHiddenColumns';
import { useColumnHeaderActions } from '@/hooks/useColumnHeaderActions';
import type { HideableColumn } from '@/lib/hidden-columns';
import { Button } from '@/components/ui/Button';
import { InvestmentRegisterHead } from '@/components/investments/InvestmentRegisterHead';
import type {
  InvestmentTransactionSort,
  InvestmentTransactionSortField,
} from '@/lib/investment-transaction-sort';
import { FunnelIcon } from '@heroicons/react/24/outline';

type BrokerageColumn = HideableColumn<'investmentRegister'>;

export interface TransactionFilters {
  /** The rows of any of these securities, from the Symbol picker. */
  securityIds?: string[];
  action?: string;
  /**
   * The search box: the Transactions search grammar over a trade's own fields
   * (`docs/specs/advanced-search.md` section 15).
   */
  search?: string;
  startDate?: string;
  endDate?: string;
  /**
   * Only the rows whose fees and taxes the charge lines migration left for
   * review (`docs/specs/investment-charges.md` section 11.3), set from the
   * notice above the register.
   */
  needsChargeReview?: boolean;
}

/**
 * How many filters are narrowing a brokerage register: the number on the
 * Filter button's badge. A blank search narrows nothing.
 */
export function countActiveBrokerageFilters(filters: TransactionFilters | undefined): number {
  if (!filters) return 0;
  return (
    (filters.securityIds?.length ? 1 : 0) +
    (filters.action ? 1 : 0) +
    (filters.search?.trim() ? 1 : 0) +
    (filters.startDate ? 1 : 0) +
    (filters.endDate ? 1 : 0) +
    (filters.needsChargeReview ? 1 : 0)
  );
}

interface InvestmentTransactionListProps {
  transactions: InvestmentTransaction[];
  accounts?: Account[];
  isLoading: boolean;
  onDelete?: (id: string) => void;
  onEdit?: (transaction: InvestmentTransaction) => void;
  /** Opens a new entry pre-filled from the row (the row itself is untouched). */
  onDuplicate?: (transaction: InvestmentTransaction) => void;
  onNewTransaction?: () => void;
  /**
   * Called after a status change committed. A VOID crossing moves holdings
   * and the linked cash balance, so the parent refetches rather than patching
   * the row locally.
   */
  onStatusChanged?: () => void;
  filters?: TransactionFilters;
  onFiltersChange?: (filters: TransactionFilters) => void;
  /**
   * The accounts the register lists, for the notice that counts the rows left
   * for a charge review and narrows the list to them. Absent, no notice.
   */
  chargeReviewScope?: { accountIds?: string };
  /**
   * The securities the rows on this register trade, with their names, sorted
   * by symbol: what the Symbol picker offers.
   */
  availableSecurities?: InvestmentRegisterFilterSecurity[];
  /** How the server read the applied search, from the register's response. */
  searchInterpretation?: SearchInterpretation;
  /**
   * The actions the rows on this register actually use. The Action picker
   * offers these instead of the full vocabulary, which is twenty-odd wide while
   * a household brokerage uses four. Empty or absent -- still loading, or the
   * lookup failed -- means "no information", so the picker keeps offering
   * everything rather than emptying itself.
   */
  availableActions?: string[];
  /** Which surface's remembered row density this register reads. */
  densityView?: DensityView;
  /** The brokerage / cash switch, drawn beside this register's heading. */
  viewToggle?: React.ReactNode;
  /**
   * The Table / Calendar switch, drawn in the top toolbar between the density
   * button and the pager -- the same corner it occupies in calendar mode, and
   * beside the other control that changes what the whole list looks like.
   * Only reaches the strip when this list owns its paging; without the strip
   * there is nowhere for it to go and the page draws it itself.
   */
  viewModeToggle?: React.ReactNode;
  /**
   * Paging, when this list owns it. Supplied together, they put the pager in
   * the strip above the table -- the same strip, in the same place, as the cash
   * register beside it (`ListTopToolbar`), and the density toggle moves into it
   * so the two registers of one account read identically. Left out, the list
   * keeps the toggle in its heading and the surrounding page draws whatever
   * pager it draws; the Investments page pages both of its registers below the
   * table, and is consistent with itself that way.
   */
  currentPage?: number;
  totalPages?: number;
  totalItems?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  /**
   * The column the register is sorted by, where the surface sorts (the
   * Investments page). Absent draws plain headers in the server's own order,
   * the date, newest first.
   */
  sort?: InvestmentTransactionSort;
  /**
   * The order the rows on screen were fetched in, which the date grouping and
   * the today divider read: the headers show `sort` at once, the rows still
   * belong to the previous request until the reload lands.
   */
  rowsSort?: InvestmentTransactionSort;
  onSortChange?: (field: InvestmentTransactionSortField) => void;
}

interface InvestmentTransactionRowProps {
  tx: InvestmentTransaction;
  accountName?: string;
  index: number;
  density: DensityLevel;
  cellPadding: string;
  defaultCurrency: string;
  formatDate: (date: string) => string;
  formatCurrency: (amount: number, currencyCode?: string, fractionDigits?: number) => string;
  formatQuantity: (value: number) => string;
  getRowHandlers: (tx: InvestmentTransaction) => LongPressRowHandlers;
  onEdit?: (tx: InvestmentTransaction) => void;
  onDuplicate?: (tx: InvestmentTransaction) => void;
  onDeleteClick: (tx: InvestmentTransaction) => void;
  onCycleStatus: (tx: InvestmentTransaction) => void;
  hasActions: boolean;
  /**
   * The stored `investmentRegister` set, read once by the list. A hidden
   * column is absent from both layouts: its tier cell and its place on the
   * card.
   */
  hidden: ReadonlySet<BrokerageColumn>;
  /**
   * Render the row as a wrapped card instead of the tier table's cells. The
   * list sets it for phones at Normal density only (Model B: on a phone the
   * density toggle picks the layout); every other width and every other
   * density renders the tier row below, unchanged.
   *
   * The card carries EIGHT of this register's nine columns -- Date, Action,
   * Symbol (with the security name that hangs under it at Normal density),
   * Shares, Price, Total, Account and Status. FOUR of those are ones a
   * phone-width tier row does not show at all: Shares is `hidden
   * sm:table-cell`, Price `hidden md:table-cell`, Account and Status `hidden
   * lg:table-cell` -- so the card is how they get back on screen. Nothing is
   * omitted for width; the one column left out is **Actions**, because the
   * long-press (and right-click) sheet these same row handlers open already
   * carries Edit and Delete.
   *
   * The three lines are: Date, Action + Symbol (+ the security name), and the
   * Total; then Shares and Price; then the Account and the status button.
   *
   * Two of those are decisions worth stating rather than defects to fix here:
   *
   * - **Account is carried on both surfaces**, because it is a RESPONSIVE
   *   column on this register rather than a structural one -- unlike the cash
   *   register, which omits it from the DOM entirely on a single account's
   *   page. There is no `isSingleAccountView` here and neither mount site
   *   supplies one, so on the account detail page's panel the card repeats
   *   that page's own account on every row. Deriving "one account" from the
   *   rows instead would make the card and the tier table disagree about
   *   whether the column exists; making it structural is a change to both
   *   branches and to both callers, and is filed as a follow-up.
   * - **Price shows whatever the tier's Price cell shows**, which for the
   *   amount-only actions (DIVIDEND, INTEREST, CAPITAL_GAIN and their
   *   refinements) is the cash amount rather than a per-share price, and for
   *   the quantity-only ones (ADD_SHARES, REMOVE_SHARES) is an unrecorded
   *   price rendered as zero. The card calls the tier's own renderer, so the
   *   two cannot disagree; that the label overstates what the figure is, is a
   *   pre-existing property of the column and a separate follow-up. A layout
   *   mode does not re-decide what a value means.
   *
   * The two breakpoints are not the same one. The tier row's Actions cell is
   * `min-[480px]`, and `wrapped` covers everything below 640px, so between
   * 480px and 639px at Normal density the actions move from inline buttons to
   * that sheet -- which also means they stop being tab-reachable there. It is
   * the price of the card, paid for the four columns above, and the cash
   * register and the payees list make the same trade at the same two widths,
   * so they all behave alike. Compact density, one tap
   * away, is the way back to inline actions.
   *
   * Both surfaces that mount this list wrap: the Investments page and the
   * account detail page's register panel pass the same row-shaping props
   * (`accounts` differ in scope, nothing else), so neither has a column the
   * card cannot carry.
   */
  wrapped?: boolean;
  /**
   * The row sits under a date heading (`InvestmentDayHeading`, Folio at every
   * width), so it drops its own date: the card's, and the
   * tier row's Date cell (issues #2508, #2510).
   */
  groupedByDate?: boolean;
  /**
   * Folio's ledger: the status reads as its single-letter mark, which the
   * legend under the table explains, as in the cash register.
   */
  ledger?: boolean;
}

const InvestmentTransactionRow = memo(function InvestmentTransactionRow({
  tx,
  accountName,
  index,
  density,
  cellPadding,
  defaultCurrency,
  formatDate,
  formatCurrency,
  formatQuantity,
  getRowHandlers,
  onEdit,
  onDuplicate,
  onDeleteClick,
  onCycleStatus,
  hasActions,
  hidden,
  wrapped = false,
  groupedByDate = false,
  ledger = false,
}: InvestmentTransactionRowProps) {
  const tc = useTranslations('common');
  const actionInfoFor = useInvestmentActionInfo();
  const actionInfo = actionInfoFor(tx.action);

  const actions = buildInvestmentTxActions(
    tx,
    { edit: tc('actions.edit'), duplicate: tc('actions.duplicate'), delete: tc('actions.delete') },
    { onEdit, onDuplicate, onDeleteClick },
  );

  // Same treatment as the cash register: a VOID row is struck through and
  // dimmed, because it records something that did not happen.
  // True for every column not hidden, structural ones included.
  const isVisible = (id: string) => !(hidden as ReadonlySet<string>).has(id);

  const isVoid = tx.status === TransactionStatus.VOID;
  const voidText = isVoid ? 'line-through' : '';

  // Phone + Normal density: one wrapped card per row instead of the tier
  // table's cells (see the `wrapped` prop). It is a LAYOUT mode, not a
  // different set of facts -- the shares, the price and the total come from
  // the same three renderers the tier cells below call, so the two branches
  // cannot come to disagree about what a SPLIT's quantity means, when a price
  // is a dash, or what a redemption's total is. The row keeps its own
  // handlers, its VOID treatment and its hover, so the long-press sheet and
  // the row click work identically. Striping is not carried over: it only
  // exists at Compact and Dense, which never wrap.
  if (wrapped) {
    return (
      <tr
        {...getRowHandlers(tx)}
        data-band={index % 2}
        className={`ui-register-row group hover:bg-gray-100 dark:hover:bg-gray-800 select-none bg-white dark:bg-gray-900 ${onEdit ? 'cursor-pointer' : ''} ${isVoid ? 'opacity-50' : ''}`}
      >
        <td className="p-0">
          {/* The inset is this table's own `cellPadding` -- the `wide` scale
              it already reads -- never a hand-picked literal. That keeps the
              card and the tier rows above and below it inset identically at
              every density, and it keeps the value in one place: a change to
              the scale reaches both layouts rather than one. The `wide`
              scale's phone inset is narrower than every other table's, which
              is why this card can hold two figures on a line at 320px. (The
              "Today" divider between the rows spells its own padding and is
              a shade wider; it renders in both layouts, so it is left exactly
              as it was and noted as a follow-up.) */}
          <div className={cellPadding}>
            <InvestmentTransactionCardBody
              tx={tx}
              accountName={accountName}
              defaultCurrency={defaultCurrency}
              formatDate={formatDate}
              formatCurrency={formatCurrency}
              formatQuantity={formatQuantity}
              actionInfo={actionInfo}
              onCycleStatus={onCycleStatus}
              voidText={voidText}
              hidden={hidden}
              showDate={!groupedByDate}
            />
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr
      {...getRowHandlers(tx)}
      data-band={index % 2}
      className={`ui-register-row group hover:bg-gray-100 dark:hover:bg-gray-800 select-none ${density !== 'normal' && index % 2 === 1 ? 'bg-gray-50 dark:bg-table-stripe-dark' : 'bg-white dark:bg-gray-900'} ${onEdit ? 'cursor-pointer' : ''} ${isVoid ? 'opacity-50' : ''}`}
    >
      {!groupedByDate && (
        <td className={`${cellPadding} whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 ${voidText}`}>
          {formatDate(tx.transactionDate)}
        </td>
      )}
      <td className={`${cellPadding} whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 hidden lg:table-cell`}>
        <span title={accountName}>{accountName || '-'}</span>
      </td>
      <td className={`${cellPadding} whitespace-nowrap`}>
        <span className={`text-sm font-medium ${actionInfo.color}`}>
          {density === 'dense' ? actionInfo.shortLabel : actionInfo.label}
        </span>
      </td>
      <td className={`${cellPadding}`}>
        <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {tx.security?.symbol || '-'}
          {density !== 'normal' && (
            <InvestmentChargePills
              tx={tx}
              formatCurrency={formatCurrency}
              reviewOnly
              className="ml-2 align-middle"
            />
          )}
        </div>
        {density === 'normal' && (
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {tx.security?.name || ''}
          </div>
        )}
        {density === 'normal' && (
          <InvestmentChargePills tx={tx} formatCurrency={formatCurrency} className="mt-1" hideCharges />
        )}
      </td>
      {isVisible('shares') && (
        <td className={`${cellPadding} whitespace-nowrap text-right text-sm text-gray-900 dark:text-gray-100 hidden sm:table-cell ${voidText}`}>
          <InvestmentSharesValue tx={tx} formatQuantity={formatQuantity} />
        </td>
      )}
      {isVisible('price') && (
        <td className={`${cellPadding} whitespace-nowrap text-right text-sm text-gray-900 dark:text-gray-100 hidden md:table-cell ${voidText}`}>
          <InvestmentPriceValue
            tx={tx}
            formatCurrency={formatCurrency}
            defaultCurrency={defaultCurrency}
          />
        </td>
      )}
      {isVisible('charges') && (
        <td className={`${cellPadding} whitespace-nowrap text-right text-sm text-gray-900 dark:text-gray-100 hidden md:table-cell ${voidText}`}>
          <InvestmentChargesValue
            tx={tx}
            formatCurrency={formatCurrency}
            defaultCurrency={defaultCurrency}
          />
        </td>
      )}
      <td className={`${cellPadding} ui-register-money whitespace-nowrap text-right text-sm font-medium text-gray-900 dark:text-gray-100 ${voidText}`}>
        <InvestmentTotalValue
          tx={tx}
          formatCurrency={formatCurrency}
          defaultCurrency={defaultCurrency}
        />
      </td>
      {isVisible('status') && (
        <td className={`${cellPadding} whitespace-nowrap text-center hidden lg:table-cell`}>
          <StatusCellButton
            status={tx.status}
            dense={density === 'dense' || ledger}
            onCycle={() => onCycleStatus(tx)}
            disabled={tx.account?.isClosed === true}
          />
        </td>
      )}
      {hasActions && (
        <td className={`${cellPadding} whitespace-nowrap text-right text-sm hidden min-[480px]:table-cell sticky right-0 ${density !== 'normal' && index % 2 === 1 ? 'bg-gray-50 dark:bg-table-stripe-dark' : 'bg-white dark:bg-gray-900'} group-hover:bg-gray-100 dark:group-hover:bg-gray-800`} onClick={(e) => e.stopPropagation()}>
          <RowActions actions={actions} density={density} />
        </td>
      )}
    </tr>
  );
});

export function InvestmentTransactionList({
  transactions,
  accounts = [],
  isLoading,
  onDelete,
  onEdit,
  onDuplicate,
  onNewTransaction,
  onStatusChanged,
  filters,
  onFiltersChange,
  chargeReviewScope,
  availableSecurities,
  searchInterpretation,
  availableActions,
  densityView = 'investments',
  viewToggle,
  viewModeToggle,
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  sort,
  rowsSort,
  onSortChange,
}: InvestmentTransactionListProps) {
  const t = useTranslations('investments');
  // Whether paging is this list's to draw. All five props travel together, so
  // one of them is the question -- and the answer also decides where the
  // density toggle lives, because the strip is where it belongs once there is
  // a strip.
  const ownsPaging = onPageChange !== undefined;
  const ACTION_OPTIONS = [
    { value: '', label: t('transactionList.allActions') },
    { value: 'BUY', label: t('transactionList.actionBuy') },
    { value: 'SELL', label: t('transactionList.actionSell') },
    { value: 'DIVIDEND', label: t('transactionList.actionDividend') },
    { value: 'INTEREST', label: t('transactionList.actionInterest') },
    { value: 'CAPITAL_GAIN', label: t('transactionList.actionCapitalGain') },
    { value: 'REINVEST', label: t('transactionList.actionReinvest') },
    { value: 'SPLIT', label: t('transactionList.actionSplit') },
    { value: 'TRANSFER_IN', label: t('transactionList.actionTransferIn') },
    { value: 'TRANSFER_OUT', label: t('transactionList.actionTransferOut') },
    { value: 'ADD_SHARES', label: t('transactionList.actionAddShares') },
    { value: 'REMOVE_SHARES', label: t('transactionList.actionRemoveShares') },
    { value: 'REINVEST_INTEREST', label: t('transactionList.actionReinvestInterest') },
    { value: 'REINVEST_CAPITAL_GAIN_SHORT', label: t('transactionList.actionReinvestCapitalGainShort') },
    { value: 'REINVEST_CAPITAL_GAIN_LONG', label: t('transactionList.actionReinvestCapitalGainLong') },
    { value: 'CAPITAL_GAIN_SHORT', label: t('transactionList.actionCapitalGainShort') },
    { value: 'CAPITAL_GAIN_LONG', label: t('transactionList.actionCapitalGainLong') },
    { value: 'REDEEM', label: t('transactionList.actionRedeem') },
    { value: 'RETURN_OF_CAPITAL', label: t('transactionList.actionReturnOfCapital') },
    { value: 'SHORT_SELL', label: t('transactionList.actionShortSell') },
    { value: 'BUY_TO_COVER', label: t('transactionList.actionBuyToCover') },
    { value: 'CAPITAL_GAIN_MEDIUM', label: t('transactionList.actionCapitalGainMedium') },
    { value: 'REINVEST_CAPITAL_GAIN_MEDIUM', label: t('transactionList.actionReinvestCapitalGainMedium') },
    { value: 'MISC_INCOME', label: t('transactionList.actionMiscIncome') },
    { value: 'MISC_EXPENSE', label: t('transactionList.actionMiscExpense') },
    { value: 'OPTION_GRANT', label: t('transactionList.actionOptionGrant') },
    { value: 'OPTION_VEST', label: t('transactionList.actionOptionVest') },
    { value: 'OPTION_EXERCISE', label: t('transactionList.actionOptionExercise') },
    { value: 'OPTION_EXPIRE', label: t('transactionList.actionOptionExpire') },
    { value: 'BUY_TO_OPEN', label: t('transactionList.actionBuyToOpen') },
    { value: 'SELL_TO_CLOSE', label: t('transactionList.actionSellToClose') },
    { value: 'SELL_TO_OPEN', label: t('transactionList.actionSellToOpen') },
    { value: 'BUY_TO_CLOSE', label: t('transactionList.actionBuyToClose') },
    { value: 'EXPIRATION', label: t('transactionList.actionExpiration') },
    { value: 'EXERCISE', label: t('transactionList.actionExercise') },
    { value: 'ASSIGNMENT', label: t('transactionList.actionAssignment') },
    { value: 'ADJUST_COST_BASIS', label: t('transactionList.actionAdjustCostBasis') },
  ];
  // "All actions" always stands, and so does whatever is currently selected --
  // a filter set before the rows changed must stay visible in the control that
  // set it, or the user cannot see what is narrowing the list, let alone undo
  // it.
  const actionOptions = useMemo(() => {
    if (!availableActions || availableActions.length === 0) return ACTION_OPTIONS;
    const offered = new Set(availableActions);
    return ACTION_OPTIONS.filter(
      (opt) => opt.value === '' || offered.has(opt.value) || opt.value === filters?.action,
    );
    // ACTION_OPTIONS is rebuilt each render from the translator; the values are
    // what this depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableActions, filters?.action, t]);
  // The same action vocabulary the rows read, so the delete confirmation and
  // the action sheet's title cannot name an action differently from the row
  // they were opened on.
  const actionInfoFor = useInvestmentActionInfo();
  const { formatCurrency, formatQuantity } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const { defaultCurrency } = useExchangeRates();
  // The tab already says which ledger this is, so a brokerage reads as the
  // account the user knows rather than "TFSA - Brokerage".
  const mainAccountName = useMainAccountName();
  const accountMap = useMemo(
    () => new Map(accounts.map(a => [a.id, mainAccountName(a.name)])),
    [accounts, mainAccountName],
  );

  // The loaded rows by id, for the marker on the stock row of an exercise.
  const linkedRows = useMemo(
    () => new Map(transactions.map((row) => [row.id, row])),
    [transactions],
  );

  // Find the index where future investments end and today/past begin.
  // Mirrors TransactionList: rows are sorted DESC by transactionDate so the
  // future block leads. "Today" is the user's own calendar, not the browser's
  // -- this list and the cash register are drawn on one screen, so a
  // traveller whose laptop is a day ahead of their configured timezone would
  // otherwise read two TODAY dividers falling on different rows.
  const today = useFinancialToday();
  // A row is future by its own date, never its position: running oldest-first
  // the future rows are at the bottom, and under any order but the date
  // "future" is not a place on the page, so no divider is drawn (-1).
  const dataSort = rowsSort ?? sort;
  const sortedByDate = !dataSort || dataSort.field === 'date';
  const futureBoundaryIndex = useMemo(() => {
    if (!sortedByDate) return -1;
    const ascending = dataSort?.direction === 'asc';
    return transactions.findIndex((tx) =>
      ascending ? tx.transactionDate > today : tx.transactionDate <= today,
    );
  }, [transactions, today, sortedByDate, dataSort?.direction]);
  const { density } = useDensityPreference(densityView);
  const [showFilters, setShowFilters] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; transaction: InvestmentTransaction | null }>({ isOpen: false, transaction: null });

  // Long-press opens a per-row action sheet on mobile (and via right-click).
  const tc = useTranslations('common');
  const [contextTx, setContextTx] = useState<InvestmentTransaction | null>(null);

  const handleDeleteClick = useCallback((tx: InvestmentTransaction) => {
    setDeleteConfirm({ isOpen: true, transaction: tx });
  }, []);

  // Pebble shows the selected trade beside the list from `lg` (issue #2903),
  // as it does the cash register's: there a click selects the trade for the
  // sidebar, which carries Edit. Below `lg`, and in the other styles, a click
  // edits it.
  const uiStyle = useUiStyle();
  const pebbleList = uiStyle === 'pebble';
  const isLgUp = useIsLgUp();
  const inspectorVisible = pebbleList && isLgUp;
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const handleInspect = useCallback((tx: InvestmentTransaction) => setInspectedId(tx.id), []);

  const { getRowHandlers } = useLongPress<InvestmentTransaction>({
    onLongPress: setContextTx,
    onClick: (transaction) => {
      if (inspectorVisible) setInspectedId(transaction.id);
      else onEdit?.(transaction);
    },
    enabled: !!(onDelete || onEdit || onDuplicate),
  });

  const handleDeleteConfirm = useCallback(() => {
    if (deleteConfirm.transaction && onDelete) {
      onDelete(deleteConfirm.transaction.id);
    }
    setDeleteConfirm({ isOpen: false, transaction: null });
  }, [deleteConfirm.transaction, onDelete]);

  const handleDeleteCancel = useCallback(() => {
    setDeleteConfirm({ isOpen: false, transaction: null });
  }, []);

  // Same cycle as the cash register: UNRECONCILED -> CLEARED -> RECONCILED on
  // click; VOID is set or cleared only through the form, so a click on a VOID
  // row explains that instead. Status strings live in the transactions catalog
  // (shared with the cash register's status cell).
  const tStatus = useTranslations('transactions');
  const handleCycleStatus = useCallback(async (tx: InvestmentTransaction) => {
    const nextStatus = nextCycleStatus(tx.status);
    if (nextStatus === null) {
      toast.error(tStatus('list.status.voidError'));
      return;
    }
    try {
      await investmentsApi.updateStatus(tx.id, nextStatus);
      const statusLabels: Record<TransactionStatus, string> = {
        [TransactionStatus.UNRECONCILED]: tStatus('list.status.unreconciled'),
        [TransactionStatus.CLEARED]: tStatus('list.status.cleared'),
        [TransactionStatus.RECONCILED]: tStatus('list.status.reconciled'),
        [TransactionStatus.VOID]: tStatus('list.status.void'),
      };
      toast.success(tStatus('list.status.changed', { status: statusLabels[nextStatus] }));
      onStatusChanged?.();
    } catch (error) {
      if (!offerUnsplitForRefusal(error, onStatusChanged)) {
        toast.error(getErrorMessage(error, tStatus('list.status.updateError')));
      }
    }
  }, [onStatusChanged, tStatus]);

  // How many filters are narrowing the list -- the number on the badge.
  const activeFilterCount = countActiveBrokerageFilters(filters);
  const hasActiveFilters = activeFilterCount > 0;

  const securityOptions = useMemo(
    (): MultiSelectOption[] =>
      (availableSecurities ?? []).map((security) => ({
        value: security.id,
        label: security.name
          ? t('transactionList.securityOption', {
              symbol: security.symbol,
              name: security.name,
            })
          : security.symbol,
      })),
    [availableSecurities, t],
  );

  // Wide scale: this register carries more columns than any other table.
  const { cellPadding, headerPadding } = useTableDensity(density, 'wide');

  // Model B: on a phone, density picks the LAYOUT rather than only the row
  // height. At Normal each trade is a wrapped card carrying the Shares this
  // table hides below `sm`, the Price it hides below `md` and the Account and
  // Status it hides below `lg`; Compact and Dense keep the tier table,
  // unchanged, and so does every non-phone width. Exactly one branch renders
  // per row, chosen here. Both mounting surfaces wrap: the Investments page
  // and the account detail page's register panel differ only in the scope of
  // the `accounts` they pass, so neither has a column the card cannot carry.
  const isMobile = useIsMobile();
  const wrapped = isMobile && density === 'normal';
  // Folio and Pebble draw this register the way they draw the cash register
  // beside it (issues #2508, #2510). Folio is a ledger at every width: rules,
  // green bars and the date as a group row over each day's trades, with no
  // Date column. Pebble groups the day's trades into white blocks
  // (`InvestmentPebbleRegister`) at every width and density, phones included,
  // as the cash register's `PebbleRegister` does. Folio's group rows only mean
  // something while the rows run in date order; sorted by anything else the
  // Date column comes back. Standard is unchanged.
  const ledger = uiStyle === 'folio';
  const groupedByDate = ledger && sortedByDate;

  // The stored `investmentRegister` set (one per table kind), so the
  // Investments page and the account detail page's register panel follow the
  // same choice. A hidden column is absent from the DOM at every width, the
  // phone card included; the viewport classes on the cells that remain still
  // decide whether they fit.
  const {
    hidden: hiddenColumns,
    isVisible,
    hide: hideColumn,
    show: showColumn,
    showAll: showAllColumns,
    hideable,
  } = useHiddenColumns('investmentRegister');
  const hideableColumns = useMemo<ColumnChooserItem<BrokerageColumn>[]>(() => {
    const labels: Record<BrokerageColumn, string> = {
      shares: t('transactionList.sharesColumn'),
      price: t('transactionList.priceColumn'),
      charges: t('transactionList.chargesColumn'),
      status: tStatus('list.header.status'),
    };
    return hideable.map((id) => ({ id, label: labels[id] }));
  }, [hideable, t, tStatus]);
  // A plain click on a hideable header sorts by it where the surface sorts
  // (and does nothing where it does not); a long-press or right-click opens
  // the "Hide column" sheet.
  const { headerHandlers, sheet: columnHeaderSheet } = useColumnHeaderActions({
    columns: hideableColumns,
    onHide: hideColumn,
    onHeaderClick: onSortChange,
  });
  const columnChooser = (
    <ColumnChooserMenu
      columns={hideableColumns}
      hidden={hiddenColumns}
      onHide={hideColumn}
      onShow={showColumn}
      onShowAll={showAllColumns}
    />
  );

  // Nine data columns less the hidden ones (and the Date column a group row
  // replaces), plus Actions when this surface offers any. Loop invariant, so
  // it is resolved once rather than per row.
  const colCount =
    9 - hiddenColumns.size - (groupedByDate ? 1 : 0) + (onDelete || onEdit || onDuplicate ? 1 : 0);

  if (isLoading) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-4`}>
        <div className="flex items-center gap-3 mb-3">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('transactionList.title')}
          </h3>
          {viewToggle}
          {/* The Table / Calendar switch lives in the strip above the table,
              which this branch does not draw. It rides the heading here rather
              than disappearing: a register that is still loading, or holds
              nothing, is exactly when a reader reaches for another view of it. */}
          <span className="ml-auto">{viewModeToggle}</span>
        </div>
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="animate-pulse skeleton-shimmer flex justify-between">
              <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-1/3" />
              <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-1/4" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (transactions.length === 0 && !hasActiveFilters) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-4`}>
        <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
          <div className="flex items-center gap-3">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {t('transactionList.title')}
            </h3>
            {viewToggle}
            {viewModeToggle}
          </div>
          {onNewTransaction && (
            <Button size="sm" onClick={onNewTransaction} className="sm:min-w-[14rem]">
              {t('transactionList.newBrokerageTransaction')}
            </Button>
          )}
        </div>
        <p className="text-gray-500 dark:text-gray-400">
          {t('transactionList.noTransactions')}
        </p>
      </div>
    );
  }

  const handleFilterChange = (
    key: 'action' | 'startDate' | 'endDate' | 'search',
    value: string,
  ) => {
    if (onFiltersChange) {
      onFiltersChange({
        ...filters,
        [key]: value || undefined,
      });
    }
  };

  const clearFilters = () => {
    if (onFiltersChange) {
      onFiltersChange({});
    }
  };

  return (
    // `ui-register-card`: Pebble clips this card rather than hiding its
    // overflow (ui-styles-register.css), because `hidden` makes it a scroll
    // container and the Pebble sidebar is `sticky` against the window.
    <LinkedInvestmentRowsProvider value={linkedRows}>
    <div className={`${CARD_CLASS} overflow-hidden ui-register-card`}>
      <div className="px-3 pt-3 sm:px-4 sm:pt-4 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-3">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('transactionList.title')}
            {hasActiveFilters && (
              <span className="ml-2 text-sm font-normal text-gray-500 dark:text-gray-400">
                {t('transactionList.filtered')}
              </span>
            )}
          </h3>
          {viewToggle}
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
        {onNewTransaction && (
          <Button size="sm" onClick={onNewTransaction} className="sm:min-w-[14rem]">
            <span className="sm:hidden">{t('transactionList.newBrokerageTransactionShort')}</span>
            <span className="hidden sm:inline">{t('transactionList.newBrokerageTransaction')}</span>
          </Button>
        )}
        {onFiltersChange && (
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md ${
              hasActiveFilters
                ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            <FunnelIcon className="w-4 h-4" aria-hidden="true" />
            {t('transactionList.filter')}
            {hasActiveFilters && (
              <span className="inline-flex items-center justify-center w-5 h-5 text-xs font-bold text-white bg-blue-600 rounded-full">
                {activeFilterCount}
              </span>
            )}
          </button>
        )}
        {/* A folded filter bar still offers Clear beside its count. */}
        {onFiltersChange && hasActiveFilters && !showFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
          >
            {t('transactionList.clearFilters')}
          </button>
        )}
        {!ownsPaging && (
          <div className="ml-auto flex items-center gap-2">
            {columnChooser}
            {/* Pebble's block list has no row density to set. */}
            {!pebbleList && <DensityToggle view={densityView} size="md" />}
          </div>
        )}
        </div>
      </div>

      {/* The rows the charge lines migration left for review */}
      {chargeReviewScope && onFiltersChange && (
        <InvestmentChargeReviewNotice
          accountIds={chargeReviewScope.accountIds}
          refreshKey={transactions}
          active={!!filters?.needsChargeReview}
          onShow={() => onFiltersChange({ ...filters, needsChargeReview: true })}
          onShowAll={() => onFiltersChange({ ...filters, needsChargeReview: undefined })}
        />
      )}

      {/* Filter Bar */}
      {showFilters && onFiltersChange && (
        <div className="px-3 sm:px-4 py-3 bg-gray-50 dark:bg-gray-700/30 border-b border-gray-200 dark:border-gray-700">
          {/* One line at lg: Symbol, Action and Search two columns each, the
              two dates one each, since a date needs half the room. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-4">
            {/* Symbol Filter: several at once, each with its name */}
            <div className="lg:col-span-2">
              <MultiSelect
                label={t('transactionList.symbolFilterLabel')}
                options={securityOptions}
                value={filters?.securityIds ?? []}
                onChange={(securityIds) =>
                  onFiltersChange({
                    ...filters,
                    securityIds: securityIds.length > 0 ? securityIds : undefined,
                  })
                }
                placeholder={t('transactionList.allSymbols')}
              />
            </div>

            {/* Action Filter */}
            <div className="lg:col-span-2">
              <label
                htmlFor="investment-tx-filter-action"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                {t('transactionList.actionFilterLabel')}
              </label>
              <select
                id="investment-tx-filter-action"
                name="investment-tx-filter-action"
                value={filters?.action || ''}
                onChange={(e) => handleFilterChange('action', e.target.value)}
                className="w-full text-sm font-sans border border-gray-300 dark:border-gray-600 rounded-md px-3 py-2 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-blue-500 focus:border-blue-500"
              >
                {actionOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            {/* Search: the Transactions syntax over a trade's own fields */}
            <div className="sm:col-span-2">
              <RegisterSearchField
                id="investment-tx-filter-search"
                label={t('transactionList.searchFilterLabel')}
                placeholder={t('transactionList.searchPlaceholder')}
                value={filters?.search ?? ''}
                onChange={(search) => handleFilterChange('search', search)}
                interpretation={searchInterpretation}
                variant="investments"
              />
            </div>

            {/* Date Range — onDateChange always emits an ISO date string;
                pairing it with a manual onChange caused the user's date
                format preference to be ignored on these two inputs. */}
            <DateInput
              label={t('transactionList.fromDateLabel')}
              value={filters?.startDate || ''}
              onDateChange={(date) => handleFilterChange('startDate', date)}
            />
            <DateInput
              label={t('transactionList.toDateLabel')}
              value={filters?.endDate || ''}
              onDateChange={(date) => handleFilterChange('endDate', date)}
            />
          </div>

          {/* Clear Filters */}
          {hasActiveFilters && (
            <div className="mt-3 flex justify-end">
              <button
                onClick={clearFilters}
                className="text-sm text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 font-medium"
              >
                {t('transactionList.clearFilters')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Spacer between controls and table */}
      <div className="mt-3 sm:mt-4" />

      {ownsPaging && (
        <ListTopToolbar
          densityView={pebbleList ? undefined : densityView}
          viewToggle={viewModeToggle}
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={onPageChange}
          itemName={t('transactionList.itemNamePlural')}
          actions={columnChooser}
        />
      )}

      {/* Brokerage Transactions Table */}
      {pebbleList ? (
        <InvestmentPebbleRegister
          transactions={transactions}
          today={today}
          futureBoundaryIndex={futureBoundaryIndex}
          accountMap={accountMap}
          defaultCurrency={defaultCurrency}
          formatCurrency={formatCurrency}
          formatQuantity={formatQuantity}
          getRowHandlers={getRowHandlers}
          onEdit={onEdit}
          onDuplicate={onDuplicate}
          onDeleteClick={handleDeleteClick}
          hasActions={!!(onDelete || onEdit || onDuplicate)}
          canDelete={!!onDelete}
          inspectorVisible={inspectorVisible}
          inspectedId={inspectedId}
          onInspect={handleInspect}
          onCycleStatus={handleCycleStatus}
          hidden={hiddenColumns}
          emptyText={t('transactionList.noTransactionsFiltered')}
          sortStrip={
            sort && onSortChange ? (
              <table className="ui-pebble-sortstrip">
                <InvestmentRegisterHead
                  wrapped
                  bare
                  groupedByDate={false}
                  headerPadding={headerPadding}
                  isVisible={isVisible}
                  headerHandlers={headerHandlers}
                  hasActions={false}
                  sort={sort}
                  onSortChange={onSortChange}
                />
              </table>
            ) : undefined
          }
        />
      ) : (
      <div className="overflow-x-auto">
        <table className={`min-w-full divide-y divide-gray-200 dark:divide-gray-700 ${ledger ? 'ui-register' : ''}`}>
          {/* On a phone the wrapped card labels its own values, so the column
              header goes with the columns; where the register sorts, its
              controls come back as a strip of chips. */}
          <InvestmentRegisterHead
            wrapped={wrapped}
            groupedByDate={groupedByDate}
            headerPadding={headerPadding}
            isVisible={isVisible}
            headerHandlers={headerHandlers}
            hasActions={!!(onDelete || onEdit || onDuplicate)}
            sort={sort}
            onSortChange={onSortChange}
          />
          <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
            {transactions.length === 0 ? (
              <tr>
                {/* Both of this table's spanning rows span ONE column in the
                    wrapped layout, because every body row there is a single
                    card cell. The tier count is `colCount`, so it follows the
                    hidden columns; both mounting surfaces pass `onEdit` and
                    `onDelete`, so with nothing hidden it is the nine it has
                    always been. */}
                <td colSpan={wrapped ? 1 : colCount} className="px-6 py-8 text-center text-gray-500 dark:text-gray-400">
                  {t('transactionList.noTransactionsFiltered')}
                </td>
              </tr>
            ) : transactions.map((tx, index) => {
              return (
                <Fragment key={tx.id}>
                  {index === futureBoundaryIndex && futureBoundaryIndex > 0 && (
                    <tr>
                      <td colSpan={wrapped ? 1 : colCount} className="px-0 py-0">
                        <div className="flex items-center gap-3 px-4 py-1.5">
                          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
                          <span className="text-xs font-medium text-blue-500 dark:text-blue-400 uppercase tracking-wider whitespace-nowrap">{t('transactionList.today')}</span>
                          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
                        </div>
                      </td>
                    </tr>
                  )}
                  {groupedByDate &&
                    (index === 0 || transactions[index - 1].transactionDate !== tx.transactionDate) && (
                      <InvestmentDayHeading
                        date={tx.transactionDate}
                        today={today}
                        colSpan={wrapped ? 1 : colCount}
                      />
                    )}
                  <InvestmentTransactionRow
                    tx={tx}
                    accountName={accountMap.get(tx.accountId)}
                    index={index}
                    density={density}
                    cellPadding={cellPadding}
                    defaultCurrency={defaultCurrency}
                    formatDate={formatDate}
                    formatCurrency={formatCurrency}
                    formatQuantity={formatQuantity}
                    getRowHandlers={getRowHandlers}
                    onEdit={onEdit}
                    onDuplicate={onDuplicate}
                    onDeleteClick={handleDeleteClick}
                    onCycleStatus={handleCycleStatus}
                    hasActions={!!(onDelete || onEdit || onDuplicate)}
                    hidden={hiddenColumns}
                    wrapped={wrapped}
                    groupedByDate={groupedByDate}
                    ledger={ledger}
                  />
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      {/* Folio's ledger prints each status as its mark; the legend reads them,
          as under the cash register. Absent with the Status column, and below
          `lg`, where that column's cells are not drawn. The wrapper carries
          the breakpoint because the legend's own `display` rule is unlayered
          and would override a utility on it. */}
      {ledger && !wrapped && isVisible('status') && (
        <div className="hidden lg:block">
          <p className="ui-register-legend">
            <span><span className="ui-register-mark">{tStatus('list.folio.markCleared')}</span> {tStatus('list.folio.legendCleared')}</span>
            <span><span className="ui-register-mark">{tStatus('list.folio.markReconciled')}</span> {tStatus('list.folio.legendReconciled')}</span>
          </p>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={deleteConfirm.isOpen}
        title={t('transactionList.deleteTitle')}
        message={deleteConfirm.transaction
          ? t('transactionList.deleteConfirmMessage', {
              action: actionInfoFor(deleteConfirm.transaction.action).label,
              security: deleteConfirm.transaction.security ? ` for ${deleteConfirm.transaction.security.symbol}` : '',
            })
          : t('transactionList.deleteConfirmGeneric')}
        confirmLabel={t('transactionList.deleteConfirmLabel')}
        cancelLabel={t('transactionList.cancelLabel')}
        variant="danger"
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
      />

      <RowActionSheet
        isOpen={!!contextTx}
        title={contextTx?.security?.symbol ?? (contextTx ? actionInfoFor(contextTx.action).label : '')}
        subtitle={contextTx ? formatDate(contextTx.transactionDate) : undefined}
        actions={contextTx
          ? buildInvestmentTxActions(
              contextTx,
              { edit: tc('actions.edit'), duplicate: tc('actions.duplicate'), delete: tc('actions.delete') },
              { onEdit, onDuplicate, onDeleteClick: handleDeleteClick },
            )
          : []}
        onClose={() => setContextTx(null)}
      />

      {columnHeaderSheet}
    </div>
    </LinkedInvestmentRowsProvider>
  );
}
