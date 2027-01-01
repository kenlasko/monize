'use client';

import { CARD_CLASS } from '@/components/ui/Card';
import { useEffect, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { Modal } from '@/components/ui/Modal';
import { transactionModalProps } from '@/components/transactions/transaction-modal';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { PortfolioSummaryCard } from '@/components/investments/PortfolioSummaryCard';
import { PortfolioValueBackdrop } from '@/components/investments/PortfolioValueBackdrop';
import { PortfolioPerformanceCard } from '@/components/investments/PortfolioPerformanceCard';
import { UnlinkedTransfersCard } from '@/components/investments/UnlinkedTransfersCard';
import { GroupedHoldingsList } from '@/components/investments/GroupedHoldingsList';
import type { RecordOptionInsteadRequest } from '@/components/investments/ExpiredOptionAction';
import { AssetAllocationChart } from '@/components/investments/AssetAllocationChart';
import {
  EmployeeOptionsSection,
  type EmployeeOptionsSectionHandle,
} from '@/components/investments/employee-options/EmployeeOptionsSection';
import { InvestmentTransactionList } from '@/components/investments/InvestmentTransactionList';
import { ListBottomPager } from '@/components/ui/ListBottomPager';
import { NewTransactionButton } from '@/components/investments/NewTransactionButton';
import { RefreshPricesButton } from '@/components/investments/RefreshPricesButton';
import { InvestmentTransactionForm } from '@/components/investments/InvestmentTransactionForm';
import { investmentTransactionModalProps } from '@/components/investments/investment-transaction-modal';
import { CashFilterControls } from '@/components/investments/filters/CashFilterControls';
import { NoMatchingCash, NoMatchingTrades } from '@/components/investments/filters/NoMatchingInvestments';
import { useCashFilterOptions } from '@/hooks/useCashFilterOptions';
import {
  InvestmentValueChart,
  INVESTMENT_CHART_REFRESH_EVENT,
} from '@/components/investments/InvestmentValueChart';
import { TransactionList } from '@/components/transactions/TransactionList';
import { filteredRegisterColumns } from '@/components/transactions/register-columns';
import { cashFilterNames, isCashFiltered } from '@/lib/investment-register-filters';
import { ViewModeToggle } from '@/components/ui/ViewModeToggle';
import { useViewMode } from '@/store/viewModeStore';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useInvestmentData } from '@/hooks/useInvestmentData';
import { usePortfolioPeriodResults } from '@/hooks/usePortfolioPeriodResults';
import { PORTFOLIO_PERIOD_PRESETS } from '@/types/net-worth';
import { useBrokerageFilterOptions } from '@/hooks/useBrokerageFilterOptions';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { Account } from '@/types/account';
import { buildAccountFilterLabel } from '@/lib/account-utils';
import { useAccountSwitcherItems } from '@/hooks/useAccountSwitcherItems';
import { useHasMobileTabBar } from '@/hooks/useIsMobile';
import { useScrolledPast } from '@/hooks/useScrolledPast';
import { FloatingPageBar } from '@/components/layout/FloatingPageBar';
import { PinnedFiltersButton } from '@/components/filters/PinnedFiltersButton';
import { FloatingAddButton } from '@/components/layout/FloatingAddButton';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { isPortfolioPartial, portfolioPartialTotal } from '@/lib/net-worth-completeness';
import { portfolioHeadline, portfolioValueForShare, summaryAllocation } from '@/lib/portfolio-headline';
import { preferredCurrency } from '@/lib/default-currency';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { CollapsedHeaderSwitcher } from '@/store/mobileChromeStore';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import {
  InvestmentViewToggle,
  type InvestmentTransactionView,
} from '@/components/investments/InvestmentViewToggle';
import { PAGE_SIZE } from '@/lib/constants';
import { useMobileAddChoices } from '@/store/mobileAddActionStore';
import { useRetainScrollPosition } from '@/hooks/useRetainScrollPosition';
import { TransactionFormPlaceholder } from '@/components/transactions/TransactionFormPlaceholder';

/** The header switcher's row for "every investment account"; never an account id. */
const ALL_INVESTMENT_ACCOUNTS = '__all-investment-accounts__';

