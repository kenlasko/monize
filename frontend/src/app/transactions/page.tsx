'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { BackToReportButton } from '@/components/transactions/BackToReportButton';
import { useReportReturnStore } from '@/store/reportReturnStore';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { buildCategoryLabelMap, isSpecialCategoryFilterId } from '@/lib/categoryUtils';
import { budgetFloatParams } from '@/lib/budget-float-filter';
import { SANKEY_NODE_LABEL_KEYS, sankeyFlowAccountId, sankeyFlowFields } from '@/lib/sankey-flow-filter';
import { TransactionFilterPanel } from '@/components/transactions/TransactionFilterPanel';
import { TagKeyBreakdownChart } from '@/components/transactions/TagKeyBreakdownChart';
import { ListBottomPager } from '@/components/ui/ListBottomPager';
import { TransactionList } from '@/components/transactions/TransactionList';
import dynamic from 'next/dynamic';
import { TransactionFormPlaceholder } from '@/components/transactions/TransactionFormPlaceholder';
import { QuickAddDialogPlaceholder } from '@/components/transactions/quick-add/QuickAddDialogPlaceholder';

const TransactionForm = dynamic(() => import('@/components/transactions/TransactionForm').then(m => m.TransactionForm), { ssr: false, loading: TransactionFormPlaceholder });
const ScheduledTransactionForm = dynamic(() => import('@/components/scheduled-transactions/ScheduledTransactionForm').then(m => m.ScheduledTransactionForm), { ssr: false });
const PayeeForm = dynamic(() => import('@/components/payees/PayeeForm').then(m => m.PayeeForm), { ssr: false });
const CategoryForm = dynamic(() => import('@/components/categories/CategoryForm').then(m => m.CategoryForm), { ssr: false });
const ReportBulkReview = dynamic(() => import('@/components/transactions/ReportBulkReview').then(m => m.ReportBulkReview), { ssr: false });
const BulkUpdateModal = dynamic(() => import('@/components/transactions/BulkUpdateModal').then(m => m.BulkUpdateModal), { ssr: false });
// Loaded the first time Quick Add opens, so the register keeps the bundle it had.
const QuickAddDialog = dynamic(() => import('@/components/transactions/quick-add/QuickAddDialog').then(m => m.QuickAddDialog), { ssr: false, loading: QuickAddDialogPlaceholder });
// Reserve the chart card's height while the chunk loads so the rest of the
// page (filter row, table) doesn't jump down when the chart hydrates.
const ChartLoadingPlaceholder = () => (
  <div className={`${CARD_CLASS} p-3 sm:p-6 mb-6 min-h-[420px]`} />
);
const BalanceHistoryChart = dynamic(() => import('@/components/transactions/BalanceHistoryChart').then(m => m.BalanceHistoryChart), { ssr: false, loading: ChartLoadingPlaceholder });
// Calendar mode's whole tree, loaded only once a reader switches to it, so the
// register keeps the bundle it had.
const TransactionsCalendarView = dynamic(() => import('@/components/calendar/TransactionsCalendarView').then(m => m.TransactionsCalendarView), { ssr: false });
const CategoryPayeeBarChart = dynamic(() => import('@/components/transactions/CategoryPayeeBarChart').then(m => m.CategoryPayeeBarChart), { ssr: false, loading: ChartLoadingPlaceholder });
const AccountBalancesBarChart = dynamic(() => import('@/components/transactions/AccountBalancesBarChart').then(m => m.AccountBalancesBarChart), { ssr: false, loading: ChartLoadingPlaceholder });
import { transferCsvLabel, transferPayeeCsvLabel } from '@/lib/transfer-label';
import { transactionsApi } from '@/lib/transactions';
import { accountsApi } from '@/lib/accounts';
import { institutionsApi } from '@/lib/institutions';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { categoriesApi } from '@/lib/categories';
import { payeesApi } from '@/lib/payees';
import { tagsApi } from '@/lib/tags';
import { Transaction, PaginationInfo, BulkUpdateData, BulkUpdateFilters, MonthlyTotal, BulkDeleteData, SearchInterpretation } from '@/types/transaction';
import { shareTransactionHref } from '@/lib/shared-link';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useTransactionSelection } from '@/hooks/useTransactionSelection';
import { bulkSelectionFilters } from '@/lib/bulk-selection-filters';
import { payeeSelectionParams } from '@/lib/payee-selection';
import { useTransactionFilters } from '@/hooks/useTransactionFilters';
import { useSortableTable } from '@/hooks/useSortableTable';
import {
  DEFAULT_TRANSACTION_SORT,
  PHONE_CARD_OMITTED_SORT_FIELDS,
  TRANSACTION_SORT_STORAGE_KEY,
  nextTransactionSort,
  resolveRegisterSort,
  type TransactionSort,
  type TransactionSortField,
} from '@/lib/transaction-sort';
import { useHiddenColumns } from '@/hooks/useHiddenColumns';
import { useTransactionsRegisterSnapshot } from '@/hooks/useTransactionsRegisterSnapshot';
import {
  forgetTransactionsRegisterSnapshot,
  forgetTransactionsStaticSnapshot,
  readTransactionsStaticSnapshot,
  registerRequestKey,
  writeTransactionsRegisterSnapshot,
  writeTransactionsStaticSnapshot,
} from '@/lib/transactions-page-snapshot';
import { useRegisterPhoneCard } from '@/hooks/useRegisterPhoneCard';
import { BulkSelectionBanner } from '@/components/transactions/BulkSelectionBanner';
import { Account, DailyAccountBalance, isLiabilityAccountType } from '@/types/account';
import { Institution } from '@/types/institution';
import { Category } from '@/types/category';
import { Payee } from '@/types/payee';
import { Tag } from '@/types/tag';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { useTransactionsPanelCollapsed } from '@/hooks/useTransactionsPanelCollapsed';
import { ChartCollapseButton, CollapsedChartStrip } from '@/components/transactions/ChartCollapseControls';
import { useDateFormat } from '@/hooks/useDateFormat';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useAuthStore } from '@/store/authStore';
import { useFormModal } from '@/hooks/useFormModal';
import { useCommandPaletteStore, type NewTransactionPayee } from '@/store/commandPaletteStore';
import { useMobileAddAction } from '@/store/mobileAddActionStore';
import { useTourPlusOpensQuickAdd, useTourStore } from '@/store/tourStore';
import { useViewDefault } from '@/hooks/useViewDefault';
import { BUILT_IN_VIEW_DEFAULTS } from '@/lib/view-defaults';
import type { TransactionFormDraft } from '@/components/transactions/transaction-form-draft';
import { useRetainScrollPosition } from '@/hooks/useRetainScrollPosition';
import { useSwipeToPaginate } from '@/hooks/useSwipeToPaginate';
import { SWIPE_PAGINATE_ATTR } from '@/hooks/swipe-gesture';
import { AccountFormModal } from '@/components/accounts/AccountFormModal';
import { AccountInfoWidget } from '@/components/transactions/AccountInfoWidget';
import { AccountInfoBar } from '@/components/transactions/AccountInfoBar';
import { FloatingPageBar } from '@/components/layout/FloatingPageBar';
import { FloatingAddButton } from '@/components/layout/FloatingAddButton';
import { useHasMobileTabBar, useIsLgUp, useIsMobile, useMediaQuery } from '@/hooks/useIsMobile';
import { useUiStyle } from '@/hooks/useUiStyle';
import { useTransactionEntryMode } from '@/store/transactionEntryStore';
import { inlineEntryRefusal, type MoneyInlineColumns } from '@/components/transactions/variants/inline-entry';
import { useScrolledPast } from '@/hooks/useScrolledPast';
import { useAccountSwitcherItems } from '@/hooks/useAccountSwitcherItems';
import type { CollapsedHeaderSwitcher } from '@/store/mobileChromeStore';
import { PayeeInfoWidget } from '@/components/transactions/PayeeInfoWidget';
import { CategoryInfoWidget } from '@/components/transactions/CategoryInfoWidget';
import { WidgetFilterParams } from '@/components/transactions/widget-shared';
import { computeBalanceSummary } from '@/lib/balance-history';
import { registerForecastHorizon, spliceRegisterForecast } from '@/lib/register-balance-forecast';
import {
  registerNarrowed,
  scheduledOccurrencesOnPage,
  toScheduledRegisterRow,
  type ScheduledRegisterRow,
} from '@/lib/scheduled-register-rows';
import { isSortedByDate } from '@/lib/transaction-sort';
import { ScheduledOccurrenceActions } from '@/components/transactions/ScheduledOccurrenceActions';
import {
  EMPTY_BALANCE_FORECAST_STATE,
  readBalanceForecast,
  type BalanceForecastState,
} from '@/components/accounts/shared/balance-forecast-state';
import { BalanceForecastUnavailable } from '@/components/accounts/shared/BalanceForecastUnavailable';
import { useOverdueForecastMarkers } from '@/components/accounts/shared/useOverdueForecastMarkers';
import {
  FIAT_MONEY_DECIMALS,
  getDecimalPlacesForCurrency,
  moneyDecimalsForCurrency,
  roundMoney,
  sumMoney,
} from '@/lib/format';
import { useCurrencyDecimalsVersion } from '@/hooks/useCurrencyDecimalsVersion';
import { ChevronDoubleRightIcon } from '@heroicons/react/24/outline';
import { Modal } from '@/components/ui/Modal';
import { transactionModalProps } from '@/components/transactions/transaction-modal';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { toastTransactionsDeleted } from '@/components/transactions/deleted-toast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CARD_CLASS } from '@/components/ui/Card';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { createLogger } from '@/lib/logger';
import { isRequestTimeout, showErrorToast } from '@/lib/errors';
import { exportToCsv } from '@/lib/csv-export';
import { afterModalHistoryPop } from '@/lib/after-modal-history-pop';
import { PAGE_SIZE } from '@/lib/constants';
import { budgetsApi } from '@/lib/budgets';
import { CategoryBudgetStatus } from '@/types/budget';
import { preferredCurrency } from '@/lib/default-currency';
import { ViewModeToggle } from '@/components/ui/ViewModeToggle';
import { useViewMode, type ViewMode } from '@/store/viewModeStore';
import { useRegisterCalendarMonth } from '@/hooks/useRegisterCalendarMonth';
import { firstRegisterRowInMonth } from '@/lib/register-month-landing';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { isPayeeAbbreviationTaken } from '@/lib/payee-abbreviations';

const logger = createLogger('Transactions');

/**
 * The entity behind the info widget beside the chart. Kept in state so the
 * last single-filtered entity stays mounted through the slide-out animation
 * when the filter widens. Precedence when several are single: payee, then
 * category, then account (matching the chart, which switches to the
 * category/payee bar chart whenever those filters are active).
 */
type RetainedWidget =
  | { kind: 'payee'; payee: Payee }
  | { kind: 'category'; category: Category }
  | { kind: 'account'; account: Account; currentBalance?: number };

export default function TransactionsPage() {
  return (
    <ProtectedRoute>
      <TransactionsContent />
    </ProtectedRoute>
  );
}

