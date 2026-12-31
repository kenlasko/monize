'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import { DocumentArrowDownIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { ScheduledTransactionForm } from '@/components/scheduled-transactions/ScheduledTransactionForm';
import { CashFlowForecastChart } from '@/components/bills/CashFlowForecastChart';
import type { WhatIfEditorRequest, WhatIfPageActions } from '@/components/bills/what-if/WhatIfPlanner';
import { ScheduledCalendarGrid } from '@/components/bills/ScheduledCalendarGrid';
import { CalendarMonthNav } from '@/components/calendar/CalendarMonthNav';
import { ScheduledTransactionList } from '@/components/scheduled-transactions/ScheduledTransactionList';
import { BillsFilterControls } from '@/components/scheduled-transactions/BillsFilterControls';
import { NoMatchingSchedules } from '@/components/scheduled-transactions/NoMatchingSchedules';
import { OverrideEditorDialog } from '@/components/scheduled-transactions/OverrideEditorDialog';
import { OccurrenceDatePicker } from '@/components/scheduled-transactions/OccurrenceDatePicker';
import { PostTransactionDialog } from '@/components/scheduled-transactions/PostTransactionDialog';
import { ViewModeToggle } from '@/components/ui/ViewModeToggle';
import { ListTopToolbar, LIST_TOOLBAR_BUTTON_CLASS } from '@/components/ui/ListTopToolbar';
import { useViewMode } from '@/store/viewModeStore';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { rangeAnchor } from '@/lib/date-range';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { FILTER_RESULTS } from '@/components/filters/FilterPanel';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { SummaryCard, SummaryIcons } from '@/components/ui/SummaryCard';
import { Card, CARD_CLASS } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { MoneyFigure } from '@/components/ui/MoneyFigure';
import { BillsOutlook } from '@/components/scheduled-transactions/variants/BillsOutlook';
import { DueBills } from '@/components/scheduled-transactions/DueBills';
import { useBillsOutlook } from '@/components/scheduled-transactions/useBillsOutlook';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { categoriesApi } from '@/lib/categories';
import { createCategoryFromInput } from '@/lib/category-create';
import type { CategoryHolder } from '@/lib/category-type';
import { buildCategoryColorMap, buildCategoryLabelMap } from '@/lib/categoryUtils';
import { accountsApi } from '@/lib/accounts';
import { offerAccounts } from '@/lib/account-choice';
import { useInstitutionChoices } from '@/hooks/useInstitutionChoices';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { SelectedLoanOccurrence, ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';
import { Category } from '@/types/category';
import { Account } from '@/types/account';
import { useBillsFilters } from '@/hooks/useBillsFilters';
import {
  KIND_OF_BILLS_TYPE,
  filterScheduledTransactions,
  scheduledAccountIds,
  scheduledCategoryIds,
  withOfferedAccounts,
  derivePayeesFromScheduledTransactions,
  type BillsFilterState,
} from '@/lib/bills-filters';
import { BILLS_CSV_HEADERS, buildBillsCsvRows } from '@/lib/bills-export';
import { exportToCsv } from '@/lib/csv-export';
import { parseLocalDate } from '@/lib/utils';
import { buildScheduledCalendarDays } from '@/lib/scheduled-calendar';
import { occurrenceKind } from '@/lib/scheduled-kind';
import {
  estimatedTypicalAmount,
  nextOccurrenceDueDate,
  scheduleEffectiveAmount,
} from '@/lib/scheduled-effective-amount';
import { monthlyEquivalent } from '@/lib/frequency';
import { currentSchedule, projectPayrollOccurrence, type FutureTransaction } from '@/lib/forecast';
import { paymentLines } from '@/lib/what-if/payment-lines';
import { loadFutureTransactions } from '@/lib/future-transactions';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useExchangeRates } from '@/hooks/useExchangeRates';
import { useBillsSort } from '@/hooks/useBillsSort';
import { combineTotals, isComplete, sumConverted } from '@/lib/currency-total';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useFormModal } from '@/hooks/useFormModal';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { createLogger } from '@/lib/logger';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { getErrorMessage } from '@/lib/errors';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import { useHighlightParam } from '@/hooks/useHighlightTarget';
import { useMobileAddAction } from '@/store/mobileAddActionStore';
import { readPageSnapshot, writePageSnapshot } from '@/lib/page-snapshot';
import type { PayrollOccurrenceLines } from '@/lib/payroll-deduction-lines';
import { useRetainScrollPosition } from '@/hooks/useRetainScrollPosition';

const logger = createLogger('Bills');

/** What the page last drew, so a return draws it at once (`page-snapshot.ts`). */
const BILLS_SNAPSHOT_KEY = 'bills';
interface BillsSnapshot {
  scheduledTransactions: ScheduledTransaction[];
  categories: Category[];
  accounts: Account[];
  futureTransactions: FutureTransaction[];
}

interface OverrideEditorState {
  isOpen: boolean;
  transaction: ScheduledTransaction | null;
  date: string;
  existingOverride: ScheduledTransactionOverride | null;
  // When set (post-reconciliation flow), seeds the Amount field with this value.
  prefillAmount: number | null;
  // The day to open on in place of the payment's own (a What If plan's).
  prefillDate?: string | null;
  // Told of a save, beside the reload (a What If plan drops the payment).
  onSaved?: () => void;
  // A loan bill's occurrence as the server priced it at its own due date: the
  // editor opens on its amount and lines rather than the template's.
  loanOccurrence: SelectedLoanOccurrence | null;
  // A payroll bill's occurrence as the yearly room leaves its deduction lines,
  // by line id: the editor opens on those lines rather than the template's.
  payrollDeductions: PayrollOccurrenceLines | null;
}