const TransactionForm = dynamic(() => import('@/components/transactions/TransactionForm').then(m => m.TransactionForm), { ssr: false, loading: TransactionFormPlaceholder });

// Calendar mode's whole tree, loaded only once a reader switches to it, so the
// register's first paint carries none of it.
const InvestmentCalendarView = dynamic(() => import('@/components/calendar/InvestmentCalendarView').then(m => m.InvestmentCalendarView), { ssr: false });


export default function InvestmentsPage() {
  return (
    <ProtectedRoute>
      <InvestmentsContent />
    </ProtectedRoute>
  );
}

function InvestmentsContent() {
  const t = useTranslations('investments');
  const tc = useTranslations('common');
  const ta = useTranslations('accountDetail');
  const tl = useTranslations('layout');
  const { formatCurrency } = useNumberFormat();
  // On a desktop, as soon as the account picker (the account names) has
  // scrolled behind the header, a bar carrying the same picker and Refresh
  // pins to the top of the page. Below `xl` the app header's collapsed title
  // carries the accounts instead.
  const hasMobileTabBar = useHasMobileTabBar();
  const [accountPickerRef, accountPickerScrolledAway] = useScrolledPast<HTMLDivElement>(!hasMobileTabBar);
  // The cash register below is the shared transactions list, so its pager
  // counts "transactions" out of that list's own catalog rather than a second
  // copy of the noun under `investments`.
  const tTx = useTranslations('transactions');
  const mainAccountName = useMainAccountName();
  const data = useInvestmentData();
  // An undo or a redo is a write that happened elsewhere, so it refreshes the
  // page the same way a write made here does -- both registers, the summary,
  // the allocation and the chart.
  const { refreshAfterWrite } = data;
  useOnUndoRedo(refreshAfterWrite);
  // An AI write (e.g. an investment transaction from the chat bubble) mutates
  // the same data as an undo/redo, so refresh the same way.
  useOnAiAction(refreshAfterWrite);
  const [transactionView, setTransactionView] = useLocalStorage<InvestmentTransactionView>('monize-investments-transaction-view', 'brokerage');
  const { view, setView } = useViewMode('investments');
  const financialToday = useFinancialToday();
  const weekStartsOn = (usePreferencesStore((s) => s.preferences?.weekStartsOn) ?? 1) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  // The day a trade started from the calendar is filed under. Cleared by every
  // other way of opening the form, so the remembered date keeps its usual job.
  const [createOnDate, setCreateOnDate] = useState<string | undefined>(undefined);
  // The account, option and action a "record an exercise or assignment
  // instead" opens the form on. Cleared with the date by every other way of
  // opening the form.
  const [recordOption, setRecordOption] = useState<RecordOptionInsteadRequest | undefined>(undefined);
  // Tracks whether the investment transaction form currently shows a currency
  // conversion section so the modal can be widened to fit it without scrolling.
  const [investmentFormNeedsConversion, setInvestmentFormNeedsConversion] = useState(false);

  // Load cash transactions when view changes
  useEffect(() => {
    data.loadCashTransactionsIfNeeded(transactionView);
  }, [transactionView, data.loadCashTransactionsIfNeeded]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the cash filter pickers offer: the payees and categories these cash
  // ledgers actually use. Keyed off the view being on screen rather than the
  // click that reaches it -- the view is remembered, so it is reachable
  // without one.
  // The brokerage filter offers what these accounts have actually traded, the
  // same way the cash filter's pickers do.
  const brokerageOptions = useBrokerageFilterOptions(data.selectedAccountIds);

  const cashFilterOptions = useCashFilterOptions(
    transactionView === 'cash',
    data.cashAccountIds,
  );

  // Reset the modal-width tracking whenever the investment transaction modal
  // closes (via cancel, success, escape, backdrop, or back button) so reopening
  // it starts at the default width without a flicker.
  const { close: closeTransactionForm, handleFormSuccess } = data;

  const closeInvestmentTransactionModal = useCallback(() => {
    setInvestmentFormNeedsConversion(false);
    closeTransactionForm();
  }, [closeTransactionForm]);

  const handleInvestmentTransactionSuccess = useCallback(() => {
    setInvestmentFormNeedsConversion(false);
    handleFormSuccess();
  }, [handleFormSuccess]);

  // The Refresh button has two effects: (a) refresh security prices in the DB
  // (existing flow that drives daily snapshots and Portfolio Summary) and
  // (b) tell the InvestmentValueChart to drop its sessionStorage entry and
  // re-fetch when it's currently rendering an intraday range. The chart
  // itself decides whether the event applies based on its active range.
  //
  // Scope the price refresh to the holdings currently visible on screen:
  // when an account filter is active we only refresh the IDs that show up
  // in portfolioSummary.holdings instead of every active security in the
  // user's catalog. With no filter we leave scope undefined so the hook
  // refreshes all eligible securities.
  const handleRefreshClick = useCallback(async () => {
    window.dispatchEvent(new Event(INVESTMENT_CHART_REFRESH_EVENT));
    const scope =
      data.selectedAccountIds.length > 0
        ? [
            ...new Set(
              (data.portfolioSummary?.holdings ?? []).map((h) => h.securityId),
            ),
          ]
        : undefined;
    await data.handleRefreshPrices(scope);
  }, [data]);

  const handleNewInvestmentTransaction = useCallback(() => {
    setCreateOnDate(undefined);
    setRecordOption(undefined);
    data.handleNewTransaction();
  }, [data]);

  // The panel owns the grant form; the New menu reaches it through this handle.
  const employeeOptionsRef = useRef<EmployeeOptionsSectionHandle>(null);
  const handleNewEmployeeOption = useCallback(() => employeeOptionsRef.current?.openGrantForm(), []);

  const handleNewCashTransaction = useCallback(() => {
    setCreateOnDate(undefined);
    setRecordOption(undefined);
    data.openCashCreate();
  }, [data]);

  // A day on the calendar starts a trade on that day: the brokerage register is
  // the one the calendar's own "New" belongs to.
  const handleCreateOnDay = useCallback((date: string) => {
    setCreateOnDate(date);
    setRecordOption(undefined);
    data.handleNewTransaction();
  }, [data]);

  // An expired option's "record an exercise or assignment instead": a new
  // entry on that account and option, dated the expiry.
  const handleRecordOptionInstead = useCallback((request: RecordOptionInsteadRequest) => {
    setCreateOnDate(request.date);
    setRecordOption(request);
    data.handleNewTransaction();
  }, [data]);

  // Symbols for what the scope holds now, so the calendar can name a security a
  // withheld value blames. The month's own rows name only what it traded, and an
  // unpriced holding is usually one it did not.
  const heldSecurityLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const holding of data.portfolioSummary?.holdings ?? []) {
      labels.set(holding.securityId, holding.symbol);
    }
    return labels;
  }, [data.portfolioSummary]);

  const handleTransactionViewChange = (view: InvestmentTransactionView) => {
    setTransactionView(view);
    if (view === 'cash') {
      data.setCashCurrentPage(1);
    }
  };

  const { handleDeleteTransaction: deleteTransaction } = data;
  const handleDeleteTransaction = useCallback((id: string) => {
    void deleteTransaction(id);
  }, [deleteTransaction]);

  // Display name for account selector (strip the localized " - Brokerage" suffix)
  const getAccountDisplayName = useCallback(
    (account: Account) =>
      account.accountSubType === 'INVESTMENT_BROKERAGE'
        ? mainAccountName(account.name, account.accountSubType)
        : account.name,
    [mainAccountName],
  );

  // Summary/allocation/chart titles show which accounts the filter covers.
  const accountFilterLabel = useMemo(() => {
    return buildAccountFilterLabel(
      data.selectedAccountIds,
      data.selectableAccounts,
      (a) => getAccountDisplayName(a as Account),
      tc,
    );
  }, [data.selectedAccountIds, data.selectableAccounts, tc, getAccountDisplayName]);

  // Below `xl`, once the title scrolls behind the app header, the header reads
  // "Investments - <the summary's bracket label>" and its caret narrows the
  // page to one account, or back to all of them. The menu marks the selection
  // as current only when it is one account or all of them; a hand-picked
  // handful has no single row to stand for it.
  const allAccountsSelected =
    data.selectedAccountIds.length === 0 ||
    data.selectableAccounts.every((a) => data.selectedAccountIds.includes(a.id));
  const headerCurrentId = allAccountsSelected
    ? ALL_INVESTMENT_ACCOUNTS
    : data.selectedAccountIds.length === 1
      ? data.selectedAccountIds[0]
      : '';
  const { handleAccountChange } = data;
  const headerAccountItems = useAccountSwitcherItems(
    data.selectableAccounts,
    headerCurrentId,
    getAccountDisplayName,
  );
  const collapsedSwitcher = useMemo<CollapsedHeaderSwitcher>(
    () => ({
      currentId: headerCurrentId,
      items: [
        { id: ALL_INVESTMENT_ACCOUNTS, primary: t('page.allInvestmentAccounts') },
        ...headerAccountItems,
      ],
      onSelect: (id: string) =>
        handleAccountChange(id === ALL_INVESTMENT_ACCOUNTS ? [] : [id]),
      triggerLabel: ta('header.switchAccount'),
      filterPlaceholder: ta('header.switchPlaceholder'),
      noMatchesLabel: ta('header.switchNoMatches'),
      tall: true,
    }),
    [headerCurrentId, headerAccountItems, handleAccountChange, t, ta],
  );

  // One account in view reports in its own currency, everywhere on the page.
  const singleAccountCurrency =
    data.selectedAccountIds.length === 1
      ? data.accounts.find(a => a.id === data.selectedAccountIds[0])?.currencyCode ?? null
      : null;

  // The pinned bar repeats the Portfolio Summary's Total Portfolio Value,
  // through the card's own derivation and under its completeness marker. No
  // summary yet is no figure, never a zero.
  const defaultCurrency = preferredCurrency(
    usePreferencesStore((s) => s.preferences?.defaultCurrency),
  );
  const floatingHeadline =
    data.portfolioSummary && !data.isSummaryLoading
      ? portfolioHeadline(
          data.portfolioSummary,
          singleAccountCurrency && singleAccountCurrency !== defaultCurrency
            ? singleAccountCurrency
            : null,
        )
      : null;

  // Asked once for the page: "Portfolio performance" lists every window, and
  // the value chart's figures for any range the batch covers are the same
  // answer. Two requests valued the same history twice, on the same event
  // loop, at the same moment (#1888).
  const periodResults = usePortfolioPeriodResults({
    periods: PORTFOLIO_PERIOD_PRESETS.join(','),
    accountIds:
      data.selectedAccountIds.length > 0 ? data.selectedAccountIds.join(',') : undefined,
    displayCurrency: singleAccountCurrency ?? undefined,
    reloadKey: data.writeRefreshKey,
  });

  useRetainScrollPosition(!data.isLoading);

  // The header's New Transaction is a menu, so the tab bar's add button offers
  // the same two kinds rather than assuming a brokerage one.
  const mobileAddChoices = useMemo(
    () => [
      {
        key: 'investment',
        label: t('newTransactionButton.investmentTransaction'),
        // Standing alone in the Money style's Common tasks, it says "New".
        taskLabel: t('newTransactionButton.newInvestmentTransaction'),
        run: handleNewInvestmentTransaction,
      },
      {
        key: 'cash',
        label: t('newTransactionButton.cashTransaction'),
        taskLabel: t('newTransactionButton.newCashTransaction'),
        run: handleNewCashTransaction,
      },
    ],
    [t, handleNewInvestmentTransaction, handleNewCashTransaction],
  );
  useMobileAddChoices(t('page.newTransaction'), mobileAddChoices);

  const refreshButton = (
    <RefreshPricesButton
      onClick={handleRefreshClick}
      isRefreshing={data.isRefreshingPrices}
      lastPriceUpdate={data.lastPriceUpdate}
    />
  );

  // One or more accounts, or all of them. The header shows the full field;
  // the desktop's pinned bar names the selection in its title and opens the
  // same picker from a caret beside it, so both choose the same way.
  const accountPicker = (
    <ReportAccountMultiSelect
      pick={data.accountPick}
      placeholder={t('page.allInvestmentAccounts')}
      ariaLabel={null}
      className="w-full"
    />
  );

  // The header's account picker and price refresh. The picker is what the
  // desktop's pinned bar watches: once its account names have scrolled behind
  // the app header, the bar takes over.
  const accountControls = (
    <div ref={accountPickerRef} className="flex items-stretch gap-3 w-full sm:w-auto">
      <div className="flex-1 sm:flex-none sm:w-64 min-w-0">{accountPicker}</div>
      {refreshButton}
    </div>
  );

  return (
    <PageLayout>
      <main className="px-(--page-gutter) pt-6 pb-8">
        <div className="sm:px-0">
          <PageHeader
            title={t('page.title')}
            subtitle={t('page.subtitle')}
            help='investments'
            collapsedContext={accountFilterLabel}
            collapsedSwitcher={collapsedSwitcher}
            // Its own pinned bar below carries the accounts, value and "+".
            floatingBar={false}
            actions={accountControls}
            primaryAction={
              <NewTransactionButton
                onNewInvestment={handleNewInvestmentTransaction}
                onNewCash={handleNewCashTransaction}
                onNewEmployeeOption={handleNewEmployeeOption}
              />
            }
          />
          {!hasMobileTabBar && (
            <FloatingPageBar visible={accountPickerScrolledAway} testId="investments-floating-bar">
              <div className="flex items-center justify-between gap-3 py-2">
                {/* "Investments - <the Portfolio Summary's bracket label>", then
                    a caret that opens the same multi-account picker. */}
                <div className="flex min-w-0 items-center gap-1">
                  <p
                    data-testid="investments-floating-title"
                    className="truncate text-base font-semibold text-gray-900 dark:text-gray-100"
                  >
                    {tl('pageHeader.collapsedTitleWithContext', {
                      title: t('page.title'),
                      context: accountFilterLabel,
                    })}
                  </p>
                  <div className="flex-shrink-0">
                    <ReportAccountMultiSelect
                      pick={data.accountPick}
                      variant="caret"
                      ariaLabel={t('page.chooseAccounts')}
                    />
                  </div>
                </div>
                <div className="flex flex-shrink-0 items-center gap-3">
                  {refreshButton}
                  {floatingHeadline && (
                    <span
                      data-testid="investments-floating-value"
                      title={
                        isPortfolioPartial(floatingHeadline.completeness)
                          ? t('portfolioSummary.knownPortfolioSubtotal')
                          : t('portfolioSummary.totalPortfolioValue')
                      }
                      className="whitespace-nowrap text-base font-semibold text-gray-900 sm:text-lg dark:text-gray-100"
                    >
                      <PartialTotal
                        total={portfolioPartialTotal(
                          floatingHeadline.value,
                          floatingHeadline.completeness,
                        )}
                        displayCurrency={floatingHeadline.currencyCode ?? defaultCurrency}
                      >
                        {floatingHeadline.currencyCode
                          ? `${formatCurrency(floatingHeadline.value, floatingHeadline.currencyCode)} ${floatingHeadline.currencyCode}`
                          : formatCurrency(floatingHeadline.value)}
                      </PartialTotal>
                    </span>
                  )}
                  <PinnedFiltersButton />
                  <FloatingAddButton />
                </div>
              </div>
            </FloatingPageBar>
          )}

          {/* Measured on the page, not the window: the docked filter panel
              takes 376px of it, and two cards laid out for the window then
              printed their figures over each other. */}
          <div className="@container">
          {/* Summary and allocation, in one row: what the portfolio is worth
              beside how it is spread. On a narrow page the two stack in that
              order. */}
          <div className="grid grid-cols-1 @min-[56rem]:grid-cols-2 gap-6 mb-6">
            <PortfolioSummaryCard
              summary={data.portfolioSummary}
              isLoading={data.isSummaryLoading}
              singleAccountCurrency={
                data.selectedAccountIds.length === 1
                  ? data.accounts.find(a => a.id === data.selectedAccountIds[0])?.currencyCode ?? null
                  : null
              }
              titleSuffix={accountFilterLabel}
              // The picker in the header above feeds this summary, so a
              // withheld return may offer leaving an account out as a repair.
              hasAccountFilter
              // The selected accounts' whole history, faintly behind the
              // headline in the Folio and Pebble styles; it follows the
              // picker and is asked again after a write or a price refresh.
              valueBackdrop={
                <PortfolioValueBackdrop
                  accountIds={data.selectedAccountIds}
                  displayCurrency={singleAccountCurrency}
                  refreshKey={data.writeRefreshKey}
                />
              }
            />
            <AssetAllocationChart
              allocation={data.portfolioSummary ? summaryAllocation(data.portfolioSummary) : null}
              isLoading={data.isSummaryLoading}
              singleAccountCurrency={
                data.selectedAccountIds.length === 1
                  ? data.accounts.find(a => a.id === data.selectedAccountIds[0])?.currencyCode ?? null
                  : null
              }
              holdingsByAccount={data.portfolioSummary?.holdingsByAccount}
              titleSuffix={accountFilterLabel}
              accountIds={data.selectedAccountIds}
            />
          </div>

          {/* The value series and what the investments earned from it, in one
              row: the reader sees the shape of the portfolio's value beside
              the trailing returns that shape produced. The right column is the
              narrow one -- six label/figure rows need far less width than a
              chart -- and on a narrow page the two stack in that same order. */}
          <div className="grid grid-cols-1 @min-[56rem]:grid-cols-[3fr_1fr] gap-6 mb-6">
            <InvestmentValueChart
              accountIds={data.selectedAccountIds}
              refreshKey={data.writeRefreshKey}
              displayCurrency={singleAccountCurrency}
              titleSuffix={accountFilterLabel}
              periodResults={periodResults}
            />
            {/* What the INVESTMENTS earned over each trailing period, with
                deposits, withdrawals and idle cash taken out. */}
            <PortfolioPerformanceCard
              accountIds={data.selectedAccountIds}
              reloadKey={data.writeRefreshKey}
              displayCurrency={singleAccountCurrency}
              periodResults={periodResults}
            />
          </div>
          </div>

          {/* A transfer entered twice, once per account, and never paired: the
              receiving position cannot take the cost the sending one gave up,
              so its basis reads unknown. Above the holdings because that is
              the list the unknown shows up in. Renders nothing when there is
              nothing to suggest. */}
          <div className="mb-6 empty:mb-0">
            <UnlinkedTransfersCard
              accountIds={data.selectedAccountIds}
              reloadKey={data.writeRefreshKey}
              onLinked={data.refreshAfterWrite}
            />
          </div>

          {/* Holdings List */}
          <div className="mb-6">
            <GroupedHoldingsList
              holdingsByAccount={data.portfolioSummary?.holdingsByAccount || []}
              isLoading={data.isSummaryLoading}
              totalPortfolioValue={portfolioValueForShare(data.portfolioSummary)}
              onSecurityClick={data.handleSecurityClick}
              onCashClick={data.handleCashClick}
              onOptionWritten={data.refreshAfterWrite}
              onRecordOptionInstead={handleRecordOptionInstead}
            />
          </div>

          <div className="mb-6 empty:mb-0">
            <EmployeeOptionsSection
              ref={employeeOptionsRef}
              accountIds={data.selectedAccountIds}
              refreshKey={data.writeRefreshKey}
              onChanged={data.refreshAfterWrite}
            />
          </div>

          {/* The two registers, or the month calendar standing in for both.
              Everything above this point is the same either way. */}
          {view === 'calendar' && (
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {t('transactionList.title')}
                </h3>
              </div>
              <InvestmentCalendarView
                accounts={data.allAccounts.length > 0 ? data.allAccounts : data.accounts}
                brokerageAccountIds={data.selectedAccountIds}
                cashAccountIds={data.cashAccountIds}
                heldSecurityLabels={heldSecurityLabels}
                weekStartsOn={weekStartsOn}
                today={financialToday}
                displayCurrency={
                  data.selectedAccountIds.length === 1
                    ? data.accounts.find(a => a.id === data.selectedAccountIds[0])?.currencyCode ?? null
                    : null
                }
                onEditInvestment={data.handleEditTransaction}
                onEditCashTransaction={data.handleEditCashTransaction}
                onCreateOnDay={handleCreateOnDay}
                refreshKey={data.writeRefreshKey}
                viewToggle={<ViewModeToggle value={view} onChange={setView} />}
              />
            </div>
          )}

          {/* Brokerage Transactions */}
          {view === 'table' && transactionView === 'brokerage' && (
            <>
              <div>
                <InvestmentTransactionList
                  transactions={data.transactions}
                  accounts={data.accounts}
                  isLoading={data.isLoading}
                  onDelete={handleDeleteTransaction}
                  onEdit={data.handleEditTransaction}
                  onDuplicate={data.handleDuplicateTransaction}
                  onStatusChanged={data.handleFormCreateAndNew}
                  filters={data.transactionFilters}
                  onFiltersChange={data.handleFiltersChange}
                  chargeReviewScope={{
                    accountIds:
                      data.selectedAccountIds.length > 0
                        ? data.selectedAccountIds.join(',')
                        : undefined,
                  }}
                  availableSecurities={brokerageOptions.securities}
                  searchInterpretation={data.transactionsSearchInterpretation}
                  availableActions={brokerageOptions.actions}
                  viewToggle={
                    <InvestmentViewToggle
                      value={transactionView}
                      onChange={handleTransactionViewChange}
                    />
                  }
                  viewModeToggle={<ViewModeToggle value={view} onChange={setView} />}
                  currentPage={data.currentPage}
                  totalPages={data.pagination?.totalPages ?? 1}
                  totalItems={data.pagination?.total ?? 0}
                  matching={data.transactionsMatching}
                  pageSize={PAGE_SIZE}
                  onPageChange={data.goToPage}
                  sort={data.brokerageSort}
                  rowsSort={data.transactionsSort}
                  onSortChange={data.handleBrokerageSortChange}
                  noMatchState={
                    <NoMatchingTrades
                      filters={data.transactionFilters}
                      onChange={data.handleFiltersChange}
                      accountIds={data.selectedAccountIds}
                    />
                  }
                />
              </div>
              <ListBottomPager
                currentPage={data.currentPage}
                totalPages={data.pagination?.totalPages}
                totalItems={data.pagination?.total}
                pageSize={PAGE_SIZE}
                onPageChange={data.goToPage}
                itemName={t('transactionList.itemNamePlural')}
                totalLabel={t('transactionList.totalCount', {
                  count: data.pagination?.total ?? 0,
                })}
              />
            </>
          )}

          {/* Cash Transactions */}
          {view === 'table' && transactionView === 'cash' && (
            <>
            <div className={CARD_CLASS}>
              <div className="px-3 pt-3 sm:px-4 sm:pt-4 flex flex-wrap justify-between items-center gap-2">
                <div className="flex items-center gap-3">
                  <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                    {t('transactionList.title')}
                  </h3>
                  <InvestmentViewToggle
                    value={transactionView}
                    onChange={handleTransactionViewChange}
                  />
                </div>
              </div>

              <CashFilterControls
                value={data.cashFilters}
                onChange={data.setCashFilters}
                options={cashFilterOptions}
                searchInterpretation={data.cashSearchInterpretation}
                matching={data.cashTransactionsLoading ? null : (data.cashPagination?.total ?? null)}
              />

              <div className="mt-3 sm:mt-4" />
              {data.cashTransactionsLoading && data.cashTransactions.length === 0 ? (
                <LoadingSpinner text={t('page.loadingCashTransactions')} />
              ) : (
                <TransactionList
                  densityView="investments"
                  viewToggle={<ViewModeToggle value={view} onChange={setView} />}
                  transactions={data.cashTransactions}
                  onEdit={data.handleEditCashTransaction}
                  onRefresh={data.refreshAfterWrite}
                  onTransactionUpdate={data.handleCashTransactionUpdate}
                  currentPage={data.cashCurrentPage}
                  totalPages={data.cashPagination?.totalPages ?? 1}
                  totalItems={data.cashPagination?.total ?? 0}
                  pageSize={PAGE_SIZE}
                  onPageChange={data.goToCashPage}
                  startingBalance={data.cashAccountIds.length === 1 ? (data.cashStartingBalance ?? 0) : undefined}
                  // Several accounts have no balance here in any currency, so there
                  // is none to say how to get back.
                  startingBalanceWithheld={
                    data.cashAccountIds.length === 1 ? data.cashStartingBalanceWithheld : undefined
                  }
                  startingBalanceBasis={data.cashStartingBalanceBasis}
                  isSingleAccountView={data.cashAccountIds.length === 1}
                  filteredColumns={filteredRegisterColumns(cashFilterNames(data.cashFilters))}
                  sort={data.cashSort}
                  rowsSort={data.cashRowsSort}
                  onSortChange={data.handleCashSortChange}
                  emptyState={
                    data.cashPagination?.total === 0 && isCashFiltered(data.cashFilters) ? (
                      <NoMatchingCash
                        filters={data.cashFilters}
                        onChange={data.setCashFilters}
                        accountIds={data.cashAccountIds}
                      />
                    ) : undefined
                  }
                />
              )}
            </div>
            <ListBottomPager
              currentPage={data.cashCurrentPage}
              totalPages={data.cashPagination?.totalPages}
              totalItems={data.cashPagination?.total}
              pageSize={PAGE_SIZE}
              onPageChange={data.goToCashPage}
              itemName={tTx('list.itemNamePlural')}
              totalLabel={tTx('page.totalCount', {
                count: data.cashPagination?.total ?? 0,
              })}
            />
            </>
          )}

          {/* Footer note for auto-generated symbols */}
          <div className="mt-8 pt-4 border-t border-gray-200 dark:border-gray-700">
            <p className="text-xs text-gray-400 dark:text-gray-500">
              {t('page.autoGeneratedSymbolNote')}
            </p>
          </div>
        </div>
      </main>

      {/* Transaction Form Modal */}
      <Modal
        isOpen={data.showTransactionForm}
        onClose={closeInvestmentTransactionModal}
        {...investmentTransactionModalProps(investmentFormNeedsConversion)}
        {...data.modalProps}
        title={
          data.editingTransaction
            ? t('page.editTransaction')
            : data.duplicatingTransaction
              ? t('page.duplicateInvestmentTransaction')
              : t('page.newInvestmentTransaction')
        }>
        <InvestmentTransactionForm
          key={`${data.editingTransaction?.id ?? 'new'}-${createOnDate ?? ''}-${recordOption?.securityId ?? ''}`}
          accounts={data.accounts}
          allAccounts={data.allAccounts}
          transaction={data.editingTransaction}
          duplicateFrom={data.duplicatingTransaction}
          defaultAccountId={recordOption?.accountId ?? data.getSelectedBrokerageAccountId()}
          defaultSecurityId={recordOption?.securityId}
          defaultAction={recordOption?.action}
          onEditLinked={data.handleEditTransaction}
          defaultDate={createOnDate}
          onSuccess={handleInvestmentTransactionSuccess}
          onCreateAndNew={data.handleFormCreateAndNew}
          onCancel={closeInvestmentTransactionModal}
          onDirtyChange={data.setFormDirty}
          onConversionStateChange={setInvestmentFormNeedsConversion}
          submitRef={data.formSubmitRef}
        />
      </Modal>
      <UnsavedChangesDialog {...data.unsavedChangesDialog} />

      {/* Cash Transaction Form Modal */}
      <Modal isOpen={data.showCashForm} onClose={data.closeCash} {...transactionModalProps} {...data.cashModalProps} title={data.editingCashTransaction ? t('page.editTransaction') : t('page.newTransaction')}>
        <TransactionForm
          key={`${data.editingCashTransaction?.id || 'new-cash'}-${createOnDate ?? ''}`}
          transaction={data.editingCashTransaction}
          defaultDate={createOnDate}
          defaultAccountId={data.cashAccountIds.length > 0 ? data.cashAccountIds[0] : undefined}
          onSuccess={data.handleCashFormSuccess}
          onCreateAndNew={data.handleCashFormCreateAndNew}
          onCancel={data.closeCash}
          onDirtyChange={data.setCashFormDirty}
          submitRef={data.cashFormSubmitRef}
          onDeliveriesChanged={data.refreshAfterWrite}
        />
      </Modal>
      <UnsavedChangesDialog {...data.cashUnsavedChangesDialog} />
    </PageLayout>
  );
}