function TransactionsContent() {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const tr = useTranslations('reports');
  const ta = useTranslations('accountDetail');
  const tb = useTranslations('budgets');
  const router = useRouter();
  const { formatDate } = useDateFormat();
  const weekStartsOn = (usePreferencesStore((s) => s.preferences?.weekStartsOn) ?? 1) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  const defaultCurrency = preferredCurrency(
    usePreferencesStore((s) => s.preferences?.defaultCurrency),
  );
  // An acting delegate never adds a warranty: every warranty write is the
  // owner's.
  const actingAsDelegate = useAuthStore((s) => s.actingAsUserId) !== null;
  // The reference data the page last loaded, read once: a return draws the
  // filters, pickers and register against it at once, and the mount load
  // below refreshes it.
  const [staticSnapshot] = useState(readTransactionsStaticSnapshot);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>(staticSnapshot?.accounts ?? []);
  // Joint accounts: effective write permissions per shared account, used to
  // hide edit/delete affordances the grant does not cover.
  const jointPermissionsByAccount = useMemo(() => {
    const map = new Map<
      string,
      { canCreate: boolean; canEdit: boolean; canDelete: boolean }
    >();
    for (const a of accounts) {
      if (a.isJoint && a.jointPermissions) map.set(a.id, a.jointPermissions);
    }
    return map;
  }, [accounts]);
  const [institutions, setInstitutions] = useState<Institution[]>(staticSnapshot?.institutions ?? []);
  const [scheduledTransactions, setScheduledTransactions] = useState<ScheduledTransaction[]>(
    staticSnapshot?.scheduledTransactions ?? [],
  );
  // The schedule list failed to load: an empty list then means unknown, not
  // "none of these schedules are yours".
  const [schedulesUnavailable, setSchedulesUnavailable] = useState(false);
  const [categories, setCategories] = useState<Category[]>(staticSnapshot?.categories ?? []);
  const [payees, setPayees] = useState<Payee[]>(staticSnapshot?.payees ?? []);
  const [tags, setTags] = useState<Tag[]>(staticSnapshot?.tags ?? []);
  const [dailyBalances, setDailyBalances] = useState<DailyAccountBalance[]>([]);
  const [monthlyTotals, setMonthlyTotals] = useState<MonthlyTotal[]>([]);
  // The server's balance forecast for the one account in view, when the
  // range runs past today; `null` when the chart projects nothing (issue #3131).
  const [balanceForecast, setBalanceForecast] = useState<BalanceForecastState | null>(null);
  const [balanceForecastAccountId, setBalanceForecastAccountId] = useState<string | null>(null);
  const [nextPageFirstDate, setNextPageFirstDate] = useState<string | null | undefined>(null);
  const [isLoading, setIsLoading] = useState(true);
  const { showForm, editingItem: editingTransaction, openCreate, openEdit, close, modalProps, setFormDirty, unsavedChangesDialog, formSubmitRef } = useFormModal<Transaction>();
  const { view, setView } = useViewMode('transactions');
  // The Money style's transaction entry (docs/specs/money-transaction-entry.md).
  // In its Form mode a transaction is entered in Microsoft Money's form: docked
  // beside the register where the window leaves the register room for it (the
  // Common Tasks pane already takes a column), in the dialog otherwise. Phones
  // keep the standard dialog, as they keep the standard register.
  const uiStyle = useUiStyle();
  const isMobile = useIsMobile();
  const { mode: entryMode } = useTransactionEntryMode();
  const wideEnoughToDock = useMediaQuery('(min-width: 1536px)');
  // A running tour walks the standard form's anchors, so it keeps the
  // standard dialog in either Money mode.
  const runningTour = useTourStore((s) => s.active?.tour ?? null);
  const moneyFormLayout = uiStyle === 'money' && !isMobile && entryMode === 'form' && !runningTour;
  const dockForm = moneyFormLayout && wideEnoughToDock && view !== 'calendar';
  // In its Inline mode the entry is drawn in the register itself, Microsoft
  // Money's entry line, in place of the row being edited or, for a new one,
  // where a row dated today sorts. A row the line cannot hold, More, Quick
  // Add's Full Form, the calendar, an empty register and a running tour (it
  // walks the dialog's anchors) use the dialog: `entryInDialog` says so for
  // the entry now open, and is cleared when it closes.
  const [entryInDialog, setEntryInDialog] = useState(false);
  const inlineMode =
    uiStyle === 'money' && !isMobile && entryMode === 'inline' && view !== 'calendar' && !runningTour && transactions.length > 0;
  const inlineForm = inlineMode && showForm && !entryInDialog;
  // What the open entry (the docked form, the inline line or the dialog) was
  // asked to make way for while it held unsaved changes: run once the
  // unsaved-changes dialog is answered with Save or Discard, dropped on
  // Cancel or when the entry closes.
  const pendingDockedAction = useRef<(() => void) | null>(null);
  const whenEntryFormFree = (action: () => void) => {
    if ((dockForm || showForm) && modalProps.onBeforeClose() === false) {
      pendingDockedAction.current = action;
      return;
    }
    action();
  };
  const releaseDockedAction = () => {
    const action = pendingDockedAction.current;
    pendingDockedAction.current = null;
    action?.();
  };
  const financialToday = useFinancialToday();
  // The day a create was started from, when the calendar's "New transaction on
  // this day" started it. Undefined everywhere else, so the register's New
  // button keeps the remembered date it has always opened on.
  const [createOnDate, setCreateOnDate] = useState<string | undefined>(undefined);
  const [createForPayee, setCreateForPayee] = useState<NewTransactionPayee | null>(null);
  // Quick Add: its own dialog, the line it opens with (the command palette's),
  // a counter that gives each opening a fresh dialog, and the entry its Full
  // Form hands to New Transaction (`seq` makes each hand-off a new form).
  const quickAddModal = useFormModal<never>();
  // Drilled into from a report: the header offers the way back to it.
  const hasReportOrigin = useReportReturnStore((s) => s.origin !== null);
  const [quickAddOpening, setQuickAddOpening] = useState({ seq: 0, text: '' });
  const [formDraft, setFormDraft] = useState<{ seq: number; draft: TransactionFormDraft } | null>(null);
  // Warm Quick Add's chunk once the page is idle, so an opening rarely waits on
  // it: the dialog owns its Modal, and swapping in the real one after
  // QuickAddDialogPlaceholder replays the Modal's entry animation.
  useEffect(() => {
    // A warm-up that fails (offline, or a chunk gone after a redeploy) is
    // harmless: the dialog loads, or reports, when it is opened.
    const warm = () => {
      import('@/components/transactions/quick-add/QuickAddDialog').catch(() => undefined);
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 5000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 2000);
    return () => window.clearTimeout(id);
  }, []);
  // Separate modal instances for editing the account/category behind a
  // single-entity filter, reusing the same forms as their own pages.
  const accountModal = useFormModal<Account>();
  const categoryModal = useFormModal<Category>();
  const [duplicatingFrom, setDuplicatingFrom] = useState<Transaction | undefined>();
  const [schedulingFrom, setSchedulingFrom] = useState<Transaction | undefined>();
  const [showScheduleForm, setShowScheduleForm] = useState(false);
  const [showPayeeForm, setShowPayeeForm] = useState(false);
  const [editingPayee, setEditingPayee] = useState<Payee | undefined>();
  const [accountWidgetCollapsed, setAccountWidgetCollapsed] = useTransactionsPanelCollapsed('accountWidget');
  const [payeeWidgetCollapsed, setPayeeWidgetCollapsed] = useTransactionsPanelCollapsed('payeeWidget');
  const [categoryWidgetCollapsed, setCategoryWidgetCollapsed] = useTransactionsPanelCollapsed('categoryWidget');
  // The chart band (the chart and any info widget beside it) folds into one
  // strip; each widget keeps its own state for when the band comes back.
  const [chartCollapsed, setChartCollapsed] = useTransactionsPanelCollapsed('chart');
  const collapseChart = useCallback(() => setChartCollapsed(true), [setChartCollapsed]);
  const expandChart = useCallback(() => setChartCollapsed(false), [setChartCollapsed]);
  const isLgUp = useIsLgUp();
  // The Account Info bar's expand chevron. On a desktop the full widget only
  // ever sits beside the chart, so a bar standing in for it while the chart is
  // folded brings the chart back too; on a phone the two fold independently.
  // Each write is made only when it changes something, so expanding never
  // records a choice the user did not make.
  const expandAccountInfo = useCallback(() => {
    if (accountWidgetCollapsed) setAccountWidgetCollapsed(false);
    if (isLgUp && chartCollapsed) setChartCollapsed(false);
  }, [accountWidgetCollapsed, setAccountWidgetCollapsed, isLgUp, chartCollapsed, setChartCollapsed]);
  const [showBulkUpdate, setShowBulkUpdate] = useState(false);
  const [bulkConfirmCount, setBulkConfirmCount] = useState(0);
  const [reportReview, setReportReview] = useState<{ action: 'delete' | 'update'; data: BulkUpdateData; selectionKey: string } | null>(null);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Ref to track whether any modal is open (used by popstate handler to avoid conflicts)
  const modalOpenRef = useRef(false);
  const anyModalOpen = showForm || showScheduleForm || showPayeeForm || showBulkUpdate || showBulkDeleteConfirm || !!reportReview;
  useLayoutEffect(() => {
    modalOpenRef.current = anyModalOpen;
  });

  const filters = useTransactionFilters({ accounts, categories, payees, tags, weekStartsOn });
  const [formKey, setFormKey] = useState(0);
  // The account filter a new entry defaults to. It also keys the form, so an
  // entry follows a filter change only while it holds nothing unsaved: the
  // docked form stays mounted across one, and a half-typed entry is kept.
  const [entryDirty, setEntryDirty] = useState(false);
  const noteEntryDirty = useCallback((dirty: boolean) => {
    setEntryDirty(dirty);
    setFormDirty(dirty);
  }, [setFormDirty]);
  const [formAccountIds, setFormAccountIds] = useState(filters.filterAccountIds);
  const entryHoldsChanges = entryDirty && (dockForm || showForm);
  if (!entryHoldsChanges && formAccountIds.join(',') !== filters.filterAccountIds.join(',')) {
    setFormAccountIds(filters.filterAccountIds);
  }
  // The float filter's banner: which row of Where the Float Went the register
  // was opened on, or the whole float.
  const budgetFloatLabel = useMemo(() => {
    const categoryId = filters.budgetFloat?.categoryId;
    if (!categoryId) return t('filter.budgetFloat.all');
    const name =
      categoryId === 'uncategorized'
        ? tb('floatBreakdown.uncategorized')
        : buildCategoryLabelMap(categories).get(categoryId);
    // A row whose name is not known yet still says it is one row, never the
    // whole float.
    return name ? t('filter.budgetFloat.row', { name }) : t('filter.budgetFloat.oneRow');
  }, [filters.budgetFloat, categories, t, tb]);
  // The Sankey filter's banner, in the report's own words: the report and the
  // node the register was opened on. An account not loaded yet (or gone)
  // leaves the report's name alone.
  const sankeyFlowLabel = useMemo(() => {
    if (!filters.sankeyFlow) return '';
    const { node } = filters.sankeyFlow;
    const accountId = sankeyFlowAccountId(node);
    const name = accountId
      ? accounts.find((account) => account.id === accountId)?.name
      : tr(`sankey.nodes.${SANKEY_NODE_LABEL_KEYS[node]}`);
    return [tr('page.names.cash-flow-sankey'), name].filter(Boolean).join(' · ');
  }, [filters.sankeyFlow, accounts, tr]);
  // The hook's refs under local names, so they are written as refs rather than
  // as fields of the hook's return value, which must not be modified.
  const {
    isFilterChange: isFilterChangeRef,
    targetTransactionIdRef,
    syncingFromPopstateRef,
    filterDebounceRef,
  } = filters;
  // Which register rows are overdue for reconciliation. Undefined until known,
  // and left undefined on failure, so a lookup that did not answer marks no row.

  // Accounts every query should cover: an explicit account filter wins;
  // otherwise narrow to filteredAccounts (which strips brokerage and honours
  // the Active/Closed/All toggle). Without this, the "All" toggle would let
  // queries include brokerage accounts whose balances are not actionable
  // from the Transactions page.
  const accountIdsForQuery = useMemo(() => {
    if (filters.filterAccountIds.length > 0) return filters.filterAccountIds;
    if (filters.filteredAccounts.length > 0) return filters.filteredAccounts.map(a => a.id);
    return undefined;
  }, [filters.filterAccountIds, filters.filteredAccounts]);

  /**
   * What the calendar asks the register for: every filter the page holds
   * except the date range, which in calendar mode is the month on screen
   * (design decision 2). Derived from the same filter state the table's own
   * request reads, so the two cannot drift.
   */
  // The payee picker's selection as the API's two lists: the payees to show,
  // or the payees to hide (`excludePayeeIds`). One memo, read by the list, the
  // chart, the calendar and bulk select-all alike.
  const payeeQuery = useMemo(
    () => payeeSelectionParams({ ids: filters.filterPayeeIds, exclude: filters.filterPayeeExclude }),
    [filters.filterPayeeIds, filters.filterPayeeExclude],
  );

  const calendarFilters = useMemo(
    () => ({
      accountIds: accountIdsForQuery,
      reportSide: filters.reportSide,
      budgetFloat: filters.budgetFloat,
      sankeyFlow: filters.sankeyFlow,
      categoryIds: filters.filterCategoryIds.length > 0 ? filters.filterCategoryIds : undefined,
      ...payeeQuery,
      tagIds: filters.filterTagIds.length > 0 ? filters.filterTagIds : undefined,
      search: filters.filterSearch || undefined,
      amountFrom: filters.filterAmountFrom ? parseFloat(filters.filterAmountFrom) : undefined,
      amountTo: filters.filterAmountTo ? parseFloat(filters.filterAmountTo) : undefined,
      statuses: filters.filterStatuses.length > 0 ? filters.filterStatuses : undefined,
      originalCurrencyCodes:
        filters.filterOriginalCurrencyCodes.length > 0
          ? filters.filterOriginalCurrencyCodes
          : undefined,
      tagKey: filters.filterTagKey || undefined,
      tagKeyOp: filters.filterTagKeyOp,
      tagKeyValue: filters.filterTagKeyValue || undefined,
      hasAttachments:
        filters.filterHasAttachments === ''
          ? undefined
          : filters.filterHasAttachments === 'yes',
    }),
    [
      accountIdsForQuery,
      filters.reportSide,
      filters.budgetFloat,
      filters.sankeyFlow,
      filters.filterCategoryIds,
      payeeQuery,
      filters.filterTagIds,
      filters.filterSearch,
      filters.filterAmountFrom,
      filters.filterAmountTo,
      filters.filterStatuses,
      filters.filterOriginalCurrencyCodes,
      filters.filterTagKey,
      filters.filterTagKeyOp,
      filters.filterTagKeyValue,
      filters.filterHasAttachments,
    ],
  );

  // The calendar's month and the register's page follow each other (issue
  // #2475): the calendar opens on the earliest month the page's rows fall in,
  // and a month the reader turned to sends the register, on the way back to
  // the table, to the page holding that month's first row. Declared here and
  // wired up below, once the register's loader exists.
  const calendarMonth = useRegisterCalendarMonth(
    transactions,
    filters.filterStartDate,
    filters.filterEndDate,
    financialToday,
  );

  const [pagination, setPagination] = useState<PaginationInfo | null>(null);
  const [startingBalance, setStartingBalance] = useState<number | undefined>();
  const [startingBalanceWithheld, setStartingBalanceWithheld] = useState<'sort' | undefined>();
  // How the server read the search, kept with the search string that produced
  // it so a reply for an earlier string is never shown under a newer one.
  const [searchEcho, setSearchEcho] = useState<{
    search: string;
    interpretation: SearchInterpretation | undefined;
  } | null>(null);
  // The order the rows currently on screen came back in. Held beside them
  // rather than read from the live sort, so a click that has not been answered
  // yet cannot make the register reinterpret the page it is still showing.
  const [rowsSort, setRowsSort] = useState<TransactionSort>(DEFAULT_TRANSACTION_SORT);

  // Which column the register is sorted by, remembered in this browser the way
  // the row density and the table/calendar view are. It is part of the request
  // key, not a filter: changing it re-asks the server (through the same
  // debounced reload a filter change takes) and returns to page 1, because
  // page 3 of one order is a different set of rows from page 3 of another.
  const { sortField, sortDirection, setSort } = useSortableTable<TransactionSortField>(
    TRANSACTION_SORT_STORAGE_KEY,
    DEFAULT_TRANSACTION_SORT,
  );
  const isSingleAccountView = filters.filterAccountIds.length === 1;
  const storedSort = useMemo<TransactionSort>(
    () => ({ field: sortField, direction: sortDirection }),
    [sortField, sortDirection],
  );
  // The Account column is not drawn on a single account's page, so a
  // remembered account sort would order the register by a header nobody can
  // reach. Storage is left alone: widening the filter brings it back. A column
  // the reader has hidden is the same shape (the register reads the same
  // stored set), and showing it again brings that sort back. A description or
  // ref # sort is the same while the phone card is drawn: the card shows
  // neither, and its sort strip offers no chip for them.
  const { hidden: hiddenColumns } = useHiddenColumns('transactions');
  const phoneCard = useRegisterPhoneCard('transactions', false);
  const registerSort = useMemo(
    () => resolveRegisterSort(storedSort, isSingleAccountView, hiddenColumns, phoneCard),
    [storedSort, isSingleAccountView, hiddenColumns, phoneCard],
  );
  // Whether the phone card is what holds the remembered sort back. A layout
  // switch (a phone's density, a window crossing `sm`) changes the resolved
  // sort with no click and so no tick, so the reload effect watches this too
  // and reads a switch as a new order, from page 1.
  const phoneCardHoldsSortBack =
    phoneCard && PHONE_CARD_OMITTED_SORT_FIELDS.has(storedSort.field);
  const phoneCardHoldsSortBackRef = useRef(phoneCardHoldsSortBack);
  // The loader reads the sort from here rather than closing over it, so
  // remembering a deep link's fallback order does not re-run the reload effect
  // and fire a second read for the same click. Every other thing the effect
  // watches is a filter it already depends on, so a sort change needs its own
  // trigger: the register is already on page 1 half the time, and nothing else
  // in the dependency list moves.
  const registerSortRef = useRef(registerSort);
  // Declared before the effects that read it, so they see this render's sort.
  useLayoutEffect(() => {
    registerSortRef.current = registerSort;
  });
  const [sortRequestTick, setSortRequestTick] = useState(0);
  // Which register read is the newest; only that one may write state.
  const requestSeqRef = useRef(0);

  // The request now in force, once the filters have initialised: a return
  // draws the register's last answer only when it answered exactly this, and
  // the reader's place is kept against it.
  const registerKey = filters.filtersInitialized
    ? registerRequestKey(calendarFilters, filters.filterStartDate, filters.filterEndDate, registerSort, filters.currentPage)
    : null;
  useTransactionsRegisterSnapshot(isLoading, registerKey, (snapshot) => {
    setTransactions(snapshot.transactions);
    setPagination(snapshot.pagination);
    setStartingBalance(snapshot.startingBalance);
    setStartingBalanceWithheld(snapshot.startingBalanceWithheld);
    setSearchEcho(snapshot.searchEcho);
    setRowsSort(snapshot.rowsSort);
    setDailyBalances(snapshot.dailyBalances);
    setMonthlyTotals(snapshot.monthlyTotals);
    setBalanceForecast(snapshot.balanceForecast);
    setBalanceForecastAccountId(snapshot.balanceForecastAccountId);
    setNextPageFirstDate(snapshot.nextPageFirstDate);
    setIsLoading(false);
  });
  // A deep link names its own place: the linked row scrolls itself into view,
  // so the kept place (or the top) must not be restored over it.
  useRetainScrollPosition(!isLoading, registerKey ?? undefined, !!filters.highlightTransactionId);

  const handleSortChange = useCallback(
    (field: TransactionSortField) => {
      isFilterChangeRef.current = true;
      // Toggled from the sort the header is DISPLAYING, not the one in
      // storage. They differ where a remembered account sort has been resolved
      // away on a single account's page, and toggling from the stored one
      // there returns exactly what is already on screen: a click that moves no
      // arrow, reverses nothing, and still drops the reader back to page 1.
      setSort(nextTransactionSort(registerSort, field));
      setSortRequestTick((tick) => tick + 1);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [registerSort, setSort],
  );

  // A horizontal finger swipe on the register turns its page in place, so a
  // long list can be paged without scrolling to the pager. The zone owns the
  // horizontal swipe only when there is more than one page; a single-page
  // register yields it back to view navigation (SwipeShell).
  const { swipeRef, paginates } = useSwipeToPaginate({
    page: filters.currentPage,
    totalPages: pagination?.totalPages ?? 1,
    onPageChange: filters.goToPage,
  });

  // Bumped after every transaction reload so the entity info widgets (which
  // fetch their own summaries) refetch in lockstep with the chart and list,
  // instead of showing a stale count after a mutation, undo/redo, or AI write
  // until a full page refresh.
  const [reloadKey, setReloadKey] = useState(0);

  // Budget context for category indicators
  const [budgetStatusMap, setBudgetStatusMap] = useState<Record<string, CategoryBudgetStatus>>({});

  // Track if static data has been loaded
  const staticDataLoaded = useRef(false);

  // Load static data (accounts, categories, payees) - only runs once
  const loadStaticData = useCallback(() => {
    // Writes live in `run` so they land after the request, not during the effect.
    const run = async () => {
      if (staticDataLoaded.current) return;
      // A side list that failed is drawn empty this visit, but is not kept as
      // the answer for the next one.
      let partial = false;
      let schedulesFailed = false;
      try {
        const [accountsData, categoriesData, payeesData, tagsData, institutionsData, scheduledData] = await Promise.all([
          accountsApi.getAll(true),
          categoriesApi.getAll(),
          payeesApi.getAll(),
          tagsApi.getAll(),
          institutionsApi.getAll().catch(() => {
            partial = true;
            return [] as Institution[];
          }),
          scheduledTransactionsApi.getAll().catch(() => {
            partial = true;
            schedulesFailed = true;
            return [] as ScheduledTransaction[];
          }),
        ]);
        setAccounts(accountsData);
        setCategories(categoriesData);
        setPayees(payeesData);
        setTags(tagsData);
        setInstitutions(institutionsData);
        setScheduledTransactions(scheduledData);
        setSchedulesUnavailable(schedulesFailed);
        if (partial) {
          forgetTransactionsStaticSnapshot();
        } else {
          writeTransactionsStaticSnapshot({
            accounts: accountsData,
            categories: categoriesData,
            payees: payeesData,
            tags: tagsData,
            institutions: institutionsData,
            scheduledTransactions: scheduledData,
          });
        }
        staticDataLoaded.current = true;
      } catch (error) {
        showErrorToast(error, t('toasts.loadFormDataFailed'));
        logger.error(error);
      }
    };
    return run();
  }, [t]);

  // Load transaction data and chart data in parallel
  const loadTransactions = useCallback((page: number) => {
    // Writes live in `run` so they land after the request, not during the effect.
    const run = async () => {
      const safePage = (!page || page < 1) ? 1 : page;
      // Which request this is. Two header clicks further apart than the debounce
      // put two register reads in flight, and without a sequence the display is
      // whichever one answered last rather than the one the reader asked for
      // last: amount-ordered rows under a Payee header, or page 1 over the page
      // a deep link had just resolved. Only the newest request may write state.
      const seq = ++requestSeqRef.current;
      const isCurrentRequest = () => seq === requestSeqRef.current;
      // Read, not consumed: the target is cleared only once the reply that
      // carried it is adopted (below). On a cold load the accounts arrive while
      // this read is in flight, the account scope changes and a newer read
      // supersedes this one; consuming the target here sent that newer read
      // without it, so the register stayed on page 1 and the row the link
      // pointed at was never shown.
      const targetTransactionId = targetTransactionIdRef.current;
      try {
        // A row's page is counted by comparing it with the register's order, and
        // only the date order has a comparison to make -- the server refuses the
        // pair outright. Arriving at a row therefore drops back to the date
        // order, keeping the direction, exactly as it already drops the filters
        // that would have hidden the row. Remembering it too keeps the headers
        // agreeing with the rows.
        //
        // Read from a ref rather than closed over, so that `setSort` below does
        // not change this callback's identity: it would re-run the reload effect
        // and fire a second register read for the same click, this time with the
        // target already consumed, racing the page the first one resolved.
        let effectiveSort = registerSortRef.current;
        if (targetTransactionId && effectiveSort.field !== 'date') {
          effectiveSort = { field: 'date', direction: effectiveSort.direction };
          setSort(effectiveSort);
        }

        const hasCategoryOrPayeeFilter = !!filters.reportSide || !!filters.budgetFloat || !!filters.sankeyFlow || filters.filterCategoryIds.length > 0 || filters.filterPayeeIds.length > 0 || filters.filterTagIds.length > 0 || filters.filterSearch.length > 0;

        const chartParams: { startDate?: string; endDate?: string; accountIds?: string; allTime?: boolean } = {};
        if (filters.filterStartDate) chartParams.startDate = filters.filterStartDate;
        if (filters.filterEndDate) chartParams.endDate = filters.filterEndDate;
        // With no start-date filter the transaction list shows the account's full
        // history, so the Balance History chart should span it too (downsampled
        // server-side) rather than the backend's default one-year window.
        if (!filters.filterStartDate) chartParams.allTime = true;
        // Mirror the Show Accounts filter (Active/Closed/All) into the chart query
        // so the Account Balances and Balance History charts only include accounts
        // that the transaction list is actually showing.
        if (accountIdsForQuery) chartParams.accountIds = accountIdsForQuery.join(',');

        const parsedAmountFrom = filters.filterAmountFrom ? parseFloat(filters.filterAmountFrom) : undefined;
        const parsedAmountTo = filters.filterAmountTo ? parseFloat(filters.filterAmountTo) : undefined;

        // A chart that failed is drawn empty this visit; the register is then
        // not kept for the next one, which would draw that emptiness again.
        let chartFailed = false;
        const chartPromise = hasCategoryOrPayeeFilter
          ? transactionsApi.getMonthlyTotals({
              reportSide: filters.reportSide,
              budgetFloat: filters.budgetFloat,
              sankeyFlow: filters.sankeyFlow,
              accountIds: accountIdsForQuery,
              startDate: filters.filterStartDate || undefined,
              endDate: filters.filterEndDate || undefined,
              categoryIds: filters.filterCategoryIds.length > 0 ? filters.filterCategoryIds : undefined,
              ...payeeQuery,
              tagIds: filters.filterTagIds.length > 0 ? filters.filterTagIds : undefined,
              search: filters.filterSearch || undefined,
              amountFrom: parsedAmountFrom,
              amountTo: parsedAmountTo,
            }).catch(() => {
              chartFailed = true;
              return [] as MonthlyTotal[];
            })
          : accountsApi.getDailyBalances(
              Object.keys(chartParams).length > 0 ? chartParams : undefined,
            ).catch(() => {
              chartFailed = true;
              return [] as DailyAccountBalance[];
            });

        // One account over a range that runs past today: the line after the
        // chart's "Projected" divider is the server's balance forecast, which
        // applies the scheduled occurrences from Bills & Deposits as well as
        // the posted future-dated rows (issue #3131). Asked with the chart so
        // the two belong to the same request.
        const forecastDays =
          !hasCategoryOrPayeeFilter && filters.filterAccountIds.length === 1
            ? registerForecastHorizon(filters.filterEndDate, financialToday)
            : null;
        const forecastPromise =
          forecastDays === null
            ? Promise.resolve(undefined)
            : Promise.resolve()
                .then(() => accountsApi.getBalanceForecast(filters.filterAccountIds[0], forecastDays))
                .catch((error) => {
                  // No answer is not "nothing scheduled": the chart stops at
                  // today and says the projection could not be loaded.
                  logger.error('Failed to load balance forecast:', error);
                  chartFailed = true;
                  return null;
                });

        // Where the next page begins, which decides the scheduled rows this
        // page lists (issue #3131): one row read at the next page's first
        // offset, under the same filters and order; `null` past the last row.
        // Only where the page can list scheduled rows (a forecast asked, date
        // order, nothing narrowed), and asked beside the page itself so it
        // adds no round trip. A deep link resolves its own page, so its probe
        // waits for the page it landed on.
        const probesNextPage =
          forecastDays !== null && !registerNarrowed(calendarFilters) && isSortedByDate(effectiveSort);
        const readNextPageFirstDate = (page: number, limit: number) =>
          transactionsApi
            .getAll({
              ...calendarFilters,
              startDate: filters.filterStartDate || undefined,
              endDate: filters.filterEndDate || undefined,
              page: page * limit + 1,
              limit: 1,
              sortBy: effectiveSort.field,
              sortDirection: effectiveSort.direction,
            })
            .then((next): string | null => next.data[0]?.transactionDate ?? null)
            .catch((error): undefined => {
              logger.error('Failed to read where the next register page begins:', error);
              return undefined;
            });
        const earlyProbe =
          probesNextPage && !targetTransactionId
            ? readNextPageFirstDate(safePage, PAGE_SIZE)
            : Promise.resolve<string | null | undefined>(null);

        const requestedSearch = filters.filterSearch;
        const [transactionsResponse, chartResult, forecastResult, earlyNextPageFirstDate] = await Promise.all([
          transactionsApi.getAll({
            // The filters the export reads too: one derivation for both.
            ...calendarFilters,
            startDate: filters.filterStartDate || undefined,
            endDate: filters.filterEndDate || undefined,
            page: safePage,
            limit: PAGE_SIZE,
            targetTransactionId: targetTransactionId || undefined,
            sortBy: effectiveSort.field,
            sortDirection: effectiveSort.direction,
          }),
          chartPromise,
          forecastPromise,
          earlyProbe,
        ]);
        const forecastState = forecastResult === undefined ? null : readBalanceForecast(forecastResult);
        // The account the forecast describes, so a later account switch does
        // not draw this one's occurrences under the next account's name.
        const forecastAccountId = forecastDays === null ? null : filters.filterAccountIds[0];

        const landed = transactionsResponse.pagination;
        const nextPageFirstDate: string | null | undefined =
          probesNextPage && forecastState && forecastState.occurrences.length > 0 && landed.page < landed.totalPages
            ? !targetTransactionId && landed.page === safePage && landed.limit === PAGE_SIZE
              ? earlyNextPageFirstDate
              : await readNextPageFirstDate(landed.page, landed.limit)
            : null;

        // A reply that a newer request has already superseded is discarded whole
        // -- rows, pagination, balance, order and charts together -- rather than
        // written over half of the newer one's state.
        if (!isCurrentRequest()) return;

        // A newer deep link may have replaced the target while this read was in
        // flight; that one is still owed its own read.
        if (targetTransactionId && targetTransactionIdRef.current === targetTransactionId) {
          targetTransactionIdRef.current = null;
        }

        setTransactions(transactionsResponse.data);
        setPagination(transactionsResponse.pagination);
        setStartingBalance(transactionsResponse.startingBalance);
        // Adopted with the rows and the balance it belongs to: a reload that
        // keeps the rows has to keep the reason the balance is missing too.
        setStartingBalanceWithheld(transactionsResponse.startingBalanceWithheld);
        setSearchEcho({
          search: requestedSearch,
          interpretation: transactionsResponse.searchInterpretation,
        });
        // The order these rows were fetched in, adopted with them. The headers
        // moved the moment the reader clicked; the running balance, the today
        // divider and the Balance column itself must not, because they are
        // statements about rows that still belong to the previous request.
        setRowsSort(effectiveSort);

        if (hasCategoryOrPayeeFilter) {
          setMonthlyTotals(chartResult as MonthlyTotal[]);
          setDailyBalances([]);
        } else {
          setDailyBalances(chartResult as Array<{ date: string; balance: number; accountId: string; currencyCode: string }>);
          setMonthlyTotals([]);
        }
        setBalanceForecast(forecastState);
        setBalanceForecastAccountId(forecastAccountId);
        setNextPageFirstDate(nextPageFirstDate);

        // Kept for a return, under the request that produced it. A read for one
        // row resolves its own page, so it is not a request a return repeats.
        if (chartFailed) {
          forgetTransactionsRegisterSnapshot();
        } else if (!targetTransactionId) {
          writeTransactionsRegisterSnapshot({
            key: registerRequestKey(
              calendarFilters,
              filters.filterStartDate,
              filters.filterEndDate,
              effectiveSort,
              safePage,
            ),
            transactions: transactionsResponse.data,
            pagination: transactionsResponse.pagination,
            startingBalance: transactionsResponse.startingBalance,
            startingBalanceWithheld: transactionsResponse.startingBalanceWithheld,
            searchEcho: { search: requestedSearch, interpretation: transactionsResponse.searchInterpretation },
            rowsSort: effectiveSort,
            dailyBalances: hasCategoryOrPayeeFilter ? [] : (chartResult as DailyAccountBalance[]),
            monthlyTotals: hasCategoryOrPayeeFilter ? (chartResult as MonthlyTotal[]) : [],
            balanceForecast: forecastState,
            balanceForecastAccountId: forecastAccountId,
            nextPageFirstDate,
          });
        }

        if (targetTransactionId && transactionsResponse.pagination.page !== safePage) {
          filters.setCurrentPage(transactionsResponse.pagination.page);
        }

        // Fetch budget status for visible categories (non-blocking)
        const categoryIds = [
          ...new Set(
            transactionsResponse.data
              .filter((t) => t.category?.id && !t.isTransfer)
              .map((t) => t.category!.id),
          ),
        ];
        if (categoryIds.length > 0) {
          budgetsApi.getCategoryBudgetStatus(categoryIds).then(setBudgetStatusMap).catch(() => {});
        }
      } catch (error) {
        // A superseded request's failure is not this register's failure: the
        // reader is waiting on a newer one, and a toast for the one they
        // abandoned only tells them something is broken that is not.
        if (!isCurrentRequest()) return;
        // A target the newest read failed on is dropped, as before, so every
        // later read does not repeat the same failing request.
        if (targetTransactionIdRef.current === targetTransactionId) {
          targetTransactionIdRef.current = null;
        }
        showErrorToast(error, t('toasts.loadFailed'));
        logger.error(error);
      } finally {
        if (isCurrentRequest()) {
          setIsLoading(false);
          // Signal the entity info widgets to refetch their summaries in lockstep
          // with the freshly loaded chart/list data.
          setReloadKey((k) => k + 1);
        }
      }
    };
    return run();
  }, [accountIdsForQuery, calendarFilters, filters.filterAccountStatus, filters.filterCategoryIds, filters.filterPayeeIds, filters.filterTagIds, filters.filterStartDate, filters.filterEndDate, filters.filterSearch, filters.filterAmountFrom, filters.filterAmountTo, filters.filterStatuses, filters.filterOriginalCurrencyCodes, filters.filterTagKey, filters.filterTagKeyOp, filters.filterTagKeyValue, filters.filterHasAttachments, financialToday, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // The switch back to the table from a calendar the reader turned: find the
  // month's first row under the register's filters and range, and let the
  // server resolve its page, exactly as a deep link to a row does. Only the
  // date order can place a row (the server refuses the pair otherwise), so
  // under any other order the register keeps its page rather than having its
  // sort changed by a view switch. A newer switch, or a register that moved
  // while the row was being found, supersedes the lookup.
  const { leaveCalendar, landedOn } = calendarMonth;
  const calendarLandingSeqRef = useRef(0);
  const registerKeyRef = useRef(registerKey);
  useLayoutEffect(() => {
    registerKeyRef.current = registerKey;
  });
  const handleViewChange = useCallback(
    (next: ViewMode) => {
      const seq = ++calendarLandingSeqRef.current;
      const month = view === 'calendar' && next !== 'calendar' ? leaveCalendar() : null;
      setView(next);
      if (month === null || registerSortRef.current.field !== 'date') return;
      const keyAtSwitch = registerKeyRef.current;
      firstRegisterRowInMonth(calendarFilters, month, filters.filterStartDate, filters.filterEndDate)
        .then((transactionId) => {
          if (transactionId === null) return;
          if (seq !== calendarLandingSeqRef.current || registerKeyRef.current !== keyAtSwitch) return;
          landedOn(month, transactionId);
          targetTransactionIdRef.current = transactionId;
          void loadTransactions(filters.currentPage);
        })
        .catch((error) => {
          if (seq !== calendarLandingSeqRef.current) return;
          showErrorToast(error, t('toasts.loadFailed'));
          logger.error(error);
        });
    },
    [view, leaveCalendar, landedOn, setView, calendarFilters, filters.filterStartDate, filters.filterEndDate, filters.currentPage, targetTransactionIdRef, loadTransactions, t],
  );

  const loadData = useCallback(async (page: number = filters.currentPage) => {
    await loadTransactions(page);
  }, [filters.currentPage, loadTransactions]);

  const loadAllData = useCallback(async (page: number = filters.currentPage) => {
    staticDataLoaded.current = false;
    loadStaticData();
    await loadTransactions(page);
  }, [filters.currentPage, loadStaticData, loadTransactions]);

  // After undo/redo, just reset static data so next load refreshes everything.
  // Bump a counter to trigger the filter useEffect which handles the actual reload.
  const [undoRedoTick, setUndoRedoTick] = useState(0);
  const handleUndoRedo = useCallback(() => {
    staticDataLoaded.current = false;
    setUndoRedoTick((t) => t + 1);
  }, []);
  useOnUndoRedo(handleUndoRedo);
  // An AI write (e.g. a transaction created from the chat bubble) mutates the
  // same data as an undo/redo, so refresh the list the same way.
  useOnAiAction(handleUndoRedo);

  // Load static data once on mount
  useEffect(() => {
    loadStaticData();
  }, [loadStaticData]);

  // Update URL and load transactions when page or filters change
  useEffect(() => {
    // Tracked even before the filters are ready, so only a switch after the
    // first load counts as a new order.
    const sortLayoutChanged = phoneCardHoldsSortBackRef.current !== phoneCardHoldsSortBack;
    phoneCardHoldsSortBackRef.current = phoneCardHoldsSortBack;
    if (!filters.filtersInitialized) return;
    if (sortLayoutChanged) isFilterChangeRef.current = true;

    // Reload static data if invalidated (e.g. after undo/redo)
    loadStaticData();

    const page = isFilterChangeRef.current ? 1 : filters.currentPage;
    const wasFilterChange = isFilterChangeRef.current;
    if (isFilterChangeRef.current) {
      filters.setCurrentPage(1);
      isFilterChangeRef.current = false;
    }

    if (syncingFromPopstateRef.current) {
      syncingFromPopstateRef.current = false;
    } else {
      filters.updateUrl(page, {
        accountIds: filters.filterAccountIds,
        categoryIds: filters.filterCategoryIds,
        payeeIds: filters.filterPayeeIds,
        payeeExclude: filters.filterPayeeExclude,
        tagIds: filters.filterTagIds,
        startDate: filters.filterStartDate,
        endDate: filters.filterEndDate,
        search: filters.filterSearch,
        amountFrom: filters.filterAmountFrom,
        amountTo: filters.filterAmountTo,
        statuses: filters.filterStatuses,
        originalCurrencyCodes: filters.filterOriginalCurrencyCodes,
        tagKey: filters.filterTagKey,
        tagKeyOp: filters.filterTagKeyOp,
        tagKeyValue: filters.filterTagKeyValue,
        hasAttachments: filters.filterHasAttachments,
      }, wasFilterChange);
    }

    if (filterDebounceRef.current) clearTimeout(filterDebounceRef.current);
    if (wasFilterChange) {
      filterDebounceRef.current = setTimeout(() => {
        loadTransactions(page);
      }, 150);
    } else {
      loadTransactions(page);
    }
  }, [filters.currentPage, filters.filterAccountIds, filters.filterCategoryIds, filters.filterPayeeIds, filters.filterPayeeExclude, filters.filterTagIds, filters.filterStartDate, filters.filterEndDate, filters.filterSearch, filters.filterAmountFrom, filters.filterAmountTo, filters.filterStatuses, filters.filterOriginalCurrencyCodes, filters.filterTagKey, filters.filterTagKeyOp, filters.filterTagKeyValue, filters.filterHasAttachments, filters.updateUrl, loadTransactions, filters.filtersInitialized, undoRedoTick, sortRequestTick, phoneCardHoldsSortBack]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once the deep-linked transaction is actually on the page, let the flash
  // linger briefly then clear it, so the highlight does not stick around on
  // later interactions.
  useEffect(() => {
    const id = filters.highlightTransactionId;
    if (!id || !transactions.some((tx) => tx.id === id)) return;
    const timer = setTimeout(() => filters.setHighlightTransactionId(null), 5000);
    return () => clearTimeout(timer);
  }, [transactions, filters.highlightTransactionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Patch popstate handler to skip when modals open
  useEffect(() => {
    const origHandler = (_e: PopStateEvent) => {
      if (modalOpenRef.current) return;
      // The popstate handler in the hook runs separately
    };
    window.addEventListener('popstate', origHandler);
    return () => window.removeEventListener('popstate', origHandler);
  }, []);

  // A fresh entry every time: an open new entry or duplicate is replaced
  // (formKey), not left showing as if New had done nothing.
  const handleCreateNew = () => whenEntryFormFree(() => {
    setEntryInDialog(false);
    setDuplicatingFrom(undefined);
    setCreateOnDate(undefined);
    setCreateForPayee(null);
    setFormDraft(null);
    setFormKey(prev => prev + 1);
    openCreate();
  });

  const openQuickAdd = (text = '') => {
    setQuickAddOpening((prev) => ({ seq: prev.seq + 1, text }));
    quickAddModal.openCreate();
  };

  // Full Form: Quick Add closes, then New Transaction opens with the entry,
  // blocked or not. It opens once the closing dialog's history entry is gone,
  // or that entry's pop would land on the form's.
  const handleQuickAddFullForm = (draft: TransactionFormDraft) => {
    quickAddModal.close();
    setDuplicatingFrom(undefined);
    setCreateOnDate(undefined);
    setCreateForPayee(null);
    setFormDraft((prev) => ({ seq: (prev?.seq ?? 0) + 1, draft }));
    setEntryInDialog(true);
    afterModalHistoryPop(() => openCreate());
  };

  // Below `xl` the tab bar's + opens Quick Add by default (the header button
  // is not drawn there), and the full form is one tap further, behind Full
  // Form; the reader can choose the form for the + instead (`mobileAddOpens`).
  // A delegate has no Quick Add, and a running tour walks the New Transaction
  // form from the +, so both keep it; a desktop's pinned + does too. The Quick
  // Add tour is the exception, as is a step of another tour that opens Quick
  // Add: either walks Quick Add from the +, whatever the reader chose. The +
  // carries the anchor of the header button it stands in for.
  const hasMobileTabBar = useHasMobileTabBar();
  const tourPlusOpensQuickAdd = useTourPlusOpensQuickAdd();
  const addOpens = useViewDefault('mobileAddOpens') ?? BUILT_IN_VIEW_DEFAULTS.mobileAddOpens;
  const plusOpensQuickAdd =
    hasMobileTabBar &&
    !actingAsDelegate &&
    (tourPlusOpensQuickAdd ?? addOpens === 'quickAdd');
  useMobileAddAction(
    t(plusOpensQuickAdd ? 'quickAdd.button' : 'page.newButton'),
    plusOpensQuickAdd ? () => openQuickAdd() : handleCreateNew,
    {
      tourAnchor: plusOpensQuickAdd
        ? TOUR_ANCHORS.quickAddButton
        : TOUR_ANCHORS.transactionsNewButton,
    },
  );

  // The command palette's "New transaction", on arrival or while already here.
  const newTransactionRequest = useCommandPaletteStore((s) => s.newTransactionRequest);
  useEffect(() => {
    if (!newTransactionRequest) return;
    useCommandPaletteStore.getState().clearNewTransactionRequest();
    /* eslint-disable react-hooks/set-state-in-effect -- consuming a one-shot request from another surface */
    setCreateOnDate(undefined);
    setCreateForPayee(newTransactionRequest.payee);
    setFormDraft(null);
    setEntryInDialog(false);
    /* eslint-enable react-hooks/set-state-in-effect */
    openCreate();
  }, [newTransactionRequest, openCreate]);

  // The command palette's "Quick add" row: the line it read opens in Quick
  // Add, which reads it again in this register's context. A delegate is never
  // offered the row; a request that reaches one anyway is dropped.
  const quickAddRequest = useCommandPaletteStore((s) => s.quickAddRequest);
  const openQuickAddModal = quickAddModal.openCreate;
  useEffect(() => {
    if (!quickAddRequest) return;
    useCommandPaletteStore.getState().clearQuickAddRequest();
    if (actingAsDelegate) return;
    /* eslint-disable react-hooks/set-state-in-effect -- consuming a one-shot request from another surface */
    setQuickAddOpening((prev) => ({ seq: prev.seq + 1, text: quickAddRequest.text }));
    /* eslint-enable react-hooks/set-state-in-effect */
    openQuickAddModal();
  }, [quickAddRequest, actingAsDelegate, openQuickAddModal]);

  const handleCreateOnDay = (date: string) => {
    setCreateOnDate(date);
    setCreateForPayee(null);
    setFormDraft(null);
    openCreate();
  };

  // A bar, a row of a budget's float, or a Sankey transfer node lists just the contributing split
  // lines. Forms need the whole split.
  const transactionForForm = async (row: Transaction): Promise<Transaction | null> => {
    if (!row.isSplit && !row.isTransfer) return row;
    try {
      return await transactionsApi.getById(row.id);
    } catch (error) {
      logger.error('Failed to load transaction details:', error);
      if ((filters.reportSide || filters.budgetFloat || filters.sankeyFlow) && row.isSplit) {
        showErrorToast(error, t('toasts.loadFormDataFailed'));
        return null;
      }
      return row;
    }
  };

  const handleEdit = (transaction: Transaction) => whenEntryFormFree(() => void openEditFor(transaction));

  const openEditFor = async (transaction: Transaction) => {
    if (transaction.linkedInvestmentTransactionId) {
      toast(t('page.toasts.investmentLinked'));
      router.push(`/investments?edit=${transaction.linkedInvestmentTransactionId}`);
      return;
    }
    const full = await transactionForForm(transaction);
    if (!full) return;
    // Inline, the line replaces the row, so a row not on this page, or one
    // needing more than the line holds, opens in the dialog.
    setEntryInDialog(
      !transactions.some((row) => row.id === full.id) || inlineEntryRefusal(full, accounts) !== null,
    );
    openEdit({ ...full, warrantyCount: transaction.warrantyCount });
  };

  const handleDuplicate = (transaction: Transaction) => whenEntryFormFree(() => void duplicate(transaction));

  const duplicate = async (transaction: Transaction) => {
    if (transaction.linkedInvestmentTransactionId) return;
    const full = await transactionForForm(transaction);
    if (!full) return;
    setDuplicatingFrom(full);
    setFormDraft(null);
    setEntryInDialog(inlineEntryRefusal(full, accounts) !== null);
    openCreate();
  };

  const handleScheduleRecurring = async (transaction: Transaction) => {
    if (transaction.linkedInvestmentTransactionId) return;
    const full = await transactionForForm(transaction);
    if (!full) return;
    setSchedulingFrom(full);
    setShowScheduleForm(true);
  };

  // "Confirm amount" on a provisional leg. No amount moves, but the row's
  // badge goes and every balance surface's provisional count changes, so the
  // page reloads through the path the register's delete takes (`loadAllData`:
  // the accounts the account widget reads, the rows, and the reload key the
  // widgets refetch on). One request per row at a time: a second click before
  // the first answers would be refused as "not provisional" and toast an
  // error over the success.
  const confirmingAmountIds = useRef<Set<string>>(new Set());
  const handleConfirmAmount = useCallback(async (transaction: Transaction) => {
    if (confirmingAmountIds.current.has(transaction.id)) return;
    confirmingAmountIds.current.add(transaction.id);
    try {
      try {
        await transactionsApi.confirmAmount(transaction.id);
      } catch (error) {
        showErrorToast(error, t('provisional.confirmFailed'));
        // The likeliest refusal is "not provisional": the leg was confirmed
        // elsewhere (another tab, an import, an undo or redo). Reload so the
        // row shows the server's state rather than offering the same refused
        // action again.
        await loadAllData();
        return;
      }
      toast.success(t('provisional.confirmed'));
      // The row is confirmed now, whatever the reload does: a reload that
      // fails must not leave the badge and an action the server would refuse.
      setTransactions((prev) =>
        prev.map((tx) => (tx.id === transaction.id ? { ...tx, amountIsProvisional: false } : tx)),
      );
      await loadAllData();
    } finally {
      confirmingAmountIds.current.delete(transaction.id);
    }
  }, [loadAllData, t]);

  // Add warranty, or a linked warranty, from inside the edit window leaves the
  // page, so it goes through the window's own close: a dirty form asks first
  // (Save, Discard or keep editing) and the navigation waits on the answer. It
  // also waits for the closed Modal's history entry to be popped, which would
  // otherwise undo the push; a fixed delay lost that race on a slow render. A
  // bare link in the window is undone the same way, which is why the
  // Warranties line hands its links here too.
  const pendingFormNavigation = useRef<string | null>(null);
  const navigateAfterFormCloses = (href: string) => {
    afterModalHistoryPop(() => router.push(href));
  };

  const navigateFromForm = (href: string) => {
    if (modalProps.onBeforeClose() === false) {
      pendingFormNavigation.current = href;
      return;
    }
    handleClose();
    navigateAfterFormCloses(href);
  };

  const handleAddWarrantyFromForm = (transaction: Transaction) => {
    navigateFromForm(`/warranties?new=1&transactionId=${transaction.id}`);
  };

  // A new transaction's Add arrives once the form has saved it, so there is
  // nothing unsaved to ask about, and no register to refresh behind a page
  // that is about to be left: close and go on to the warranty.
  const handleAddWarrantyAfterCreate = (created: Transaction) => {
    handleClose();
    navigateAfterFormCloses(`/warranties?new=1&transactionId=${created.id}`);
  };

  const handleOpenWarrantyFromForm = (warrantyId: string) => {
    navigateFromForm(`/warranties/${warrantyId}`);
  };

  // "Split With People": the page that offers creating an entry or linking one.
  // The row may be another than the one a docked form or entry line holds, so
  // leaving asks about unsaved changes first, as New and Edit do.
  const handleShareExpense = (transaction: Transaction) =>
    whenEntryFormFree(() => router.push(shareTransactionHref(transaction.id)));

  /** The navigation a dirty form's dialog was holding, now that it may go. */
  const releaseFormNavigation = () => {
    const href = pendingFormNavigation.current;
    pendingFormNavigation.current = null;
    if (href !== null) navigateAfterFormCloses(href);
  };

  const handleScheduleFormSuccess = () => {
    setSchedulingFrom(undefined);
    setShowScheduleForm(false);
    toast.success(t('page.toasts.scheduledCreated'));
  };

  const handleScheduleFormClose = () => {
    setSchedulingFrom(undefined);
    setShowScheduleForm(false);
  };


  const handleClose = () => {
    pendingFormNavigation.current = null;
    pendingDockedAction.current = null;
    setDuplicatingFrom(undefined);
    setFormDraft(null);
    setEntryInDialog(false);
    close();
    // A docked form stays on screen, so Cancel has to start a fresh entry
    // rather than leave the one it cancelled showing.
    setFormKey(prev => prev + 1);
  };

  const handleFormSuccess = () => {
    setDuplicatingFrom(undefined);
    setFormDraft(null);
    setEntryInDialog(false);
    close();
    setFormKey(prev => prev + 1);
    loadData();
    // Save from the unsaved-changes dialog: the edits are kept, and the
    // navigation that asked for the close goes ahead.
    releaseFormNavigation();
    releaseDockedAction();
  };

  // The inline line's More: the entry moves to the dialog, which holds
  // everything. A new entry carries what was typed; an edit is saved or
  // discarded first (it is on screen in the register as its stored row once
  // the line closes) and opens afresh.
  const handleInlineMore = (draft?: TransactionFormDraft) => {
    const editing = editingTransaction;
    if (!editing) {
      // A duplicate's line hands over what it now holds; the row it copied
      // would seed the dialog afresh and lose the line's edits.
      if (draft) {
        setDuplicatingFrom(undefined);
        setFormDraft((prev) => ({ seq: (prev?.seq ?? 0) + 1, draft }));
      }
      setEntryInDialog(true);
      return;
    }
    whenEntryFormFree(() => {
      void (async () => {
        const full = await transactionForForm(editing);
        if (!full) return;
        setEntryInDialog(true);
        openEdit({ ...full, warrantyCount: editing.warrantyCount });
      })();
    });
  };

  // Paging takes an inline edit's row off the register, so the line closes
  // first, asking when it holds unsaved changes. A new entry's line stays.
  const handlePageChange = (page: number) => {
    if (!(inlineForm && editingTransaction)) {
      filters.goToPage(page);
      return;
    }
    whenEntryFormFree(() => {
      handleClose();
      filters.goToPage(page);
    });
  };

  // "Create & New" keeps the window open and the form resets itself, so the
  // page only refreshes the register behind it. Deliberately no state change
  // here: `duplicatingFrom` and `formKey` both feed the form's key, and
  // touching either would remount the form the user is still typing in.
  const handleCreateAndNew = () => {
    loadData();
  };

  // A payee name in a row opens that payee's page. Editing the payee lives
  // there (and on the payee info widget's pencil), so the row's primary click
  // goes to the fuller view rather than straight into a form.
  const handlePayeeView = (payeeId: string) => {
    router.push(`/payees/${payeeId}`);
  };

  const handlePayeeClick = async (payeeId: string) => {
    try {
      const payee = await payeesApi.getById(payeeId);
      setEditingPayee(payee);
      setShowPayeeForm(true);
    } catch (error) {
      showErrorToast(error, t('toasts.loadPayeeFailed'));
      logger.error(error);
    }
  };

  const handlePayeeFormSubmit = async (data: any) => {
    if (!editingPayee) return;
    try {
      const cleanedData = {
        ...data,
        defaultCategoryId: data.defaultCategoryId || null,
        notes: data.notes || null,
      };
      const updated = await payeesApi.update(editingPayee.id, cleanedData);
      toast.success(t('toasts.payeeUpdated'));
      setShowPayeeForm(false);
      setEditingPayee(undefined);
      setPayees(prev => prev.map(p => p.id === updated.id ? updated : p));
    } catch (error) {
      // The form shows a taken abbreviation on its own field.
      if (isPayeeAbbreviationTaken(error)) throw error;
      showErrorToast(error, t('toasts.payeeUpdateFailed'));
    }
  };

  const handlePayeeFormCancel = () => {
    setShowPayeeForm(false);
    setEditingPayee(undefined);
  };

  const handleCategoryFormSubmit = async (data: any) => {
    if (!categoryModal.editingItem) return;
    try {
      const cleanedData = {
        ...data,
        parentId: data.parentId || null,
        description: data.description || null,
        icon: data.icon || null,
        color: data.color || null,
      };
      await categoriesApi.update(categoryModal.editingItem.id, cleanedData);
      toast.success(t('toasts.categoryUpdated'));
      categoryModal.close();
      // Refetch rather than patch: effectiveColor is computed server-side
      // and a parent change can affect other rows' inherited colors.
      const refreshed = await categoriesApi.getAll().catch(() => null);
      if (refreshed) setCategories(refreshed);
    } catch (error) {
      showErrorToast(error, t('toasts.categoryUpdateFailed'));
      throw error;
    }
  };

  const handleTransactionUpdate = useCallback((updatedTransaction: Transaction) => {
    setTransactions(prev =>
      prev.map(tx => tx.id === updatedTransaction.id
        ? {
            ...updatedTransaction,
            // Enrichment fields the single-transaction endpoints do not return.
            linkedInvestmentTransactionId: updatedTransaction.linkedInvestmentTransactionId ?? tx.linkedInvestmentTransactionId,
            attachmentCount: updatedTransaction.attachmentCount ?? tx.attachmentCount,
            warrantyCount: updatedTransaction.warrantyCount ?? tx.warrantyCount,
          }
        : tx
      )
    );
  }, []);

  // The filters a select-all bulk command sends: the register's own list
  // filters (`calendarFilters`) plus its date range, so the rows it changes
  // are the rows the register shows and counts.
  const bulkUpdateFilters = useMemo(
    (): BulkUpdateFilters =>
      bulkSelectionFilters(calendarFilters, filters.filterStartDate, filters.filterEndDate),
    [calendarFilters, filters.filterStartDate, filters.filterEndDate],
  );

  // The currency decimals registry's version: a coin's places (and so its
  // money precision) come from `GET /currencies`, which can answer after the
  // series, so the figures read from it below list this as a dep.
  const registryVersion = useCurrencyDecimalsVersion();

  // Derive chart currency, aggregated per-date balances, and latest per-account balances
  // Explicitly chosen accounts are drawn even at a zero balance.
  const showZeroBalances = filters.filterAccountIds.length > 0;
  const { chartBalances, chartCurrency, accountBalances, accountCount } = useMemo(() => {
    if (dailyBalances.length === 0) {
      return {
        chartBalances: [] as Array<{ date: string; balance: number }>,
        chartCurrency: defaultCurrency,
        accountBalances: [] as Array<{ accountId: string; accountName: string; balance: number }>,
        accountCount: 0,
      };
    }

    const currencies = new Set(dailyBalances.map((r) => r.currencyCode));
    const isSingleCurrency = currencies.size === 1;
    const displayCurrency = isSingleCurrency
      ? [...currencies][0]
      : (dailyBalances[0].convertedCurrency ?? defaultCurrency);
    // Unconverted, the one currency's money precision (a coin's eight);
    // converted into the reporting currency, the fiat four.
    const chartMoneyDecimals = isSingleCurrency
      ? moneyDecimalsForCurrency(displayCurrency)
      : FIAT_MONEY_DECIMALS;

    // A day whose total needs a rate we do not have has an unknown balance, not a
    // smaller one. `null` marks the gap so the line breaks there rather than
    // drawing a straight segment through it (`connectNulls={false}`).
    const byDate = new Map<string, number | null>();
    const latestByAccount = new Map<string, { date: string; balance: number; convertedBalance: number | null }>();
    for (const row of dailyBalances) {
      // Several currencies are summed in the server's conversion at each day's
      // own rate; today's rate would redraw every past day (issue #2106).
      const amount = isSingleCurrency ? row.balance : (row.convertedBalance ?? null);
      const running = byDate.get(row.date);
      byDate.set(
        row.date,
        amount === null || running === null
          ? null
          : roundMoney((running ?? 0) + amount, chartMoneyDecimals),
      );

      const existing = latestByAccount.get(row.accountId);
      if (!existing || existing.date < row.date) {
        latestByAccount.set(row.accountId, {
          date: row.date,
          balance: row.balance,
          convertedBalance: row.convertedBalance ?? null,
        });
      }
    }

    const aggregated = [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, balance]) => ({ date, balance }));

    const accountNameById = new Map(accounts.map((a) => [a.id, a.name]));
    const perAccount = [...latestByAccount.entries()]
      .map(([accountId, info]) => ({
        accountId,
        accountName: accountNameById.get(accountId) ?? t('unknownAccount'),
        balance: isSingleCurrency ? info.balance : info.convertedBalance,
      }))
      // An unconvertible balance cannot be drawn as a bar, so it is left out
      // rather than shown at an arbitrary length.
      .filter((a): a is typeof a & { balance: number } => a.balance !== null)
      // Hide zero-balance accounts so a scope of many emptied (often closed)
      // accounts does not crowd the chart. Accounts the reader picked in the
      // Accounts filter are kept: a paid-off card at zero is the answer they
      // asked for (issue #3099). Compared at the money precision the balance
      // is stored at, so a coin wallet holding 2,500 satoshis is not hidden
      // as zero.
      .filter((a) => showZeroBalances || roundMoney(a.balance, chartMoneyDecimals) !== 0)
      .sort((a, b) => b.balance - a.balance);

    return { chartBalances: aggregated, chartCurrency: displayCurrency, accountBalances: perAccount, accountCount: latestByAccount.size };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry version re-runs the read
  }, [dailyBalances, accounts, defaultCurrency, registryVersion, showZeroBalances]);

  // The Balance History line: the recorded balances, or, for one account over
  // a range that runs past today, those through today and the server's
  // forecast after it (issue #3131).
  const balanceHistorySeries = useMemo(
    () =>
      balanceForecast === null
        ? chartBalances
        : spliceRegisterForecast(
            chartBalances,
            balanceForecast,
            financialToday,
            filters.filterStartDate,
            filters.filterEndDate,
          ),
    [chartBalances, balanceForecast, financialToday, filters.filterStartDate, filters.filterEndDate],
  );
  // The overdue occurrences the forecast applies on its first projected day,
  // marked so that day's drop has a cause, as on the account detail page.
  const forecastMarkers = useOverdueForecastMarkers(balanceForecast ?? EMPTY_BALANCE_FORECAST_STATE);

  // Label appended to the Monthly Totals download filename so it reflects
  // which category/payee/tag/search the chart is scoped to. When a full list
  // of names would push the filename past MAX_FILENAME_LENGTH we collapse
  // any multi-selection into a "multiple X" descriptor while keeping single
  // selections as-is, so a user with one specific category plus many payees
  // still sees the category name in the filename.
  const monthlyTotalsFilterLabel = useMemo(() => {
    const MAX_FILENAME_LENGTH = 100;
    const FILENAME_PREFIX = 'Monthly Totals - ';

    const cats = filters.selectedCategories.map((c) => c.name);
    const pays = filters.selectedPayees.map((p) => p.name);
    const tgs = filters.selectedTags.map((t) => t.name);
    const search = filters.filterSearch ? [`"${filters.filterSearch}"`] : [];

    if (cats.length + pays.length + tgs.length + search.length === 0) return undefined;

    const preferred = [...cats, ...pays, ...tgs, ...search].join(', ');
    if ((FILENAME_PREFIX + preferred).length <= MAX_FILENAME_LENGTH) return preferred;

    const compactParts: string[] = [];
    if (cats.length === 1) compactParts.push(cats[0]);
    else if (cats.length > 1) compactParts.push('multiple categories');
    if (pays.length === 1) compactParts.push(pays[0]);
    else if (pays.length > 1) compactParts.push('multiple payees');
    if (tgs.length === 1) compactParts.push(tgs[0]);
    else if (tgs.length > 1) compactParts.push('multiple tags');
    if (search.length) compactParts.push(search[0]);
    return compactParts.join(', ');
  }, [filters.selectedCategories, filters.selectedPayees, filters.selectedTags, filters.filterSearch]);

  // Name of the single account behind the Balance History chart, used as the
  // download filename suffix. Falls back to the accounts list when there are
  // no chart rows yet but the user has narrowed down to one account.
  const balanceHistoryAccountName = useMemo(() => {
    if (accountBalances.length === 1) return accountBalances[0].accountName;
    if (filters.filterAccountIds.length === 1) {
      const id = filters.filterAccountIds[0];
      return accounts.find((a) => a.id === id)?.name;
    }
    return undefined;
  }, [accountBalances, filters.filterAccountIds, accounts]);

  // When the list is narrowed to exactly one account, surface that account so
  // its info widget can render beside the Account Balance chart.
  const singleFilteredAccount = useMemo(() => {
    if (filters.filterAccountIds.length !== 1) return undefined;
    const id = filters.filterAccountIds[0];
    return (
      filters.selectedAccounts.find((a) => a.id === id) ??
      accounts.find((a) => a.id === id)
    );
  }, [filters.filterAccountIds, filters.selectedAccounts, accounts]);

  // The scheduled occurrences the forecast applied, drawn in the register as
  // projected rows (issue #3131). Only where the chart projects them (one
  // account, a range past today) and the register is the account's plain
  // ledger in date order: a category, payee, tag, search, amount or status
  // filter narrows the rows to a subset no projection describes, and a
  // running balance is only drawn in date order.
  const isRegisterNarrowed = useMemo(() => registerNarrowed(calendarFilters), [calendarFilters]);
  const scheduledOccurrences = useMemo(
    () =>
      balanceForecast &&
      singleFilteredAccount &&
      balanceForecastAccountId === singleFilteredAccount.id &&
      !isRegisterNarrowed &&
      isSortedByDate(rowsSort)
        ? balanceForecast.occurrences
        : [],
    [balanceForecast, balanceForecastAccountId, singleFilteredAccount, isRegisterNarrowed, rowsSort],
  );
  const scheduledRows = useMemo<ScheduledRegisterRow[]>(() => {
    if (scheduledOccurrences.length === 0 || !singleFilteredAccount) return [];
    const schedulesById = new Map(scheduledTransactions.map((st) => [st.id, st]));
    const categoryById = new Map(categories.map((category) => [category.id, category]));
    return scheduledOccurrencesOnPage(
      scheduledOccurrences,
      transactions,
      rowsSort.direction,
      (pagination?.page ?? filters.currentPage) <= 1,
      nextPageFirstDate,
      filters.filterStartDate,
      filters.filterEndDate,
    )
      // In time order by the day each falls on; the forecast's own order is
      // by the day it was applied, which moves an overdue one to tomorrow.
      .sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate))
      .map((occurrence) =>
        toScheduledRegisterRow(
          occurrence,
          schedulesById.get(occurrence.scheduledTransactionId) ?? null,
          singleFilteredAccount,
          categoryById,
        ),
      );
  }, [scheduledOccurrences, singleFilteredAccount, scheduledTransactions, categories, transactions, rowsSort.direction, pagination, filters.currentPage, nextPageFirstDate, filters.filterStartDate, filters.filterEndDate]);
  const [scheduledRowTarget, setScheduledRowTarget] = useState<ScheduledRegisterRow | null>(null);
  // The open row with its schedule read from the current list, so a retried
  // list reaches a dialog that opened while it was missing.
  const scheduledRowTargetWithSchedule = useMemo(() => {
    if (!scheduledRowTarget || scheduledRowTarget.schedule) return scheduledRowTarget;
    const schedule = scheduledTransactions.find(
      (st) => st.id === scheduledRowTarget.occurrence.scheduledTransactionId,
    );
    return schedule ? { ...scheduledRowTarget, schedule } : scheduledRowTarget;
  }, [scheduledRowTarget, scheduledTransactions]);
  const retryScheduledTransactions = useCallback(async () => {
    try {
      const data = await scheduledTransactionsApi.getAll();
      setScheduledTransactions(data);
      setSchedulesUnavailable(false);
    } catch (error) {
      logger.error('Failed to load scheduled transactions:', error);
    }
  }, []);

  // Selecting from the widget's caret is the same command as picking one
  // account in the Accounts filter, never `handleAccountFilterClick`, which
  // resets the Show Accounts toggle to All.
  const { handleArrayFilterChange, setFilterAccountIds, sankeyFlow, setSankeyFlow } = filters;
  const handleWidgetAccountSwitch = useCallback(
    (accountId: string) => {
      // A Sankey node lists only its report's accounts: another one shows nothing.
      if (sankeyFlow && !sankeyFlow.accountIds.includes(accountId)) setSankeyFlow(undefined);
      handleArrayFilterChange(setFilterAccountIds, [accountId]);
    },
    [handleArrayFilterChange, setFilterAccountIds, sankeyFlow, setSankeyFlow],
  );

  // Below `xl`, once the page title scrolls behind the app header, the header
  // reads "Transactions - <account>" and offers the widget's own switcher, so
  // the account can be changed without scrolling back up.
  const headerSwitcherItems = useAccountSwitcherItems(
    filters.filteredAccounts,
    singleFilteredAccount?.id,
  );
  const collapsedSwitcher = useMemo<CollapsedHeaderSwitcher | undefined>(
    () =>
      singleFilteredAccount
        ? {
            currentId: singleFilteredAccount.id,
            items: headerSwitcherItems,
            onSelect: handleWidgetAccountSwitch,
            triggerLabel: ta('header.switchAccount'),
            filterPlaceholder: ta('header.switchPlaceholder'),
            noMatchesLabel: ta('header.switchNoMatches'),
            tall: true,
          }
        : undefined,
    [singleFilteredAccount, headerSwitcherItems, handleWidgetAccountSwitch, ta],
  );

  // The accounts list is fetched once per page load, so account.currentBalance
  // goes stale as transactions are added or edited. The daily-balance series is
  // refetched alongside the transactions, so the widget's balance is derived
  // from it — the exact figure the Balance History chart shows as "Current".
  // Rounded at the currency's own places, which for a coin come from the
  // currency decimals registry: `GET /currencies` can answer after the series,
  // so the registry's version is a dep and a late load recomputes the figure.
  const singleAccountCurrentBalance = useMemo(
    () =>
      computeBalanceSummary(chartBalances, getDecimalPlacesForCurrency(chartCurrency), financialToday)
        ?.currentBalance,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry version re-runs the read
    [chartBalances, chartCurrency, registryVersion, financialToday],
  );

  // When the list is narrowed to exactly one payee/category, surface it so
  // its info widget can render beside the chart. Deriving from the loaded
  // lists means the widget refreshes after an edit (the submit handlers
  // patch those lists). The category pseudo-filters aren't real entities,
  // so they render no widget.
  const singleFilteredPayee = useMemo(() => {
    // One payee HIDDEN is every other payee, not one to describe.
    if (filters.filterPayeeExclude || filters.filterPayeeIds.length !== 1) return undefined;
    const id = filters.filterPayeeIds[0];
    return payees.find((p) => p.id === id);
  }, [filters.filterPayeeIds, filters.filterPayeeExclude, payees]);

  const singleFilteredCategory = useMemo(() => {
    if (filters.filterCategoryIds.length !== 1) return undefined;
    const id = filters.filterCategoryIds[0];
    if (isSpecialCategoryFilterId(id)) return undefined;
    return categories.find((c) => c.id === id);
  }, [filters.filterCategoryIds, categories]);

  // The active page filters each widget forwards to its queries, minus the
  // widget's own entity id (each widget injects that itself).
  const widgetFilterParams = useMemo<WidgetFilterParams>(() => ({
    accountIds: accountIdsForQuery,
    startDate: filters.filterStartDate || undefined,
    endDate: filters.filterEndDate || undefined,
    tagIds: filters.filterTagIds.length > 0 ? filters.filterTagIds : undefined,
    search: filters.filterSearch || undefined,
    amountFrom: filters.filterAmountFrom ? parseFloat(filters.filterAmountFrom) : undefined,
    amountTo: filters.filterAmountTo ? parseFloat(filters.filterAmountTo) : undefined,
  }), [accountIdsForQuery, filters.filterStartDate, filters.filterEndDate, filters.filterTagIds, filters.filterSearch, filters.filterAmountFrom, filters.filterAmountTo]);

  // Retain the last single-filtered entity across the moment the filter
  // widens, so the widget can stay mounted and play the same slide-out
  // animation as the manual collapse instead of vanishing abruptly. Synced
  // with the "info from previous render" pattern (no setState in an effect).
  const [retainedWidget, setRetainedWidget] = useState<RetainedWidget | undefined>();
  if (singleFilteredPayee) {
    if (retainedWidget?.kind !== 'payee' || retainedWidget.payee !== singleFilteredPayee) {
      setRetainedWidget({ kind: 'payee', payee: singleFilteredPayee });
    }
  } else if (singleFilteredCategory) {
    if (retainedWidget?.kind !== 'category' || retainedWidget.category !== singleFilteredCategory) {
      setRetainedWidget({ kind: 'category', category: singleFilteredCategory });
    }
  } else if (singleFilteredAccount) {
    if (
      retainedWidget?.kind !== 'account' ||
      retainedWidget.account !== singleFilteredAccount ||
      retainedWidget.currentBalance !== singleAccountCurrentBalance
    ) {
      setRetainedWidget({
        kind: 'account',
        account: singleFilteredAccount,
        currentBalance: singleAccountCurrentBalance,
      });
    }
  }
  const widgetAccount = retainedWidget?.kind === 'account' ? retainedWidget.account : undefined;

  const widgetInstitution = useMemo(() => {
    if (!widgetAccount?.institutionId) return undefined;
    return institutions.find((i) => i.id === widgetAccount.institutionId);
  }, [widgetAccount, institutions]);

  // On a desktop, as soon as the account's name (in its widget, or in the
  // bar the widget folds into) has scrolled behind the header, a copy of the
  // bar floats at the top of the page, and slides away again when the name
  // scrolls back. Below `xl` the app header's collapsed title carries the
  // account instead.
  // Read from this render's filter, which is what `retainedWidget` is synced
  // to above, never from `retainedWidget` itself: on the render that switches
  // accounts it still holds the previous one until that sync re-renders, and
  // the `false` read there reset the watcher, so the floating bar vanished
  // after a switch made from it (#2277).
  const accountBandActive =
    singleFilteredAccount !== undefined && !singleFilteredPayee && !singleFilteredCategory;
  const [accountNameRef, accountNameScrolledAway] = useScrolledPast<HTMLHeadingElement>(
    !hasMobileTabBar && accountBandActive,
  );
  // Which copy of the name is on screen: the full widget's, unless the widget
  // is folded (or, on a desktop, folded away with the chart), then the bar's.
  const accountWidgetShown =
    accountBandActive && !accountWidgetCollapsed && !(chartCollapsed && isLgUp);
  // The floating bar's chevron opens the widget and takes the reader back up
  // to it: opening a widget that is off screen would otherwise show nothing.
  const expandFromFloatingBar = useCallback(() => {
    expandAccountInfo();
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [expandAccountInfo]);

  // The report scope of a register opened from a report bar: the bar's side
  // plus the register's row filters, read from the same `calendarFilters` the
  // list request and `bulkUpdateFilters` read.
  const reportCategoryScope = useMemo(() => {
    const { reportSide, statuses, originalCurrencyCodes, hasAttachments, tagKey, tagKeyOp, tagKeyValue } = calendarFilters;
    return reportSide ? { reportSide, statuses, originalCurrencyCodes, hasAttachments, tagKey, tagKeyOp, tagKeyValue } : undefined;
  }, [calendarFilters]);

  // The selection resets on the criteria the *user* chose, not on
  // `bulkUpdateFilters`: that object falls back to every visible account when
  // no account filter is set, so it changes the moment the accounts request
  // lands, and clearing there dropped a selection the user had already made.
  // Derived from `bulkUpdateFilters` -- with only the derived account scope
  // swapped for the user's own choice -- so the two lists cannot drift apart.
  const selectionUserFilterKey = useMemo(
    () =>
      JSON.stringify({
        ...bulkUpdateFilters,
        accountIds: filters.filterAccountIds,
        accountStatus: filters.filterAccountStatus,
        reportCategoryScope,
      }),
    [bulkUpdateFilters, filters.filterAccountIds, filters.filterAccountStatus, reportCategoryScope],
  );

  const selection = useTransactionSelection(
    transactions,
    pagination?.total ?? 0,
    bulkUpdateFilters,
    selectionUserFilterKey,
  );

  const selectionKey = JSON.stringify([selectionUserFilterKey, selection.buildSelectionPayload()]);
  // Drop the old confirmation as soon as its register selection changes.
  if (reportReview && reportReview.selectionKey !== selectionKey) setReportReview(null);

  // A bulk write that fails says so. One the client gave up waiting for is
  // not a failure the server reported: it may still finish, so the person is
  // told to look before trying again (issue #3067).
  const showBulkWriteError = (error: unknown, fallback: string) => {
    if (isRequestTimeout(error)) toast.error(t('bulk.toasts.timedOut'), { duration: 8000 });
    else showErrorToast(error, fallback);
  };

  const executeBulkUpdate = async (data: BulkUpdateData) => {
    const result = await transactionsApi.bulkUpdate(data);
    const parts = [t('bulk.toasts.updated', { count: result.updated })];
    if (result.skipped > 0) parts.push(t('bulk.toasts.skipped', { count: result.skipped }));
    const splitLinesUpdated = result.splitLinesUpdated ?? 0;
    if (splitLinesUpdated > 0) {
      parts.push(t('bulk.toasts.splitLines', { count: splitLinesUpdated }));
    }
    if (result.updated > 0) {
      toast.success(parts.join(', '));
    } else if (result.skipped > 0) {
      toast.error(parts.join(', '));
    }
    if (result.skippedReasons.length > 0) {
      // Server-localized strings; rendered verbatim.
      result.skippedReasons.forEach(reason => toast(reason, { icon: 'ℹ️', duration: 6000 }));
    }

    setShowBulkUpdate(false);
    setBulkSelectMode(false);
    selection.clearSelection();
    loadAllData();
    return result;
  };

  const handleBulkUpdate = async (updateFields: Partial<Pick<BulkUpdateData, 'payeeId' | 'payeeName' | 'categoryId' | 'description' | 'status' | 'tagIds'>>) => {
    const payload = selection.buildSelectionPayload();
    // The active category filter rides along in BOTH selection modes: split
    // lines are only recategorized when they match it, and a hand-picked
    // selection (mode "ids") must honor the filter the user was looking
    // through just like select-all-matching does.
    const categoryFilterIds =
      bulkUpdateFilters.categoryIds && bulkUpdateFilters.categoryIds.length > 0
        ? { categoryFilterIds: bulkUpdateFilters.categoryIds }
        : {};
    // So does the search: an is:transfer view lists a split by its transfer
    // line alone, and the server then leaves its category lines alone
    // (INV-REPORT-006).
    const searchFilter = bulkUpdateFilters.search?.trim()
      ? { searchFilter: bulkUpdateFilters.search }
      : {};
    // And the amount range: under a category or tag filter the register
    // shows only a split's in-range lines, and only those are recategorized.
    // The tag filter rides with it: it too draws a split by its lines.
    const amountFilter = {
      ...(bulkUpdateFilters.amountFrom !== undefined ? { amountFilterFrom: bulkUpdateFilters.amountFrom } : {}),
      ...(bulkUpdateFilters.amountTo !== undefined ? { amountFilterTo: bulkUpdateFilters.amountTo } : {}),
      ...(bulkUpdateFilters.tagIds && bulkUpdateFilters.tagIds.length > 0 ? { tagFilterIds: bulkUpdateFilters.tagIds } : {}),
    };
    // Under a budget's float, a split shows only the lines the float counts,
    // and only those lines are recategorized, in either selection mode.
    const floatFilter = filters.budgetFloat
      ? { floatFilter: budgetFloatParams(filters.budgetFloat) }
      : {};
    // Under a Sankey transfer node a split shows only the node's transfer
    // lines, and only those take a Transfer category.
    const flowFilter = filters.sankeyFlow
      ? { flowFilter: sankeyFlowFields(filters.sankeyFlow) }
      : {};
    const scope = reportCategoryScope
      ? { reportCategoryScope, filters: bulkUpdateFilters }
      : { ...categoryFilterIds, ...searchFilter, ...amountFilter, ...floatFilter, ...flowFilter };
    const data = { ...payload, ...scope, ...updateFields };
    if (reportCategoryScope && Object.keys(updateFields).some(key => key !== 'categoryId')) {
      setShowBulkUpdate(false);
      setReportReview({ action: 'update', data, selectionKey });
      return;
    }
    try {
      return await executeBulkUpdate(data);
    } catch (error) {
      // The dialog stays open with the person's choices; it must not come
      // back as though nothing had been asked (issue #3067).
      showBulkWriteError(error, t('bulk.toasts.updateFailed'));
    }
  };

  // The count a bulk confirmation asks the person to confirm: the rows the
  // command will act on, counted by the server through the write's own
  // selection. The register's total can be larger -- the bulk command never
  // touches another joint member's rows, and its uncategorized category arm
  // takes whole rows only (INV-REGISTER-002). A report scope is
  // the exception: its selection is the register's own query and its review
  // previews the postings itself.
  const countForConfirmation = async (): Promise<number | null> => {
    if (reportCategoryScope) return selection.selectionCount;
    try {
      return await transactionsApi.countBulkSelection(selection.buildSelectionPayload());
    } catch (error) {
      showErrorToast(error, t('toasts.loadFailed'));
      return null;
    }
  };

  const openBulkUpdate = async () => {
    const count = await countForConfirmation();
    if (count === null) return;
    setBulkConfirmCount(count);
    setShowBulkUpdate(true);
  };

  const openBulkDelete = async () => {
    if (reportCategoryScope) {
      const data = { ...selection.buildSelectionPayload(), filters: bulkUpdateFilters, reportCategoryScope };
      setReportReview({ action: 'delete', data, selectionKey });
      return;
    }
    const count = await countForConfirmation();
    if (count === null) return;
    setBulkConfirmCount(count);
    setShowBulkDeleteConfirm(true);
  };

  const executeBulkDelete = async (payload: BulkDeleteData) => {
    const result = await transactionsApi.bulkDelete(payload);

    if (result.deleted > 0) {
      // The record is the owner's: the route refuses an acting delegate.
      toastTransactionsDeleted(
        t('toasts.deleted', { count: result.deleted }),
        actingAsDelegate ? null : t('deleted.viewLink'),
      );
    }

    setShowBulkDeleteConfirm(false);
    setBulkSelectMode(false);
    selection.clearSelection();
    loadAllData();
  };

  const handleExport = useCallback(async () => {
    setIsExporting(true);
    try {
      // The filters the register's own request reads (`calendarFilters`, every
      // filter but the date range), so the file holds the rows the register
      // shows and a filter added there cannot be dropped here.
      const queryParams = {
        ...calendarFilters,
        startDate: filters.filterStartDate || undefined,
        endDate: filters.filterEndDate || undefined,
      };

      // One request for every filtered row: walking the paged list from here
      // took a request per page and ran a large ledger into the API's
      // throttle (issue #2198).
      const allTransactions = await transactionsApi.getAllForExport(queryParams);

      if (allTransactions.length === 0) {
        toast.error(t('toasts.noneToExport'));
        return;
      }

      const headers = ['Date', 'Account', 'Payee', 'Category', 'Description', 'Tags', 'Amount', 'Currency', 'Status'];
      const rows = allTransactions.map(tx => {
        // `tx.amount` is typed number but arrives as the decimal string the
        // API serialized ("-67.9900"), so coerce it: the Amount column holds a
        // number, the way the split branch below already produces one.
        let amount = Number(tx.amount);
        // Use the filtered split amount when only some splits match the
        // active filter, matching what the UI displays.
        // Compared exactly at the row currency's money precision (four for
        // fiat, a coin's eight).
        if (tx.isSplit && tx.splits && tx.splits.length > 0) {
          const decimals = moneyDecimalsForCurrency(tx.currencyCode);
          const splitsSum = sumMoney(tx.splits.map((s) => Number(s.amount)), decimals);
          if (splitsSum !== roundMoney(amount, decimals)) {
            amount = splitsSum;
          }
        }

        // A transfer's counterpart account is what the Category column has to
        // say -- the register shows it as an arrow chip, and the export used to
        // leave the cell empty (or, on a split line, call it "Uncategorized",
        // which it is not). Each line is labelled from its own amount, so the
        // two legs of one transfer read "To" and "From" respectively.
        const transferName = tx.linkedTransaction?.account?.name;
        // "Parent: Child", as the register shows it; the joined row carries
        // only the category's own name.
        const categoryLabel = (c?: { id: string; name: string } | null) =>
          c ? (filters.categoryLabelMap.get(c.id) ?? c.name) : undefined;
        const categoryCell = tx.isSplit && tx.splits
          ? tx.splits
              .map(s =>
                s.transferAccount
                  ? transferCsvLabel(s.transferAccount.name, s.amount)
                  : categoryLabel(s.category) || 'Uncategorized',
              )
              .join('; ')
          : tx.isTransfer && transferName
            // A transfer can also carry a spending category, which the register
            // shows beside the arrow; keep both rather than dropping one.
            ? [categoryLabel(tx.category), transferCsvLabel(transferName, tx.amount)]
                .filter(Boolean)
                .join('; ')
            : (categoryLabel(tx.category) ?? '');

        return [
          tx.transactionDate,
          tx.account?.name ?? '',
          // Blank-payee transfer legs export the same "Transfer to <account>"
          // text the register resolves at render time (issue #1214).
          tx.payee?.name ?? tx.payeeName ?? transferPayeeCsvLabel(tx) ?? '',
          categoryCell,
          tx.description ?? '',
          tx.tags?.map(t => t.name).join('; ') ?? '',
          amount,
          tx.currencyCode ?? '',
          tx.status,
        ];
      });

      const now = new Date();
      const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const timePart = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const filename = `Monize_Transactions_${datePart}_${timePart}.csv`;

      exportToCsv(filename, headers, rows);
      toast.success(t('toasts.exported', { count: allTransactions.length }));
    } catch (error) {
      showErrorToast(error, t('toasts.exportFailed'));
      logger.error(error);
    } finally {
      setIsExporting(false);
    }
  }, [calendarFilters, filters.filterStartDate, filters.filterEndDate, filters.categoryLabelMap, t]);

  // One transaction form, drawn in the dialog, docked beside the register or,
  // as Money's entry line, in the register.
  const renderTransactionForm = (inlineColumns?: MoneyInlineColumns) => (
    <TransactionForm
      layout={inlineColumns ? 'money-inline' : moneyFormLayout ? 'money' : undefined}
      inlineColumns={inlineColumns}
      onMore={inlineColumns ? handleInlineMore : undefined}
      onDismiss={inlineColumns ? () => whenEntryFormFree(handleClose) : undefined}
      key={`${editingTransaction?.id || 'new'}-${duplicatingFrom?.id || ''}-${formAccountIds.join(',')}-${createOnDate || ''}-${createForPayee?.id || ''}-${formDraft?.seq ?? ''}-${formKey}`}
      transaction={editingTransaction}
      duplicateFrom={duplicatingFrom}
      defaultDate={createOnDate}
      defaultPayee={createForPayee ?? undefined}
      draft={editingTransaction || duplicatingFrom ? undefined : formDraft?.draft}
      defaultAccountId={formAccountIds.length === 1 ? formAccountIds[0] : undefined}
      defaultCategoryId={(() => {
        if (formAccountIds.length !== 1) return undefined;
        const account = accounts.find(a => a.id === formAccountIds[0]);
        return account?.accountType === 'ASSET' ? (account.assetCategoryId || undefined) : undefined;
      })()}
      onSuccess={handleFormSuccess}
      onCreateAndNew={handleCreateAndNew}
      onCancel={handleClose}
      onDirtyChange={noteEntryDirty}
      submitRef={formSubmitRef}
      onAddWarranty={actingAsDelegate ? undefined : handleAddWarrantyFromForm}
      onAddWarrantyAfterCreate={actingAsDelegate ? undefined : handleAddWarrantyAfterCreate}
      onOpenWarranty={handleOpenWarrantyFromForm}
      onWarrantyLinked={() => void loadData()}
      onDeliveriesChanged={() => void loadData()}
      onOpenSharedExpense={navigateFromForm}
    />
  );
  const transactionForm = renderTransactionForm();

  return (
    <PageLayout>
      <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
        <PageHeader
          title={t('page.title')}
          subtitle={t('page.subtitle')}
          help='transactions'
          // Narrowed to one account, the account's own bar pins instead.
          floatingBar={!accountBandActive}
          collapsedContext={singleFilteredAccount?.name}
          collapsedSwitcher={collapsedSwitcher}
          // The way back to the report this visit was drilled into from,
          // left of Quick Add and drawn at every width (issue #3061).
          actions={hasReportOrigin ? <BackToReportButton /> : undefined}
          // Quick Add sits beside New Transaction in the slot drawn only from
          // `xl` up: below it the tab bar's + already opens Quick Add, and a
          // phone keeps no full-width row for either. Not offered to an
          // acting delegate.
          primaryAction={
            <>
              {!actingAsDelegate && (
                <Button
                  variant="outline"
                  {...tourAnchor(TOUR_ANCHORS.quickAddButton)}
                  onClick={() => openQuickAdd()}
                >
                  {t('quickAdd.button')}
                </Button>
              )}
              <Button
                {...tourAnchor(TOUR_ANCHORS.transactionsNewButton)}
                onClick={handleCreateNew}
              >
                {t('page.newButton')}
              </Button>
            </>
          }
        />
        {(() => {
          // The account's widget and the slim bar it folds into. The bar
          // replaces the widget wherever the widget is folded, and on a
          // desktop also wherever the chart is, since the widget's height is
          // the chart's.
          const accountWidget =
            retainedWidget?.kind === 'account' ? (
              <AccountInfoWidget
                account={retainedWidget.account}
                currentBalance={retainedWidget.currentBalance}
                institution={widgetInstitution}
                scheduledTransactions={scheduledTransactions}
                refreshKey={reloadKey}
                // The caret offers exactly what the Accounts filter
                // offers (its status-narrowed list) and changes the
                // filter the way the filter's own control does, so the
                // Show Accounts toggle and every other filter survive
                // the switch.
                switchableAccounts={filters.filteredAccounts}
                onSwitchAccount={handleWidgetAccountSwitch}
                nameRef={accountWidgetShown ? accountNameRef : undefined}
                onEdit={() => accountModal.openEdit(retainedWidget.account)}
                onCollapse={() => setAccountWidgetCollapsed(true)}
              />
            ) : null;
          const accountBar =
            retainedWidget?.kind === 'account' && retainedWidget.account === singleFilteredAccount ? (
              <AccountInfoBar
                account={retainedWidget.account}
                currentBalance={retainedWidget.currentBalance}
                institution={widgetInstitution}
                switchableAccounts={filters.filteredAccounts}
                onSwitchAccount={handleWidgetAccountSwitch}
                nameRef={accountWidgetShown ? undefined : accountNameRef}
                onEdit={() => accountModal.openEdit(retainedWidget.account)}
                onExpand={expandAccountInfo}
              />
            ) : null;

          const strip = <CollapsedChartStrip onExpand={expandChart} />;
          // Payee and category widgets fold with the chart. The account's
          // stays on screen (in full on a phone while it is open, as its bar
          // on a desktop), so a folded chart still draws the band below with
          // the strip in the chart's place.
          if (chartCollapsed && retainedWidget?.kind !== 'account') return strip;
          const chartKind =
            filters.reportSide || filters.budgetFloat || filters.sankeyFlow || filters.filterCategoryIds.length > 0 || filters.filterPayeeIds.length > 0 || filters.filterTagIds.length > 0 || filters.filterSearch.length > 0
              ? 'monthlyTotals'
              : accountBalances.length > 1
                ? 'accountBalances'
                // Multiple accounts in scope but every one has a zero balance
                // (e.g. only closed accounts that were emptied before closing): the
                // bar chart hides zero balances and a summed line reads as a
                // meaningless flat line, so show a banner instead.
                : accountCount > 1 && accountBalances.length === 0
                  ? 'zeroBalances'
                  : 'balanceHistory';
          // Keyed by kind so swapping chart types remounts the card and plays
          // the fade-in, instead of one chart popping into the other.
          const chart = (
            <div key={chartKind} className="animate-chart-in motion-reduce:animate-none">
              {chartKind === 'monthlyTotals' ? (
                <CategoryPayeeBarChart
                  data={monthlyTotals}
                  isLoading={isLoading}
                  filterLabel={monthlyTotalsFilterLabel}
                  onCollapse={collapseChart}
                  onMonthClick={(startDate, endDate) => {
                    isFilterChangeRef.current = true;
                    filters.setFilterStartDate(startDate);
                    filters.setFilterEndDate(endDate);
                    filters.setFilterTimePeriod('custom');
                  }}
                />
              ) : chartKind === 'accountBalances' ? (
                <AccountBalancesBarChart
                  data={accountBalances}
                  isLoading={isLoading}
                  currencyCode={chartCurrency}
                  onAccountClick={filters.handleAccountFilterClick}
                  onCollapse={collapseChart}
                />
              ) : chartKind === 'zeroBalances' ? (
                isLoading ? (
                  <ChartLoadingPlaceholder />
                ) : (
                  <div
                    data-testid="chart-zero-balances"
                    className={`${CARD_CLASS} relative p-3 sm:p-6 mb-6 min-h-[420px] flex items-center justify-center`}
                  >
                    <div className="absolute top-3 right-3 sm:top-6 sm:right-6">
                      <ChartCollapseButton onCollapse={collapseChart} />
                    </div>
                    <p className="text-gray-500 dark:text-gray-400 text-center max-w-md">
                      {t('charts.zeroBalances.message')}
                    </p>
                  </div>
                )
              ) : (
                <>
                  {/* The recorded line still draws; only the projection is
                      missing, so the panel says which schedule stopped it, or
                      that it could not be loaded. */}
                  {!isLoading && balanceForecast && (balanceForecast.withheld || balanceForecast.unavailable) && (
                    <div className="mb-3">
                      <BalanceForecastUnavailable
                        gaps={balanceForecast.gaps}
                        reason={balanceForecast.unavailable ? 'requestFailed' : 'withheld'}
                      />
                    </div>
                  )}
                  <BalanceHistoryChart
                    data={balanceHistorySeries}
                    isLoading={isLoading}
                    currencyCode={chartCurrency}
                    accountName={balanceHistoryAccountName}
                    // Only when narrowed to a single liability account is a
                    // negative balance expected; an aggregate of accounts is not.
                    isLiability={isLiabilityAccountType(singleFilteredAccount?.accountType)}
                    markers={forecastMarkers}
                    onCollapse={collapseChart}
                  />
                </>
              )}
            </div>
          );

          // Filtered to a single payee/category/account: show its info
          // widget (25%) to the left of the chart (75%). Stacks vertically
          // on narrow screens. The widget can be collapsed (persisted per
          // kind) so the chart uses full width.
          if (retainedWidget) {
            const kind = retainedWidget.kind;
            const activeMatches =
              kind === 'payee'
                ? retainedWidget.payee === singleFilteredPayee
                : kind === 'category'
                  ? retainedWidget.category === singleFilteredCategory
                  : retainedWidget.account === singleFilteredAccount;
            const collapsed =
              kind === 'payee'
                ? payeeWidgetCollapsed
                : kind === 'category'
                  ? categoryWidgetCollapsed
                  : accountWidgetCollapsed;
            const setCollapsed =
              kind === 'payee'
                ? setPayeeWidgetCollapsed
                : kind === 'category'
                  ? setCategoryWidgetCollapsed
                  : setAccountWidgetCollapsed;
            // The account's folded widget is its bar, which carries its own
            // expand chevron; the payee and category widgets leave this link.
            const showLabel =
              kind === 'payee' ? t('payeeWidget.show') : t('categoryWidget.show');
            // The widget animates between expanded and collapsed rather than
            // mounting/unmounting, so both the chevron toggle and widening the
            // filter past one entity slide it out of view: its column
            // collapses width (desktop) or height (mobile) and fades, while
            // the chart flexes to fill the reclaimed space.
            // On a desktop the full account widget only sits beside the chart,
            // so a folded chart folds it into its bar as well. The widget
            // stays mounted either way, in the same place in the tree, so no
            // fold remounts it and refetches what it shows.
            const chartHidesWidget = chartCollapsed && isLgUp;
            const widgetVisible = activeMatches && !collapsed && !chartHidesWidget;
            const showAccountBar =
              kind === 'account' && activeMatches && (collapsed || chartHidesWidget);
            return (
              <>
              <div className="flex flex-col lg:flex-row lg:items-stretch">
                <div
                  aria-hidden={!widgetVisible}
                  inert={!widgetVisible}
                  className={`flex-shrink-0 lg:relative overflow-hidden transition-all duration-300 ease-in-out motion-reduce:transition-none ${
                    widgetVisible
                      ? 'max-h-[1000px] lg:max-h-none lg:w-1/4 lg:mr-6 opacity-100 lg:translate-x-0'
                      : 'max-h-0 lg:max-h-none lg:w-0 lg:mr-0 opacity-0 lg:-translate-x-6 pointer-events-none'
                  }`}
                >
                  {retainedWidget.kind === 'payee' ? (
                    <PayeeInfoWidget
                      payee={retainedWidget.payee}
                      categories={categories}
                      scheduledTransactions={scheduledTransactions}
                      filterParams={widgetFilterParams}
                      refreshKey={reloadKey}
                      onEdit={() => handlePayeeClick(retainedWidget.payee.id)}
                      onCollapse={() => setPayeeWidgetCollapsed(true)}
                      onCategoryClick={filters.handleCategoryClick}
                    />
                  ) : retainedWidget.kind === 'category' ? (
                    <CategoryInfoWidget
                      category={retainedWidget.category}
                      categories={categories}
                      scheduledTransactions={scheduledTransactions}
                      monthlyTotals={monthlyTotals}
                      filterParams={widgetFilterParams}
                      refreshKey={reloadKey}
                      onEdit={() => categoryModal.openEdit(retainedWidget.category)}
                      onCollapse={() => setCategoryWidgetCollapsed(true)}
                      onSubcategoryClick={filters.handleCategoryClick}
                      onPayeeClick={filters.handlePayeeFilterClick}
                    />
                  ) : (
                    accountWidget
                  )}
                </div>
                <div className="lg:flex-1 min-w-0">
                  {showAccountBar && accountBar}
                  {collapsed && activeMatches && kind !== 'account' && (
                    <button
                      type="button"
                      onClick={() => setCollapsed(false)}
                      className="mb-2 inline-flex items-center gap-1 text-sm text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <ChevronDoubleRightIcon className="h-4 w-4" />
                      {showLabel}
                    </button>
                  )}
                  {chartCollapsed ? strip : chart}
                </div>
              </div>
              {retainedWidget.kind === 'account' && activeMatches && !hasMobileTabBar && (
                <FloatingPageBar visible={accountNameScrolledAway} testId="account-info-floating">
                  <AccountInfoBar
                    floating
                    account={retainedWidget.account}
                    currentBalance={retainedWidget.currentBalance}
                    institution={widgetInstitution}
                    switchableAccounts={filters.filteredAccounts}
                    onSwitchAccount={handleWidgetAccountSwitch}
                    onEdit={() => accountModal.openEdit(retainedWidget.account)}
                    onExpand={expandFromFloatingBar}
                    trailing={<FloatingAddButton />}
                  />
                </FloatingPageBar>
              )}
              </>
            );
          }
          return chart;
        })()}

        {/* Account Edit Modal (shared with the Accounts page) */}
        <AccountFormModal formModal={accountModal} onSaved={loadAllData} />

        {/* Category Edit Modal (same form as the Categories page) */}
        <Modal isOpen={categoryModal.showForm} onClose={categoryModal.close} {...categoryModal.modalProps} maxWidth="5xl" className="p-6" title={t('page.editModal.editCategoryTitle')}>
          <CategoryForm
            category={categoryModal.editingItem}
            categories={categories}
            onSubmit={handleCategoryFormSubmit}
            onCancel={categoryModal.close}
            onDirtyChange={categoryModal.setFormDirty}
            submitRef={categoryModal.formSubmitRef}
          />
        </Modal>
        <UnsavedChangesDialog {...categoryModal.unsavedChangesDialog} />

        {/* Form Modal */}
        <Modal isOpen={showForm && !dockForm && !inlineForm} onClose={handleClose} {...modalProps} {...transactionModalProps} title={editingTransaction ? t('page.editModal.editTitle') : duplicatingFrom ? t('page.editModal.duplicateTitle') : t('page.editModal.newTitle')}>
          {dockForm || inlineForm ? null : transactionForm}
        </Modal>
        <UnsavedChangesDialog
          {...unsavedChangesDialog}
          onDiscard={() => { setDuplicatingFrom(undefined); setFormDraft(null); setFormKey(prev => prev + 1); unsavedChangesDialog.onDiscard(); releaseFormNavigation(); releaseDockedAction(); }}
          onCancel={() => { pendingFormNavigation.current = null; pendingDockedAction.current = null; unsavedChangesDialog.onCancel(); }}
        />

        {/* Quick Add: mounted while open, so each opening starts from its own line */}
        {quickAddModal.showForm && (
          <QuickAddDialog
            key={quickAddOpening.seq}
            formModal={quickAddModal}
            initialText={quickAddOpening.text}
            contextAccountId={filters.filterAccountIds.length === 1 ? filters.filterAccountIds[0] : undefined}
            accounts={accounts}
            payees={payees}
            categories={categories}
            onSaved={() => loadData()}
            onFullForm={handleQuickAddFullForm}
          />
        )}

        {/* A scheduled occurrence the register lists as a projected row:
            this occurrence, the whole schedule, post or skip (issue #3131). */}
        <ScheduledOccurrenceActions
          row={scheduledRowTargetWithSchedule}
          accounts={accounts}
          categories={categories}
          scheduledTransactions={scheduledTransactions}
          schedulesUnavailable={schedulesUnavailable}
          onRetrySchedules={retryScheduledTransactions}
          onCategoriesCreated={(created) => setCategories((prev) => [...prev, ...created])}
          onClose={() => setScheduledRowTarget(null)}
          onChanged={() => void loadAllData()}
        />

        {/* Schedule as Recurring Modal */}
        {showScheduleForm && (
          <Modal isOpen={showScheduleForm} onClose={handleScheduleFormClose} maxWidth="6xl" className="p-6 !max-w-[69rem]" pushHistory title={t('page.editModal.scheduleTitle')}>
            <ScheduledTransactionForm
              key={`schedule-${schedulingFrom?.id || 'new'}`}
              templateTransaction={schedulingFrom}
              onSuccess={handleScheduleFormSuccess}
              onCancel={handleScheduleFormClose}
            />
          </Modal>
        )}

        {/* Payee Edit Modal */}
        {editingPayee && (
          <Modal isOpen={showPayeeForm} onClose={handlePayeeFormCancel} maxWidth="lg" className="p-6" pushHistory title={t('page.editModal.editPayeeTitle')}>
            <PayeeForm
              payee={editingPayee}
              categories={categories}
              onSubmit={handlePayeeFormSubmit}
              onCancel={handlePayeeFormCancel}
            />
          </Modal>
        )}

        {filters.budgetFloat && (
          <div className="mb-2 flex items-center gap-2 text-sm">
            <span>{budgetFloatLabel}</span>
            <button type="button" className="underline" onClick={() => { filters.setCurrentPage(1); filters.setBudgetFloat(undefined); }}>
              {tc('multiSelect.clear')}
            </button>
          </div>
        )}
        {filters.sankeyFlow && (
          <div className="mb-2 flex items-center gap-2 text-sm">
            <span>{sankeyFlowLabel}</span>
            <button type="button" className="underline" onClick={() => { filters.setCurrentPage(1); filters.setSankeyFlow(undefined); }}>
              {tc('multiSelect.clear')}
            </button>
          </div>
        )}
        {filters.reportSide && (
          <div className="mb-2 flex items-center gap-2 text-sm">
            <span>{tr('page.names.income-vs-expenses')} · {tr(filters.reportSide === 'income' ? 'incomeVsExpenses.colIncome' : 'incomeVsExpenses.colExpenses')}</span>
            <button type="button" className="underline" onClick={() => { filters.setCurrentPage(1); filters.setReportSide(undefined); }}>
              {tc('multiSelect.clear')}
            </button>
          </div>
        )}
        <TransactionFilterPanel
          filterAccountIds={filters.filterAccountIds}
          filterCategoryIds={filters.filterCategoryIds}
          filterPayeeIds={filters.filterPayeeIds}
          filterPayeeExclude={filters.filterPayeeExclude}
          setFilterPayeeSelection={filters.setFilterPayeeSelection}
          filterStartDate={filters.filterStartDate}
          filterEndDate={filters.filterEndDate}
          filterSearch={filters.filterSearch}
          searchInput={filters.searchInput}
          searchInterpretation={
            searchEcho && searchEcho.search === filters.filterSearch
              ? searchEcho.interpretation
              : undefined
          }
          filterAccountStatus={filters.filterAccountStatus}
          filterTimePeriod={filters.filterTimePeriod}
          filterAmountFrom={filters.filterAmountFrom}
          filterAmountTo={filters.filterAmountTo}
          filterTagIds={filters.filterTagIds}
          filterStatuses={filters.filterStatuses}
          filterOriginalCurrencyCodes={filters.filterOriginalCurrencyCodes}
          filterTagKey={filters.filterTagKey}
          filterTagKeyOp={filters.filterTagKeyOp}
          filterTagKeyValue={filters.filterTagKeyValue}
          filterHasAttachments={filters.filterHasAttachments}
          weekStartsOn={weekStartsOn}
          handleArrayFilterChange={filters.handleArrayFilterChange}
          handleFilterChange={filters.handleFilterChange}
          handleSearchChange={filters.handleSearchChange}
          setFilterAccountStatus={filters.setFilterAccountStatus}
          setFilterAccountIds={filters.setFilterAccountIds}
          setFilterCategoryIds={filters.setFilterCategoryIds}
          setFilterStartDate={filters.setFilterStartDate}
          setFilterEndDate={filters.setFilterEndDate}
          setFilterSearch={filters.setFilterSearch}
          setFilterTimePeriod={filters.setFilterTimePeriod}
          setFilterAmountFrom={filters.setFilterAmountFrom}
          setFilterAmountTo={filters.setFilterAmountTo}
          setFilterTagIds={filters.setFilterTagIds}
          setFilterStatuses={filters.setFilterStatuses}
          setFilterOriginalCurrencyCodes={filters.setFilterOriginalCurrencyCodes}
          setFilterTagKey={filters.setFilterTagKey}
          setFilterTagKeyOp={filters.setFilterTagKeyOp}
          setFilterTagKeyValue={filters.setFilterTagKeyValue}
          setFilterHasAttachments={filters.setFilterHasAttachments}
          filtersExpanded={filters.filtersExpanded}
          setFiltersExpanded={filters.setFiltersExpanded}
          activeFilterCount={filters.activeFilterCount}
          filteredAccounts={filters.filteredAccounts}
          accountStatusCounts={filters.accountStatusCounts}
          selectedAccounts={filters.selectedAccounts}
          selectedCategories={filters.selectedCategories}
          selectedPayees={filters.selectedPayees}
          selectedTags={filters.selectedTags}
          accountFilterOptions={filters.accountFilterOptions}
          categoryFilterOptions={filters.categoryFilterOptions}
          payeeFilterOptions={filters.payeeFilterOptions}
          tagFilterOptions={filters.tagFilterOptions}
          formatDate={formatDate}
          bulkSelectMode={bulkSelectMode}
          onToggleBulkSelectMode={() => {
            if (bulkSelectMode) selection.clearSelection();
            setBulkSelectMode(!bulkSelectMode);
          }}
          onClearFilters={filters.clearFilters}
          hideDateRange={view === 'calendar'}
        />

        {/* Spending broken down by the selected KEY:VALUE tag key. */}
        {filters.filterTagKey && (
          <div className="mb-6">
            <TagKeyBreakdownChart
              tagKey={filters.filterTagKey}
              params={{
                accountIds: accountIdsForQuery,
                ...payeeQuery,
                startDate: filters.filterStartDate || undefined,
                endDate: filters.filterEndDate || undefined,
                tagIds:
                  filters.filterTagIds.length > 0
                    ? filters.filterTagIds
                    : undefined,
                search: filters.filterSearch || undefined,
                amountFrom: filters.filterAmountFrom
                  ? parseFloat(filters.filterAmountFrom)
                  : undefined,
                amountTo: filters.filterAmountTo
                  ? parseFloat(filters.filterAmountTo)
                  : undefined,
              }}
            />
          </div>
        )}

        {/* Bulk Selection Banner */}
        {selection.hasSelection && (
          <BulkSelectionBanner
            selectionCount={selection.selectionCount}
            isAllOnPageSelected={selection.isAllOnPageSelected}
            selectAllMatching={selection.selectAllMatching}
            totalMatching={pagination?.total ?? 0}
            onSelectAllMatching={selection.selectAllMatchingTransactions}
            onClearSelection={() => { selection.clearSelection(); setBulkSelectMode(false); }}
            onBulkUpdate={openBulkUpdate}
            onBulkDelete={openBulkDelete}
          />
        )}

        {/* Bulk Update Modal */}
        <BulkUpdateModal
          isOpen={showBulkUpdate}
          onClose={() => setShowBulkUpdate(false)}
          onSubmit={handleBulkUpdate}
          selectionCount={bulkConfirmCount}
        />

        {reportReview && reportReview.selectionKey === selectionKey && (
          <ReportBulkReview
            action={reportReview.action}
            initialData={reportReview.data}
            onClose={() => setReportReview(null)}
            onConfirm={async data => {
              if (reportReview.action === 'delete') await executeBulkDelete(data);
              else await executeBulkUpdate(data);
              setReportReview(null);
            }}
          />
        )}

        {/* Bulk Delete Confirmation */}
        <ConfirmDialog
          isOpen={showBulkDeleteConfirm}
          onCancel={() => setShowBulkDeleteConfirm(false)}
          onConfirm={() =>
            executeBulkDelete(selection.buildSelectionPayload()).catch(error =>
              showBulkWriteError(error, t('bulk.toasts.deleteFailed')),
            )
          }
          title={t('page.bulkDelete.title')}
          message={t('page.bulkDelete.message', { count: bulkConfirmCount })}
          confirmLabel={tc('delete')}
          variant="danger"
        />

        {/* The register, or the month calendar standing in for it. Everything
            above this point is the same either way. */}
        {view === 'calendar' ? (
          <TransactionsCalendarView
            accounts={accounts}
            scheduledTransactions={scheduledTransactions}
            filters={calendarFilters}
            scopeAccountIds={accountIdsForQuery ?? []}
            weekStartsOn={weekStartsOn}
            today={financialToday}
            month={calendarMonth.month}
            onMonthChange={calendarMonth.setMonth}
            categoryColorMap={filters.categoryColorMap}
            categoryIconMap={filters.categoryIconMap}
            categoryLabelMap={filters.categoryLabelMap}
            onEditTransaction={handleEdit}
            onCreateOnDay={handleCreateOnDay}
            refreshKey={reloadKey}
            viewToggle={<ViewModeToggle value={view} onChange={handleViewChange} />}
          />
        ) : (
          <>
        {/* Transactions List */}
        {/* `ui-register-card`: Pebble clips this card rather than hiding its
            overflow (ui-styles-register.css), because `hidden` makes it a
            scroll container and the Pebble inspector is `sticky` against the
            window. Standard and Folio keep `hidden`. */}
        <div className={dockForm ? 'ui-money-entry-dock' : 'contents'}>
        <div className={`${CARD_CLASS} overflow-hidden ui-register-card${dockForm ? ' min-w-0 flex-1' : ''}`}>
          <div ref={swipeRef} {...(paginates ? { [SWIPE_PAGINATE_ATTR]: 'true' } : {})}>
          {isLoading && transactions.length === 0 ? (
            <LoadingSpinner text={t('page.loading')} />
          ) : (
            <TransactionList
              transactions={transactions}
              scheduledRows={scheduledRows}
              scheduledOccurrences={scheduledOccurrences}
              scheduledForecastPoints={scheduledOccurrences.length > 0 ? balanceForecast?.points : undefined}
              onScheduledRowClick={setScheduledRowTarget}
              jointPermissionsByAccount={jointPermissionsByAccount}
              onEdit={handleEdit}
              onDuplicate={handleDuplicate}
              onScheduleRecurring={handleScheduleRecurring}
              onShareExpense={handleShareExpense}
              onConfirmAmount={handleConfirmAmount}
              onRefresh={loadAllData}
              onTransactionUpdate={handleTransactionUpdate}
              onPayeeClick={handlePayeeView}
              onTransferClick={filters.handleTransferClick}
              onCategoryClick={filters.handleCategoryClick}
              onTagClick={filters.handleTagFilterClick}
              onDateFilterClick={filters.handleDateFilterClick}
              onAccountFilterClick={filters.handleAccountFilterClick}
              onPayeeFilterClick={filters.handlePayeeFilterClick}
              onExport={handleExport}
              isExporting={isExporting}
              viewToggle={<ViewModeToggle value={view} onChange={handleViewChange} />}
              isSingleAccountView={filters.filterAccountIds.length === 1}
              selectionMode={bulkSelectMode}
              selectedIds={selection.selectedIds}
              selectAllMatching={selection.selectAllMatching}
              excludedIds={selection.excludedIds}
              onToggleSelection={selection.toggleTransaction}
              onToggleAllOnPage={selection.toggleAllOnPage}
              isAllOnPageSelected={selection.isAllOnPageSelected}
              startingBalance={startingBalance}
              startingBalanceWithheld={startingBalanceWithheld}
              sort={registerSort}
              rowsSort={rowsSort}
              onSortChange={handleSortChange}
              currentPage={filters.currentPage}
              totalPages={pagination?.totalPages ?? 1}
              totalItems={pagination?.total ?? 0}
              pageSize={PAGE_SIZE}
              onPageChange={handlePageChange}
              categoryColorMap={filters.categoryColorMap}
              categoryIconMap={filters.categoryIconMap}
              categoryLabelMap={filters.categoryLabelMap}
              budgetStatusMap={budgetStatusMap}
              highlightTransactionId={filters.highlightTransactionId}
              activeTransactionId={dockForm && showForm ? (editingTransaction?.id ?? null) : null}
              moneyEntryToggle
              guardEntryModeChange={whenEntryFormFree}
              inlineEntry={
                inlineForm
                  ? { rowId: editingTransaction?.id ?? null, render: renderTransactionForm }
                  : undefined
              }
            />
          )}
          </div>
        </div>
        {/* Microsoft Money's transaction form, docked beside the register. */}
        {dockForm && (
          <aside aria-label={t('page.dockedFormLabel')} className="ui-money-entry-panel">
            {transactionForm}
          </aside>
        )}
        </div>

        {/* Pagination, repeated below the rows */}
        <ListBottomPager
          currentPage={filters.currentPage}
          totalPages={pagination?.totalPages}
          totalItems={pagination?.total}
          pageSize={PAGE_SIZE}
          onPageChange={handlePageChange}
          itemName={t('list.itemNamePlural')}
          totalLabel={t('page.totalCount', { count: pagination?.total ?? 0 })}
        />
          </>
        )}
      </main>
    </PageLayout>
  );
}