/**
 * What a schedule's next occurrence IS, for every surface on this page: the
 * filter, the tab counts, the calendar chip and the monthly summary.
 *
 * One function, because these all sit beside a magnitude that comes from the
 * occurrence: classifying from the stored sign put a re-priced inflow in the
 * bills bucket and painted its chip red beside a green number. `occurrenceKind`
 * falls back to the schedule's sign when the occurrence cannot be priced, so an
 * unpriceable bill stays a bill rather than becoming a zero-amount reminder.
 */
function billKind(st: ScheduledTransaction) {
  return occurrenceKind(scheduleEffectiveAmount(st), st);
}

export default function BillsPage() {
  return (
    <ProtectedRoute>
      <BillsContent />
    </ProtectedRoute>
  );
}

function BillsContent() {
  const t = useTranslations('bills');
  // The two occurrence dialogs live in the scheduled-transaction domain and
  // their copy is in that catalog; the category toasts they raise from here
  // read from it rather than duplicating the same two strings under `bills`.
  const tsched = useTranslations('scheduledTransactions');
  const router = useRouter();
  const searchParams = useSearchParams();
  const postBillId = searchParams.get('postBillId');
  // Post-reconciliation deep links (from the Reconcile completion screen).
  const reconcileEditId = searchParams.get('reconcileEditId');
  const reconcileCreate = searchParams.get('reconcileCreate');
  const reconcileTransferAccountId = searchParams.get('reconcileTransferAccountId');
  const reconcileAmount = searchParams.get('reconcileAmount');
  // Passive deep-link target (e.g. the AI chat "view this bill" link): flash and
  // scroll to the row without opening the post flow that ?postBillId triggers.
  const highlightId = useHighlightParam();
  const linkedBillId = searchParams.get('highlight');
  const { formatNumber } = useNumberFormat();
  const financialToday = useFinancialToday();
  // The reader's reporting currency and the converter into it. The monthly net
  // spans one currency or none (issue #1247).
  const { conversionToDefault, convertToDefault, defaultCurrency, ratesUnavailable } =
    useExchangeRates();
  // The page's last successful answer, read once: drawn at once on a return
  // while the mount load below replaces it with the current one.
  const [snapshot] = useState(() => readPageSnapshot<BillsSnapshot>(BILLS_SNAPSHOT_KEY));
  const [scheduledTransactions, setScheduledTransactions] = useState<ScheduledTransaction[]>(
    snapshot?.scheduledTransactions ?? [],
  );
  const [categories, setCategories] = useState<Category[]>(snapshot?.categories ?? []);
  // Closed ones too: a schedule can still be on one, and the filters find it.
  const [allAccounts, setAllAccounts] = useState<Account[]>(snapshot?.accounts ?? []);
  const accounts = useMemo(() => allAccounts.filter((account) => !account.isClosed), [allAccounts]);
  const { institutions, retry: retryInstitutions } = useInstitutionChoices();
  const [futureTransactions, setFutureTransactions] = useState<FutureTransaction[]>(
    snapshot?.futureTransactions ?? [],
  );
  const [isLoading, setIsLoading] = useState(snapshot === undefined);
  // A load failed with no earlier answer to draw. The figures would read as
  // zeros and the list as somebody with no bills, so an error stands in their
  // place; a failed refresh keeps the rows it has and only says so.
  const [loadFailed, setLoadFailed] = useState(false);
  const hasDataRef = useRef(snapshot !== undefined);
  const { showForm, editingItem: editingTransaction, openCreate, openEdit, close, isEditing, modalProps, setFormDirty, unsavedChangesDialog, formSubmitRef } = useFormModal<ScheduledTransaction>();
  // The list ("table") or the month calendar: remembered per screen in the
  // shared view-mode store, as Transactions and Investments remember theirs.
  const { view: viewMode, setView: setViewMode } = useViewMode('bills');
  // A ?highlight= link (a calendar chip on Transactions, the assistant) points
  // at a row, and only the list draws rows: arriving with one opens the list
  // even when the calendar was the remembered view.
  useEffect(() => {
    if (highlightId) setViewMode('table');
  }, [highlightId, setViewMode]);
  const [storedFilters, setFilters] = useBillsFilters();
  const [calendarMonth, setCalendarMonth] = useState(() => rangeAnchor({ today: financialToday }));
  const [overrideEditor, setOverrideEditor] = useState<OverrideEditorState>({
    isOpen: false,
    transaction: null,
    date: '',
    existingOverride: null,
    prefillAmount: null,
    loanOccurrence: null,
    payrollDeductions: null,
  });
  // Prefill state for a new transfer schedule created from the reconcile flow.
  const [createPrefill, setCreatePrefill] = useState<{
    transferAccountId: string;
    amount: number;
  } | null>(null);
  // The What If change the bill form is finishing, while it is open.
  const [whatIfEdit, setWhatIfEdit] = useState<WhatIfEditorRequest | null>(null);
  const [reconcileHandled, setReconcileHandled] = useState(false);
  const [datePicker, setDatePicker] = useState<{
    isOpen: boolean;
    transaction: ScheduledTransaction | null;
    overrides: ScheduledTransactionOverride[];
  }>({ isOpen: false, transaction: null, overrides: [] });
  const [postDialog, setPostDialog] = useState<{
    isOpen: boolean;
    transaction: ScheduledTransaction | null;
  }>({ isOpen: false, transaction: null });
  const [autoOpenedPostId, setAutoOpenedPostId] = useState<string | null>(null);

  // A reload triggered by an AI/undo write (useOnAiAction / useOnUndoRedo)
  // supersedes any older load still in flight. apiCache stops an obsolete
  // response from re-entering the cache, but its original awaiter still
  // receives that response -- so without a latest-request guard here the older
  // invocation can overwrite the fresh React state when it happens to finish
  // last, restoring a pre-mutation FX forecast the cache already corrected
  // (issue #1167 close-out). "Latest load started wins", not "last completion
  // wins".
  const loadGenerationRef = useRef(0);

  // Loads the page's data. The mount load shows the spinner (isLoading starts
  // true unless a return drew the last answer); a refresh after a write (create, edit, delete, post, skip, an
  // override, an undo or an AI action) leaves isLoading alone, so the rows and
  // the forecast stay on screen and the new data swaps in when it arrives.
  // Setting isLoading on a refresh unmounted the list and the chart and drew
  // the whole page again for every change.
  const refreshData = useCallback(() => {
    retryInstitutions();
    // Writes live in `run` so they land after the request, not during the effect.
    const run = async () => {
      const generation = ++loadGenerationRef.current;
      try {
        const [transactionsData, categoriesData, accountsData, futureData] = await Promise.all([
          scheduledTransactionsApi.getAll(),
          categoriesApi.getAll(),
          accountsApi.getAll(true),
          loadFutureTransactions(t('forecast.untitledTransaction')),
        ]);
        // A newer load started while this one was awaiting: discard this result
        // so it cannot overwrite the fresher state.
        if (generation !== loadGenerationRef.current) return;
        setScheduledTransactions(transactionsData);
        setCategories(categoriesData);
        setAllAccounts(accountsData);
        setFutureTransactions(futureData);
        hasDataRef.current = true;
        setLoadFailed(false);
        writePageSnapshot<BillsSnapshot>(BILLS_SNAPSHOT_KEY, {
          scheduledTransactions: transactionsData,
          categories: categoriesData,
          accounts: accountsData,
          futureTransactions: futureData,
        });
      } catch (error) {
        // A superseded request must not surface an obsolete failure over a newer
        // load that has already succeeded.
        if (generation !== loadGenerationRef.current) return;
        if (hasDataRef.current) {
          toast.error(getErrorMessage(error, t('toasts.loadFailed')));
        } else {
          setLoadFailed(true);
        }
        logger.error(error);
      } finally {
        if (generation === loadGenerationRef.current) {
          setIsLoading(false);
        }
      }
    };
    return run();
  }, [t, retryInstitutions]);


  useEffect(() => {
    refreshData();
  }, [refreshData]);

  useOnUndoRedo(refreshData);
  // Refresh on AI chat-bubble writes (the forecast depends on transactions).
  useOnAiAction(refreshData);

  const retryLoad = () => {
    setLoadFailed(false);
    setIsLoading(true);
    refreshData();
  };

  const handleCreateNew = () => {
    // Clear any stale reconcile prefill so a manual create starts blank.
    setCreatePrefill(null);
    setWhatIfEdit(null);
    openCreate();
  };

  // Clear any reconcile deep-link query params once the relevant dialog is done.
  const clearReconcileParams = () => {
    if (reconcileEditId || reconcileCreate || reconcileTransferAccountId || reconcileAmount) {
      router.replace('/bills');
    }
  };

  // Every way into the form says whether it finishes a What If change. The
  // "Discard" of its unsaved-changes question closes it without telling this
  // page, so a request left over from there must not fill in the next bill.
  const openSchedule = useCallback(
    (schedule: ScheduledTransaction) => {
      setWhatIfEdit(null);
      openEdit(schedule);
    },
    [openEdit],
  );

  const handleFormClose = () => {
    close();
    setWhatIfEdit(null);
    if (createPrefill) {
      setCreatePrefill(null);
      clearReconcileParams();
    }
  };

  const handleFormSuccess = () => {
    close();
    whatIfEdit?.onSaved();
    setWhatIfEdit(null);
    if (createPrefill) {
      setCreatePrefill(null);
      clearReconcileParams();
    }
    refreshData();
  };

  // Open the override editor directly on a schedule's next instance, optionally
  // prefilling the amount. Used by the post-reconciliation "update next payment"
  // deep link to skip the occurrence date picker.
  const openNextOccurrenceEditor = async (
    transaction: ScheduledTransaction,
    prefillAmount?: number,
  ) => {
    const date = (transaction.nextDueDate || '').split('T')[0];
    let existingOverride: ScheduledTransactionOverride | null = null;
    if (date) {
      try {
        existingOverride = await scheduledTransactionsApi.getOverrideByDate(
          transaction.id,
          date,
        );
      } catch (error) {
        logger.error('Failed to fetch override for next occurrence:', error);
      }
    }
    setOverrideEditor({
      isOpen: true,
      transaction,
      date,
      existingOverride,
      prefillAmount: prefillAmount ?? null,
      loanOccurrence: null,
    payrollDeductions: null,
    });
  };

  // A What If change that is finished in the bill's own editor, opened with the
  // new figures filled in (docs/specs/bills-what-if.md section 8). What it needs
  // is fetched first: `null` when that failed, else what opens it.
  const openWhatIfEditor = async (request: WhatIfEditorRequest): Promise<(() => void) | null> => {
    const { editor, slot, amount, date, onSaved } = request;
    const schedule = currentSchedule(scheduledTransactions, request.schedule);
    if (editor === 'bill') {
      return () => {
        setWhatIfEdit(request);
        openEdit(schedule);
      };
    }
    try {
      const lines = await paymentLines(scheduledTransactions, schedule, slot, date, accounts, financialToday);
      return () =>
        setOverrideEditor({
          isOpen: true,
          transaction: schedule,
          date: slot,
          ...lines,
          prefillAmount: amount,
          prefillDate: date,
          onSaved,
        });
    } catch (error) {
      // An editor without the payment's own edit or lines would save over them unseen.
      logger.error('Failed to load a What If payment for its editor:', error);
      toast.error(getErrorMessage(error, t('toasts.loadFailed')));
      return null;
    }
  };
  const whatIfActions: WhatIfPageActions = {
    categories,
    onRefresh: refreshData,
    onOpenEditor: openWhatIfEditor,
  };

  const handleEditOccurrence = async (transaction: ScheduledTransaction) => {
    // Fetch existing overrides to show which dates are modified (and what changed)
    let overrides: ScheduledTransactionOverride[] = [];
    try {
      overrides = await scheduledTransactionsApi.getOverrides(transaction.id);
    } catch (error) {
      logger.error('Failed to fetch overrides:', error);
    }

    // Show the date picker to let user choose which occurrence to edit
    setDatePicker({
      isOpen: true,
      transaction,
      overrides,
    });
  };

  const handleDatePickerSelect = async (date: string, loanOccurrence?: SelectedLoanOccurrence) => {
    if (!datePicker.transaction) return;
    const transaction = currentSchedule(scheduledTransactions, datePicker.transaction);

    // Check if the selected date is an override date (user clicked on a modified occurrence)
    // or an original calculated date (user clicked on an unmodified occurrence)
    const overrideByOverrideDate = datePicker.overrides.find(o => o.overrideDate === date);
    const overrideByOriginalDate = datePicker.overrides.find(o => o.originalDate === date);

    // Close the date picker
    setDatePicker({ isOpen: false, transaction: null, overrides: [] });

    try {
      let existingOverride: ScheduledTransactionOverride | null = null;

      if (overrideByOverrideDate) {
        // User clicked on a date that is the override date - fetch the full override
        existingOverride = await scheduledTransactionsApi.getOverrideByDate(
          transaction.id,
          overrideByOverrideDate.originalDate
        );
      } else if (overrideByOriginalDate) {
        // User clicked on an original date that has been overridden (shouldn't happen with new logic)
        existingOverride = await scheduledTransactionsApi.getOverrideByDate(
          transaction.id,
          overrideByOriginalDate.originalDate
        );
      }

      setOverrideEditor({
        isOpen: true,
        transaction,
        date: overrideByOverrideDate?.originalDate || date, // Use original date if this was an override
        existingOverride,
        prefillAmount: null,
        loanOccurrence: loanOccurrence ?? null,
        payrollDeductions: projectPayrollOccurrence(scheduledTransactions, transaction.id, date, financialToday),
      });
    } catch (error) {
      logger.error('Failed to check for existing override:', error);
      // Open the editor anyway, without existing override data
      setOverrideEditor({
        isOpen: true,
        transaction,
        date,
        existingOverride: null,
        prefillAmount: null,
        loanOccurrence: loanOccurrence ?? null,
        payrollDeductions: projectPayrollOccurrence(scheduledTransactions, transaction.id, date, financialToday),
      });
    }
  };

  const handleDatePickerClose = () => {
    setDatePicker({ isOpen: false, transaction: null, overrides: [] });
  };

  // Create a category from text typed into either occurrence dialog's category
  // picker -- the plain Category field and each split line's own. The page owns
  // the category list both dialogs read, so it owns the creation; the created
  // row is returned so the dialog can select it, and appended here so it
  // appears in the picker.
  const createCategoryFromTypedName = useCallback(
    async (name: string, holder: CategoryHolder = 'category'): Promise<Category | null> => {
      try {
        // Typed on a transfer (a scheduled transfer's occurrence, or a split's
        // transfer line), the new category is a Transfer one (INV-CATEGORY-001).
        const result = await createCategoryFromInput(
          name,
          categories,
          holder === 'transfer' ? { type: 'transfer' } : {},
        );
        if (!result) return null;
        setCategories((prev) => [...prev, ...result.created]);
        toast.success(tsched('form.toasts.categoryCreated', { name: result.displayName }));
        return result.category;
      } catch (error) {
        logger.error('Failed to create category:', error);
        toast.error(getErrorMessage(error, tsched('form.toasts.categoryCreateFailed')));
        return null;
      }
    },
    [categories, tsched],
  );

  const handleOverrideEditorClose = () => {
    const wasReconcileDeepLink = overrideEditor.prefillAmount != null;
    setOverrideEditor({
      isOpen: false,
      transaction: null,
      date: '',
      existingOverride: null,
      prefillAmount: null,
      loanOccurrence: null,
    payrollDeductions: null,
    });
    if (wasReconcileDeepLink) {
      clearReconcileParams();
    }
  };

  const handleOverrideEditorSave = () => {
    overrideEditor.onSaved?.();
    refreshData();
  };

  const handlePost = (transaction: ScheduledTransaction) => {
    setPostDialog({ isOpen: true, transaction });
  };

  const handlePostDialogClose = () => {
    setPostDialog({ isOpen: false, transaction: null });
    if (postBillId) {
      router.replace('/bills');
    }
  };

  const handlePostDialogPosted = () => {
    refreshData();
  };

  // Auto-open the Post dialog when arriving from the dashboard widget
  // (e.g. /bills?postBillId=<id>). Adjust state during render (gated so it
  // runs once per id) to comply with the no-setState-in-effect rule.
  if (
    postBillId &&
    postBillId !== autoOpenedPostId &&
    !isLoading &&
    scheduledTransactions.length > 0
  ) {
    const target = scheduledTransactions.find((st) => st.id === postBillId);
    setAutoOpenedPostId(postBillId);
    if (target) {
      setPostDialog({ isOpen: true, transaction: target });
    }
  }

  // Handle post-reconciliation deep links. Adjust state during render (gated so
  // it runs once) to comply with the no-setState-in-effect rule. URL cleanup
  // happens when the opened dialog/modal closes. A failed load holds no
  // schedules to look in, so the link waits for Try Again.
  if (!reconcileHandled && !isLoading && !loadFailed && (reconcileEditId || reconcileCreate)) {
    setReconcileHandled(true);
    const amount = reconcileAmount ? Number(reconcileAmount) : undefined;
    if (reconcileCreate && reconcileTransferAccountId) {
      setCreatePrefill({ transferAccountId: reconcileTransferAccountId, amount: amount ?? 0 });
      setWhatIfEdit(null);
      openCreate();
    } else if (reconcileEditId) {
      const target = scheduledTransactions.find((st) => st.id === reconcileEditId);
      if (target) {
        void openNextOccurrenceEditor(target, amount);
      } else {
        toast.error(t('toasts.notFound'));
      }
    }
  }

  // Distinct payees referenced by the loaded schedules, for the filter dropdown
  const payees = useMemo(
    () => derivePayeesFromScheduledTransactions(scheduledTransactions),
    [scheduledTransactions]
  );

  // Every account, an investment pair as one: a bill names its cash half and a
  // scheduled investment its brokerage half.
  const stripName = useMainAccountName();
  const offeredAccounts = useMemo(
    () => offerAccounts(allAccounts, 'schedules', undefined, stripName),
    [allAccounts, stripName],
  );
  const scheduledAccounts = useMemo(
    () => scheduledAccountIds(scheduledTransactions, offeredAccounts),
    [scheduledTransactions, offeredAccounts],
  );
  const scheduledCategories = useMemo(
    () => scheduledCategoryIds(scheduledTransactions, categories),
    [scheduledTransactions, categories],
  );
  const filters = useMemo(
    () => withOfferedAccounts(storedFilters, offeredAccounts),
    [storedFilters, offeredAccounts],
  );

  // By type and the Name/Payee/Account/Category filters; the order is the
  // list's sort, below.
  const matchingFilters = useCallback(
    (state: BillsFilterState) => {
      const { type } = state;
      const byType =
        type === 'all'
          ? scheduledTransactions
          : scheduledTransactions.filter((t) => billKind(t) === KIND_OF_BILLS_TYPE[type]);
      return filterScheduledTransactions(byType, state, offeredAccounts);
    },
    [scheduledTransactions, offeredAccounts],
  );
  const shownTransactions = useMemo(() => {
    const shown = matchingFilters(filters);
    // A link names one row, so the remembered filters must not hide it. Kept
    // while the URL names it, without touching what the reader has saved.
    const linked = shown.some((t) => t.id === linkedBillId)
      ? []
      : scheduledTransactions.filter((t) => t.id === linkedBillId);

    return [...shown, ...linked];
  }, [scheduledTransactions, filters, matchingFilters, linkedBillId]);

  // How many schedules each type segment would show, for its label. The same
  // `billKind` the filter above uses, so a count never disagrees with its list.
  const typeCounts = useMemo(() => {
    const kinds = scheduledTransactions.map(billKind);
    const count = (type: keyof typeof KIND_OF_BILLS_TYPE) =>
      kinds.filter((kind) => kind === KIND_OF_BILLS_TYPE[type]).length;
    return {
      all: kinds.length,
      bills: count('bills'),
      deposits: count('deposits'),
      transfers: count('transfers'),
    };
  }, [scheduledTransactions]);

  const categoryColorMap = useMemo(() => buildCategoryColorMap(categories), [categories]);
  const categoryLabelMap = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  const accountNameMap = useMemo(
    () => new Map(allAccounts.map((account) => [account.id, account.name])),
    [allAccounts],
  );

  // The list's order, any column, remembered in this browser; next due first
  // by default.
  const {
    sorted: filteredTransactions,
    sort: listSort,
    changeSort: changeListSort,
  } = useBillsSort(shownTransactions, convertToDefault, categoryLabelMap);

  // The list as drawn -- its filters and its order -- written to CSV. The rows
  // are already loaded, so there is no request to wait on.
  const handleExport = useCallback(() => {
    const stamp = format(new Date(), 'yyyy-MM-dd_HHmmss');
    exportToCsv(
      `Monize_Bills_${stamp}.csv`,
      BILLS_CSV_HEADERS,
      buildBillsCsvRows(filteredTransactions),
    );
    toast.success(t('toolbar.exported', { count: filteredTransactions.length }));
  }, [filteredTransactions, t]);


  // Calculate summary stats in a single pass (exclude transfers from bills/deposits)
  const summary = useMemo(() => {
    const today = parseLocalDate(financialToday);

    let totalBills = 0;
    let totalDeposits = 0;
    let dueCount = 0;
    // One schedule whose current amount cannot be worked out makes the monthly
    // net unknowable rather than smaller (issue #1247). The count of schedules is
    // unaffected: how many bills there are is still known.
    let amountsResolved = true;
    // Each schedule's monthly equivalent kept WITH the currency it is in, and
    // converted only once the whole set is collected. A running `+=` sums a CAD
    // investment schedule beside a USD bill and labels the result with whichever
    // currency the reader happens to prefer -- the same defect the report and the
    // budget were fixed for (issue #1247 re-audit).
    const billComponents: { monthly: number; currencyCode: string }[] = [];
    const depositComponents: { monthly: number; currencyCode: string }[] = [];

    for (const t of scheduledTransactions) {
      // The amount this schedule would post today, not the persisted snapshot:
      // for an FX-sensitive schedule that scalar was calculated at an older rate.
      const effectiveAmount = scheduleEffectiveAmount(t);
      // An estimated bill's monthly equivalent is its typical month over the
      // year ahead, not the next month's seasonal figure (issue #2096).
      const typical = estimatedTypicalAmount(t, financialToday);
      const effective = typical !== undefined ? typical : effectiveAmount.amount;
      const amount = effective ?? Number(t.amount);
      // The kind comes from the SAME occurrence the magnitude does. Reading the
      // stored sign here put a re-priced inflow of 20 into `monthlyBills` and
      // left the header's net 40 out: "an exchange rate cannot turn a bill into a
      // deposit" is true of one scalar times one rate and false of a mixed-sign
      // split parent, where only the investment line re-prices. `occurrenceKind`
      // falls back to the schedule's sign when the occurrence cannot be priced,
      // so an unpriceable bill is still a bill. Transfers move money between the
      // user's own accounts and a zero-amount reminder states no amount, so
      // neither is a bill or a deposit here.
      const kind = t.isActive ? billKind(t) : null;

      if (kind === 'unknown') {
        // Neither bucket can claim it, and the net cannot be complete without
        // it: the server could not derive which side of zero this occurrence
        // falls on (issue #1247 re-audit).
        amountsResolved = false;
      } else if (kind === 'bill') {
        totalBills++;
        if (effective === null) amountsResolved = false;
        else
          billComponents.push({
            monthly: monthlyEquivalent(Math.abs(amount), t.frequency, t.customRecurrence),
            currencyCode: effectiveAmount.currencyCode,
          });
      } else if (kind === 'deposit') {
        totalDeposits++;
        if (effective === null) amountsResolved = false;
        else
          depositComponents.push({
            monthly: monthlyEquivalent(amount, t.frequency, t.customRecurrence),
            currencyCode: effectiveAmount.currencyCode,
          });
      }

      if (t.isActive && t.nextDueDate) {
        try {
          const dueDate = parseLocalDate(nextOccurrenceDueDate(t));
          if (dueDate && !isNaN(dueDate.getTime()) && dueDate <= today) {
            dueCount++;
          }
        } catch { /* skip invalid dates */ }
      }
    }

    // Converted into ONE currency -- the reader's default, which is also what
    // the card's `formatCurrency` labels a bare amount with -- and a pair with
    // no rate withholds the net rather than shrinking it.
    // Each rounded once, at the places the card shows the reader's currency in.
    const places = getDecimalPlacesForCurrency(defaultCurrency);
    const bills = sumConverted(
      billComponents,
      (c) => c.monthly,
      (c) => c.currencyCode,
      conversionToDefault,
      places,
    );
    const deposits = sumConverted(
      depositComponents,
      (c) => c.monthly,
      (c) => c.currencyCode,
      conversionToDefault,
      places,
    );
    // Incompleteness is the union: a complete deposits total beside a partial
    // bills total makes the net partial.
    const monthlyNet = combineTotals([deposits, bills], [1, -1]);

    return {
      totalBills,
      totalDeposits,
      monthlyNet,
      // Two causes, and the card names BOTH when both apply: an occurrence the
      // server could not price sends the reader to the schedule, a missing
      // display rate to the Currencies page. A bare "unavailable" is a dead
      // end, and naming only one of two makes the reader fix it and watch
      // nothing change.
      monthlyAmountsComplete: amountsResolved && isComplete(monthlyNet),
      monthlyMissingRates: monthlyNet.missingCurrencies,
      monthlyHasUnpriceable: !amountsResolved,
      dueCount,
    };
  }, [scheduledTransactions, conversionToDefault, defaultCurrency, financialToday]);

  /**
   * Why the Monthly Net is withheld, or `undefined` when it is not.
   *
   * `ratesUnavailable` comes first because it makes the other diagnoses
   * untrustworthy: with the rate table still loading or its fetch failed, every
   * cross-currency conversion returns `null`, so "no exchange rate for CAD"
   * would be a statement about this request rather than about the user's rates --
   * an instruction to add a rate that is very likely already there.
   */
  const monthlyNetUnavailableHint = useMemo(() => {
    if (summary.monthlyAmountsComplete) return undefined;
    if (ratesUnavailable) return t('page.summaryNetRatesUnavailable');
    const missingRates = summary.monthlyMissingRates.length > 0;
    // Three cases, three catalog strings -- never two joined here. A sentence
    // built by concatenating fragments is one a translator cannot reorder or
    // punctuate, and the both-causes case is a real sentence in its own right.
    if (missingRates && summary.monthlyHasUnpriceable) {
      return t('page.summaryNetMissingRatesAndUnpriceable', {
        currencies: summary.monthlyMissingRates.join(', '),
      });
    }
    if (missingRates) {
      return t('page.summaryNetMissingRates', {
        currencies: summary.monthlyMissingRates.join(', '),
      });
    }
    return t('page.summaryNetUnpriceable');
  }, [summary, ratesUnavailable, t]);

  const calendarDays = useMemo(
    () => buildScheduledCalendarDays(scheduledTransactions, calendarMonth),
    [calendarMonth, scheduledTransactions],
  );

  const outlook = useBillsOutlook(scheduledTransactions, accounts, financialToday);

  useRetainScrollPosition(!isLoading);

  useMobileAddAction(t('page.newButton'), handleCreateNew, {
    tourAnchor: TOUR_ANCHORS.billsNewButton,
  });

  return (
    <PageLayout>

      <main className="px-(--page-gutter) pt-6 pb-8">
        <PageHeader
          title={t('page.title')}
          subtitle={t('page.subtitle')}
          eyebrow={t('page.eyebrow')}
          help='bills'
          primaryAction={
            <Button onClick={handleCreateNew} {...tourAnchor(TOUR_ANCHORS.billsNewButton)}>
              {t('page.newButton')}
            </Button>
          }
        />
        {loadFailed ? (
          <div role="alert" className={CARD_CLASS}>
            <EmptyState
              icon={<ExclamationTriangleIcon />}
              title={t('loadError.title')}
              description={t('loadError.description')}
              action={<Button onClick={retryLoad}>{t('loadError.retry')}</Button>}
            />
          </div>
        ) : (
          <>
            {/* What needs paying now, before anything else */}
            <DueBills
              scheduledTransactions={scheduledTransactions}
              accounts={accounts}
              today={financialToday}
              onPost={handlePost}
            />

            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-6 mb-6">
              <SummaryCard label={t('page.summaryActiveBills')} value={summary.totalBills} icon={SummaryIcons.clipboard} />
              <SummaryCard label={t('page.summaryActiveDeposits')} value={summary.totalDeposits} icon={SummaryIcons.plus} />
              <SummaryCard
                label={t('page.summaryMonthlyNet')}
                lead
                value={
                  summary.monthlyAmountsComplete ? (
                    <MoneyFigure amount={summary.monthlyNet.value} currencyCode={defaultCurrency} display />
                  ) : (
                    t('page.summaryAmountUnavailable')
                  )
                }
                // A withheld figure names its cause, so the reader knows whether to
                // look at a schedule or add a rate (issue #1247 re-audit).
                hint={monthlyNetUnavailableHint}
                icon={SummaryIcons.money}
                valueColor={
                  !summary.monthlyAmountsComplete
                    ? 'default'
                    : summary.monthlyNet.value >= 0
                      ? 'green'
                      : 'red'
                }
              />
              <SummaryCard
                label={t('page.summaryDueNow')}
                value={summary.dueCount}
                icon={SummaryIcons.clock}
                valueColor={summary.dueCount > 0 ? 'red' : 'default'}
              />
            </div>

            {/* The fourteen days ahead: Folio's in / out strip, Pebble's next-up block */}
            <BillsOutlook strip={outlook.strip} next={outlook.next} onPost={handlePost} />

            {/* Cash Flow Forecast Chart */}
            <div {...tourAnchor(TOUR_ANCHORS.billsCashFlowForecast)}>
              <ErrorBoundary fallback={
                <Card padding="md" className="mb-6">
                  <p className="text-gray-500 dark:text-gray-400">{t('page.chartUnavailable')}</p>
                </Card>
              }>
                <CashFlowForecastChart
                  scheduledTransactions={scheduledTransactions}
                  accounts={accounts}
                  futureTransactions={futureTransactions}
                  isLoading={isLoading}
                  whatIfActions={whatIfActions}
                />
              </ErrorBoundary>
            </div>

            {viewMode === 'table' ? (
              <>
                <BillsFilterControls
                  value={filters}
                  onChange={setFilters}
                  typeCounts={typeCounts}
                  offered={offeredAccounts}
                  scheduledAccounts={scheduledAccounts}
                  scheduledCategories={scheduledCategories}
                  institutions={institutions}
                  categories={categories}
                  payees={payees}
                  matching={filteredTransactions.length}
                />

                {/* Scheduled Transactions List. The bar above the rows is the
                    register's: the Table / Calendar switch and the count on the
                    left, Export and the density toggle on the right, directly
                    over the column headers. The list is drawn whole, so the bar
                    carries no pager. */}
                <div
                  {...FILTER_RESULTS}
                  className={`${CARD_CLASS} scroll-mt-20 overflow-hidden outline-none`}
                >
                  <ListTopToolbar
                    densityView="bills"
                    viewToggle={<ViewModeToggle value={viewMode} onChange={setViewMode} />}
                    summary={
                      isLoading
                        ? null
                        : t.rich('toolbar.showing', {
                            shown: formatNumber(filteredTransactions.length, 0),
                            total: formatNumber(scheduledTransactions.length, 0),
                            b: (chunks) => <span className="font-medium">{chunks}</span>,
                          })
                    }
                    actions={
                      <button
                        type="button"
                        onClick={handleExport}
                        disabled={isLoading || filteredTransactions.length === 0}
                        className={`${LIST_TOOLBAR_BUTTON_CLASS} gap-1`}
                        title={t('toolbar.exportTitle')}
                      >
                        <DocumentArrowDownIcon className="w-4 h-4" aria-hidden="true" />
                        <span className="hidden sm:inline">{t('toolbar.exportButton')}</span>
                      </button>
                    }
                  />
                  {isLoading ? (
                    <LoadingSpinner text={t('page.loadingText')} />
                  ) : filteredTransactions.length === 0 && scheduledTransactions.length > 0 ? (
                    <NoMatchingSchedules
                      filters={filters}
                      onChange={setFilters}
                      countMatching={(state) => matchingFilters(state).length}
                    />
                  ) : (
                    <ScheduledTransactionList
                      transactions={filteredTransactions}
                      onEdit={openSchedule}
                      onEditOccurrence={handleEditOccurrence}
                      onPost={handlePost}
                      onRefresh={refreshData}
                      categoryColorMap={categoryColorMap}
                      categoryLabelMap={categoryLabelMap}
                      accountNameMap={accountNameMap}
                      highlightId={highlightId}
                      sort={listSort}
                      onSortChange={changeListSort}
                    />
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Calendar toolbar: the Table / Calendar switch at the
                    left-hand end, where the table's bar has it, and the month
                    navigation centred in the row from `sm` up. It sits on the
                    page rather than in a card, as the Transactions calendar's
                    toolbar does. */}
                <div className="mb-3 flex flex-wrap items-center gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr]">
                  <div className="flex items-center gap-2 sm:justify-self-start">
                    <ViewModeToggle value={viewMode} onChange={setViewMode} />
                  </div>
                  <CalendarMonthNav
                    month={format(calendarMonth, 'yyyy-MM')}
                    onMonthChange={(next) => setCalendarMonth(parseLocalDate(`${next}-01`))}
                    today={financialToday}
                  />
                </div>

                {/* Calendar View: the grid sits on the page, not in a card, so
                    its weekday row carries no fill, as the Transactions calendar's
                    does. */}
                <ScheduledCalendarGrid days={calendarDays} onSelect={openSchedule} />
              </>
            )}
          </>
        )}

        {/* Form Modal */}
        <Modal
          isOpen={showForm}
          onClose={handleFormClose}
          {...modalProps}
          maxWidth="6xl"
          className="p-6 !max-w-[69rem]"
          title={isEditing ? t('form.titleEdit') : t('form.titleNew')}
        >
          <ScheduledTransactionForm
            key={editingTransaction?.id || (createPrefill ? 'new-prefill' : 'new')}
            scheduledTransaction={editingTransaction}
            prefill={
              whatIfEdit
                ? { amount: whatIfEdit.amount, nextDueDate: whatIfEdit.date, frequency: whatIfEdit.frequency }
                : undefined
            }
            initialMode={createPrefill ? 'transfer' : undefined}
            initialAmount={createPrefill?.amount}
            initialTransferAccountId={createPrefill?.transferAccountId}
            onSuccess={handleFormSuccess}
            onCancel={handleFormClose}
            onDirtyChange={setFormDirty}
            submitRef={formSubmitRef}
          />
        </Modal>
        <UnsavedChangesDialog {...unsavedChangesDialog} />
      </main>

      {/* Occurrence Date Picker */}
      {datePicker.transaction && (
        <OccurrenceDatePicker
          isOpen={datePicker.isOpen}
          scheduledTransaction={datePicker.transaction}
          overrides={datePicker.overrides}
          onSelect={handleDatePickerSelect}
          onClose={handleDatePickerClose}
        />
      )}

      {/* Override Editor Dialog */}
      {overrideEditor.transaction && (
        <OverrideEditorDialog
          isOpen={overrideEditor.isOpen}
          scheduledTransaction={overrideEditor.transaction}
          overrideDate={overrideEditor.date}
          categories={categories}
          accounts={accounts}
          existingOverride={overrideEditor.existingOverride}
          prefillAmount={overrideEditor.prefillAmount}
          prefillDate={overrideEditor.prefillDate}
          loanOccurrence={overrideEditor.loanOccurrence}
          payrollDeductions={overrideEditor.payrollDeductions}
          onClose={handleOverrideEditorClose}
          onSave={handleOverrideEditorSave}
          onDeleted={refreshData}
          onCreateCategory={createCategoryFromTypedName}
        />
      )}

      {/* Post Transaction Dialog */}
      {postDialog.transaction && (
        <PostTransactionDialog
          isOpen={postDialog.isOpen}
          scheduledTransaction={postDialog.transaction}
          categories={categories}
          accounts={accounts}
          scheduledTransactions={scheduledTransactions}
          futureTransactions={futureTransactions}
          onClose={handlePostDialogClose}
          onPosted={handlePostDialogPosted}
          onCreateCategory={createCategoryFromTypedName}
        />
      )}
    </PageLayout>
  );
}
