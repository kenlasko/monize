'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { subMonths, format } from 'date-fns';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import { useOnAutoPriceRefresh } from '@/hooks/useOnAutoPriceRefresh';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/authStore';
import { usePreferencesStore } from '@/store/preferencesStore';
import { GettingStarted } from '@/components/dashboard/GettingStarted';
import {
  DashboardWidgetContext,
  delegateDashboardWidgets,
  nextWidgetInstanceKey,
  type DashboardWidgetId,
} from '@/components/dashboard/widget-registry';
import { useWidgetName } from '@/components/dashboard/widget-glyphs';
import {
  defaultLayoutItem,
  fitsWidth,
  layoutReducer,
  moveIntoGap,
  resolveDashboardLayout,
  type RowGap,
  type WidgetHeight,
  type WidgetWidth,
} from '@/components/dashboard/dashboard-layout';
import { DashboardGrid, type DashboardGridEditing } from '@/components/dashboard/DashboardGrid';
import { KnownAccountIdsContext } from '@/hooks/useWidgetConfig';
import { useDashboardLayoutDraft } from '@/hooks/useDashboardLayoutDraft';
import { useGridReorder } from '@/hooks/useGridReorder';
import { accountsApi } from '@/lib/accounts';
import { institutionsApi } from '@/lib/institutions';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { investmentsApi } from '@/lib/investments';
import { netWorthApi } from '@/lib/net-worth';
import { invalidateCache } from '@/lib/apiCache';
import { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import { countLogicalAccounts } from '@/lib/account-utils';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { TopMover, PortfolioValuation, FavouriteSecurityQuote } from '@/types/investment';
import { MonthlyNetWorth } from '@/types/net-worth';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { HOVER_TOOLBAR_BUTTON } from '@/components/ui/Card';
import { Cog6ToothIcon } from '@heroicons/react/24/outline';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { usePriceRefresh } from '@/hooks/usePriceRefresh';
import { createLogger } from '@/lib/logger';
import { incompleteHoldingAccountIds as incompleteHoldingAccountIdsOf } from '@/lib/logical-accounts';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { TourBanner } from '@/components/dashboard/TourBanner';
import { DashboardHero } from '@/components/dashboard/DashboardHero';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { rangeAnchor } from '@/lib/date-range';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { greetingPeriod } from '@/lib/greeting';

const logger = createLogger('Dashboard');

// Edit mode's parts load on demand, behind `editing` (and the hero dialog
// behind its own open flag), so the dashboard's first load does not grow.
const DashboardEditBar = dynamic(
  () => import('@/components/dashboard/DashboardEditBar').then((m) => m.DashboardEditBar),
  { ssr: false },
);
const WidgetEditOverlay = dynamic(
  () => import('@/components/dashboard/WidgetEditOverlay').then((m) => m.WidgetEditOverlay),
  { ssr: false },
);
const WidgetPlaceholder = dynamic(
  () => import('@/components/dashboard/WidgetEditOverlay').then((m) => m.WidgetPlaceholder),
  { ssr: false },
);
const WidgetDragChip = dynamic(
  () => import('@/components/dashboard/WidgetEditOverlay').then((m) => m.WidgetDragChip),
  { ssr: false },
);
const AddWidgetDialog = dynamic(
  () => import('@/components/dashboard/AddWidgetDialog').then((m) => m.AddWidgetDialog),
  { ssr: false },
);
const AddWidgetTile = dynamic(
  () => import('@/components/dashboard/AddWidgetDialog').then((m) => m.AddWidgetTile),
  { ssr: false },
);
const AddWidgetSlot = dynamic(
  () => import('@/components/dashboard/AddWidgetDialog').then((m) => m.AddWidgetSlot),
  { ssr: false },
);
const DashboardHeroSettingsModal = dynamic(
  () => import('@/components/dashboard/DashboardHeroSettingsModal').then((m) => m.DashboardHeroSettingsModal),
  { ssr: false },
);
const UnsavedChangesDialog = dynamic(
  () => import('@/components/ui/UnsavedChangesDialog').then((m) => m.UnsavedChangesDialog),
  { ssr: false },
);

export default function DashboardPage() {
  return (
    <ProtectedRoute>
      <DashboardContent />
    </ProtectedRoute>
  );
}

function DashboardContent() {
  const t = useTranslations('dashboard');
  const user = useAuthStore((s) => s.user);
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  const isDelegateView = !!actingAsUserId;
  const delegateSections = useAuthStore((s) => s.delegateSections);
  const delegateBills = !!delegateSections?.bills;
  // The acting-as context is rehydrated from localStorage; running the
  // owner-only data load before that completes would spuriously 403 a
  // delegate on the owner endpoints (and then re-run with the right
  // path), so wait until the store has hydrated before firing.
  const authHydrated = useAuthStore((s) => s._hasHydrated);
  const dashboardWidgets = usePreferencesStore((s) => s.preferences?.dashboardWidgets);
  const dashboardWidgetConfig = usePreferencesStore((s) => s.preferences?.dashboardWidgetConfig);
  const timezonePref = usePreferencesStore((s) => s.preferences?.timezone);
  const today = useFinancialToday();
  const formatChartDate = useChartDateFormat();
  // The moment the page opened, read once: the greeting does not change under
  // the reader while the page stays open.
  const [openedAt] = useState(() => new Date());

  const [accounts, setAccounts] = useState<Account[]>([]);
  // Open and closed accounts alike, for the widgets that must see a closed
  // account still holding a balance (credit utilization). Every other widget
  // reads `accounts`, the open ones.
  const [accountsWithClosed, setAccountsWithClosed] = useState<Account[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [scheduledTransactions, setScheduledTransactions] = useState<ScheduledTransaction[]>([]);
  const [topMovers, setTopMovers] = useState<TopMover[]>([]);
  const [portfolioValuation, setPortfolioValuation] = useState<PortfolioValuation | null>(null);
  const [hasInvestments, setHasInvestments] = useState(false);
  const [netWorthData, setNetWorthData] = useState<MonthlyNetWorth[]>([]);
  // The net worth request failed: `netWorthData` is then empty, which is not
  // the answer "no history yet" and must not be shown as one.
  const [netWorthFailed, setNetWorthFailed] = useState(false);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [scheduledFailed, setScheduledFailed] = useState(false);
  const [favouriteSecurities, setFavouriteSecurities] = useState<FavouriteSecurityQuote[]>([]);
  const [hasSecurities, setHasSecurities] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  // Set once the accounts have loaded; a widget drops saved ids outside them.
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  // The portfolio valuation loads after `isLoading` clears (below). The hero
  // holds only its "invested" figure on this, and the automatic price refresh
  // waits for it so the two do not compete for the server.
  const [investmentSummaryLoading, setInvestmentSummaryLoading] = useState(false);
  // Bumped when a price refresh wrote new prices. The hero's portfolio set and
  // the Portfolio Value widget fetch their own valuations and series, and
  // re-ask only when this moves, as the Investments page's charts do.
  const [priceRefreshKey, setPriceRefreshKey] = useState(0);
  const layoutDraft = useDashboardLayoutDraft();
  // A delegate never enters edit mode (DASH-9).
  const editing = layoutDraft.editing && !isDelegateView;
  const [showAddWidget, setShowAddWidget] = useState(false);
  // The row gap the Add dialog was opened from; null from the end tile or the bar.
  const [addGap, setAddGap] = useState<RowGap | null>(null);
  const [showHeroSettings, setShowHeroSettings] = useState(false);
  // The latest change (move, add, remove, resize), for the grid's polite live region.
  const [announcement, setAnnouncement] = useState('');
  const gearRef = useRef<HTMLButtonElement>(null);
  // Leaving edit mode, by any way out, hands focus back to the gear that
  // entered it, rather than to the page body with the bar that held it.
  const wasEditingRef = useRef(false);
  useEffect(() => {
    if (wasEditingRef.current && !editing) gearRef.current?.focus();
    wasEditingRef.current = editing;
  }, [editing]);

  const knownAccountIds = useMemo(
    () => (accountsLoaded ? new Set(accountsWithClosed.map((a) => a.id)) : null),
    [accountsLoaded, accountsWithClosed],
  );

  const brokerageMarketValues = useMemo(() => {
    const map = new Map<string, number>();
    if (!portfolioValuation) return map;
    for (const accountHoldings of portfolioValuation.holdingsByAccount) {
      // Unrounded where the server sends it, so the totals that add accounts
      // are read once (INV-REPORT-005); every cell rounds it as it formats.
      map.set(
        accountHoldings.accountId,
        accountHoldings.unroundedMarketValue ?? accountHoldings.totalMarketValue,
      );
    }
    return map;
  }, [portfolioValuation]);

  const unpricedHoldingCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!portfolioValuation) return map;
    for (const accountHoldings of portfolioValuation.holdingsByAccount) {
      map.set(accountHoldings.accountId, accountHoldings.unpricedHoldingsCount ?? 0);
    }
    return map;
  }, [portfolioValuation]);

  const incompleteHoldingAccountIds = useMemo(
    () => incompleteHoldingAccountIdsOf(portfolioValuation?.holdingsByAccount),
    [portfolioValuation],
  );

  const reloadInvestmentWidgets = useCallback(async () => {
    setPriceRefreshKey((key) => key + 1);
    // Favourite securities can exist without investment accounts, so always
    // refresh them; top movers only apply when there are holdings.
    invalidateCache('investments:favouriteSecurities');
    const favouritesPromise = investmentsApi
      .getFavouriteSecurities()
      .then(setFavouriteSecurities)
      .catch(() => {});
    if (hasInvestments) {
      // The investment accounts' share of every month is valued from the new
      // prices, so the net worth history the widgets read is asked again. A
      // failed reload keeps what is on screen rather than calling it missing.
      const netWorthPromise = netWorthApi
        .getMonthly({
          startDate: format(subMonths(rangeAnchor({ today }), 12), 'yyyy-MM-dd'),
          endDate: today,
        })
        .then((netWorth) => {
          setNetWorthData(netWorth);
          setNetWorthFailed(false);
        })
        .catch((error) => {
          logger.error('Failed to reload net worth history:', error);
        });
      try {
        const [moversData, portfolio] = await Promise.all([
          investmentsApi.getTopMovers(),
          // A failed valuation keeps the one on screen: it is still a
          // valuation, an older one, and this reload follows a price refresh
          // (often the unattended one) that nobody is waiting on.
          investmentsApi.getPortfolioValuation().catch(() => undefined),
        ]);
        setTopMovers(moversData);
        if (portfolio !== undefined) setPortfolioValuation(portfolio);
      } catch {
        // Silently fail
      }
      await netWorthPromise;
    }
    await favouritesPromise;
  }, [hasInvestments, today]);

  const { isRefreshing, triggerManualRefresh, triggerAutoRefresh } = usePriceRefresh({
    onRefreshComplete: reloadInvestmentWidgets,
    // Until the page and its valuation are in, as the refresh on load waits.
    holdAutomaticRefresh: isLoading || investmentSummaryLoading,
  });
  // The automatic refresh (this page's own on load, then every 15 minutes
  // while the site is open) reloads the same widgets, in the background.
  useOnAutoPriceRefresh(reloadInvestmentWidgets);

  // A change of who the dashboard is loaded for shows the spinner again; set
  // during render rather than in the effect that reloads it.
  const requestKey = `${authHydrated}|${isDelegateView}|${delegateBills}`;
  const [loadingKey, setLoadingKey] = useState(requestKey);
  if (loadingKey !== requestKey) {
    setLoadingKey(requestKey);
    // Another view's accounts are not this view's filter.
    setAccountsLoaded(false);
    if (authHydrated) setIsLoading(true);
  }

  // The effect's load: the state already says loading.
  const fetchDashboardData = useCallback(() => {
    // Writes live in `run` so they land after the request, not during the effect.
    const run = async () => {
      if (!authHydrated) return;
      try {
        // Phase 1: a delegate only sees the Favourite Accounts widget, and the
        // other dashboard endpoints are not delegate-accessible. Load just the
        // (server-filtered) accounts and stop.
        if (isDelegateView) {
          const delegateAccounts = await accountsApi.getAll().catch((error) => {
            logger.error('Failed to load delegate accounts:', error);
            return null;
          });
          setAccountsFailed(delegateAccounts === null);
          setAccounts(delegateAccounts ?? []);
          setAccountsWithClosed(delegateAccounts ?? []);
          // A failed load leaves the known ids unknown, so no saved id is filtered.
          setAccountsLoaded(delegateAccounts !== null);
          setInstitutions([]);
          // 3C: when the owner granted the Bills & Deposits section, the
          // scheduled endpoint is delegate-reachable (server-filtered to the
          // delegate's readable accounts) so the widget can render.
          // A stale flag from the owner's view must not outlive the switch.
          if (!delegateBills) setScheduledFailed(false);
          if (delegateBills) {
            try {
              const sched = await scheduledTransactionsApi.getAll();
              setScheduledTransactions(sched);
              setScheduledFailed(false);
            } catch (error) {
              logger.error('Failed to load delegate scheduled data:', error);
              setScheduledFailed(true);
            }
          }
          setIsLoading(false);
          return;
        }

        const twelveMonthsAgo = format(subMonths(rangeAnchor({ today }), 12), 'yyyy-MM-dd');

        const [accountsData, scheduledData, netWorth, favouriteSecs, securitiesList, institutionsData] = await Promise.all([
          // Each source fails on its own: a lost accounts call must not blank
          // the bills, and neither may read as "none yet".
          accountsApi.getAll(true).catch((error) => {
            logger.error('Failed to load accounts:', error);
            return null;
          }),
          scheduledTransactionsApi.getAll().catch((error) => {
            logger.error('Failed to load scheduled transactions:', error);
            return null;
          }),
          netWorthApi.getMonthly({ startDate: twelveMonthsAgo, endDate: today }).catch((error) => {
            logger.error('Failed to load net worth history:', error);
            return null;
          }),
          investmentsApi.getFavouriteSecurities().catch(() => [] as FavouriteSecurityQuote[]),
          investmentsApi.getSecurities().catch(() => []),
          institutionsApi.getAll().catch((error) => {
            logger.error('Failed to load institutions for their logos:', error);
            return [] as Institution[];
          }),
        ]);

        setAccountsFailed(accountsData === null);
        setScheduledFailed(scheduledData === null);
        setAccountsWithClosed(accountsData ?? []);
        setAccounts((accountsData ?? []).filter((a: Account) => !a.isClosed));
        setAccountsLoaded(accountsData !== null);
        setInstitutions(institutionsData);
        setScheduledTransactions(scheduledData ?? []);
        setNetWorthData(netWorth ?? []);
        setNetWorthFailed(netWorth === null);
        setFavouriteSecurities(favouriteSecs);
        setHasSecurities(securitiesList.length > 0);

        // A failed accounts call says nothing about investments: leave
        // `hasInvestments` and the portfolio widgets as they were, and let
        // each widget that reads accounts show its own failed state.
        if (accountsData === null) return;

        const allInvestmentAccounts = accountsData.filter(
          (a: Account) => a.accountType === 'INVESTMENT',
        );
        const investmentAccounts = allInvestmentAccounts.filter((a) => !a.isClosed);
        // A linked pair is one investment account, not two.
        const investmentAccountCount = countLogicalAccounts(investmentAccounts);
        const hasInvestmentAccounts = investmentAccountCount > 0;
        // A closed account may still hold securities, which only the valuation
        // knows, so a user with no open one waits for its answer below.
        const onlyClosed = !hasInvestmentAccounts && allInvestmentAccounts.length > 0;
        if (!onlyClosed) setHasInvestments(hasInvestmentAccounts);

        // Load investment data directly so it appears even when price refresh is
        // skipped (outside market hours, cooldown active, etc.)
        if (allInvestmentAccounts.length > 0) {
          setInvestmentSummaryLoading(true);
          const loadPortfolio = Promise.all([
            investmentsApi.getTopMovers().catch(() => [] as TopMover[]),
            investmentsApi.getPortfolioValuation().catch(() => null),
          ])
            .then(([moversData, portfolio]) => {
              setTopMovers(moversData);
              setPortfolioValuation(portfolio);
              // A valuation that failed says nothing about what is held: the
              // portfolio widgets then show their own failed state.
              if (onlyClosed) {
                setHasInvestments(portfolio === null || portfolio.holdingsByAccount.length > 0);
              }
            })
            .finally(() => setInvestmentSummaryLoading(false));
          if (onlyClosed) await loadPortfolio;
        } else {
          setInvestmentSummaryLoading(false);
        }
      } catch (error) {
        logger.error('Failed to load dashboard data:', error);
      } finally {
        setIsLoading(false);
      }
    };
    return run();
  }, [authHydrated, isDelegateView, delegateBills, today]);

  const loadDashboardData = useCallback(() => {
    if (authHydrated) setIsLoading(true);
    return fetchDashboardData();
  }, [authHydrated, fetchDashboardData]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  useOnUndoRedo(loadDashboardData);
  // An AI write (e.g. a transaction created from the chat bubble) changes the
  // dashboard's totals and recent activity, so refresh the same way.
  useOnAiAction(loadDashboardData);

  useEffect(() => {
    if (hasInvestments && !isLoading && !investmentSummaryLoading) {
      triggerAutoRefresh();
    }
  }, [hasInvestments, isLoading, investmentSummaryLoading, triggerAutoRefresh]);

  // The accounts the hero's portfolio set offers, as the Portfolio Value
  // widget offers them.
  const portfolioAccounts = useMemo(
    () => accounts.filter((a) => a.accountType === 'INVESTMENT'),
    [accounts],
  );

  const widgetContext: DashboardWidgetContext = {
    accounts,
    accountsWithClosed,
    scheduledTransactions,
    topMovers,
    favouriteSecurities,
    netWorthData,
    netWorthFailed,
    accountsFailed,
    scheduledFailed,
    brokerageMarketValues,
    unpricedHoldingCounts,
    incompleteHoldingAccountIds,
    institutions,
    isLoading,
    hasInvestments,
    hasSecurities,
    isRefreshing,
    onRefresh: triggerManualRefresh,
    priceRefreshKey,
    onAccountsChanged: loadDashboardData,
  };

  // Delegates always get the fixed delegate layout at default sizes (the
  // stored preferences are the owner's); everyone else gets their own
  // configured layout, falling back to the default when they never customized.
  const storedLayout = useMemo(
    () =>
      isDelegateView
        ? delegateDashboardWidgets(delegateSections).map((w) => defaultLayoutItem(w.id))
        : resolveDashboardLayout(dashboardWidgets, dashboardWidgetConfig),
    [isDelegateView, delegateSections, dashboardWidgets, dashboardWidgetConfig],
  );
  // While editing, the grid is drawn from the draft; otherwise from what is stored.
  const draft = editing ? layoutDraft.draft : null;
  const layout = draft ?? storedLayout;

  // Each visit to edit mode starts with its dialogs shut and nothing announced.
  const enterEditMode = () => {
    setShowAddWidget(false);
    setAddGap(null);
    setShowHeroSettings(false);
    setAnnouncement('');
    layoutDraft.enter();
  };

  const { dispatch: dispatchLayout, saving } = layoutDraft;
  const widgetName = useWidgetName();
  // One move, from the overlay's buttons or the grip: dispatched, read out,
  // and focus kept on the control that moved it. A pointer drop moves no
  // focus: the grip's press never took it.
  const moveWidget = useCallback(
    (from: number, to: number, focus: 'button' | 'grip' | 'none' = 'button') => {
      if (!draft || saving || to < 0 || to >= draft.length || from === to) return;
      const { id, key } = draft[from];
      dispatchLayout({ type: 'move', from, to });
      setAnnouncement(t('edit.moved', { name: widgetName(id), position: to + 1, count: draft.length }));
      if (focus === 'none') return;
      const direction = to < from ? 'earlier' : 'later';
      requestAnimationFrame(() => {
        const item = document.querySelector(`[data-widget-id="${key}"]`);
        if (focus === 'grip') {
          item?.querySelector<HTMLButtonElement>('[data-edit-slot="grip"] button')?.focus();
          return;
        }
        const button =
          item?.querySelector<HTMLButtonElement>(`[data-edit-action="${direction}"]:not(:disabled)`) ??
          item?.querySelector<HTMLButtonElement>('[data-edit-action]:not(:disabled)');
        button?.focus();
      });
    },
    [draft, saving, dispatchLayout, t, widgetName],
  );

  const gridRef = useRef<HTMLDivElement>(null);

  // Focus a widget's grip (by its instance key) once the grid has drawn the
  // change, or the Add widget tile when there is no widget to focus.
  const focusGrip = (key: string | undefined) => {
    requestAnimationFrame(() => {
      const grid = gridRef.current;
      const item = key ? grid?.querySelector(`[data-widget-id="${key}"]`) : null;
      const target =
        item?.querySelector<HTMLElement>('[data-edit-slot="grip"] button') ??
        grid?.querySelector<HTMLElement>('[data-edit-slot="add"]');
      target?.focus();
    });
  };

  // Each change is read out, and focus moves to what is left in place of a
  // removed widget, or onto a widget just added.
  const removeWidget = (key: string) => {
    if (!draft || saving) return;
    const index = draft.findIndex((item) => item.key === key);
    if (index < 0) return;
    dispatchLayout({ type: 'remove', key });
    setAnnouncement(t('edit.removed', { name: widgetName(draft[index].id) }));
    focusGrip((draft[index + 1] ?? draft[index - 1])?.key);
  };

  // The key a new copy of `id` takes: never one a stored slice still holds,
  // so a copy removed in this visit does not pass its settings to a new one.
  const newCopyKey = (id: DashboardWidgetId) =>
    draft
      ? nextWidgetInstanceKey(
          id,
          draft.map((item) => item.key),
          Object.keys(dashboardWidgetConfig ?? {}),
        )
      : null;

  const addWidget = (id: DashboardWidgetId): string | null => {
    const key = newCopyKey(id);
    if (!draft || saving || key === null) return null;
    dispatchLayout({ type: 'add', id, key });
    setAnnouncement(t('edit.added', { name: widgetName(id) }));
    focusGrip(key);
    return key;
  };

  // From a gap slot: the widget goes at the slot's place, filling its space.
  const insertWidget = (id: DashboardWidgetId, gap: RowGap): string | null => {
    const key = newCopyKey(id);
    if (!draft || saving || key === null) return null;
    const action = { type: 'insert', id, key, index: gap.index, width: gap.width } as const;
    if (layoutReducer(draft, action) === draft) return null;
    dispatchLayout(action);
    setAnnouncement(t('edit.added', { name: widgetName(id) }));
    focusGrip(key);
    return key;
  };

  const openAddWidget = (gap: RowGap | null) => {
    setAddGap(gap);
    setShowAddWidget(true);
  };

  // A grip dropped on a gap slot: moved there, narrowed to the gap when
  // wider. A drop that also narrowed reads out both changes.
  const dropInGap = (from: number, gapIndex: number, width: WidgetWidth) => {
    if (!draft || saving) return;
    const action = moveIntoGap(draft, from, gapIndex, width);
    if (!action || layoutReducer(draft, action) === draft) return;
    const before = draft[from];
    dispatchLayout(action);
    const name = widgetName(before.id);
    const moved =
      action.to !== from ? t('edit.moved', { name, position: action.to + 1, count: draft.length }) : null;
    const resized =
      action.width !== before.width ? t('edit.resized', { name, size: t(`edit.widthName.${action.width}`) }) : null;
    setAnnouncement(moved && resized ? t('edit.twoChanges', { first: moved, second: resized }) : (moved ?? resized ?? ''));
  };

  const resizeWidget = (key: string, size: { width?: WidgetWidth; height?: WidgetHeight }) => {
    if (!draft || saving) return;
    const action = { type: 'resize', key, ...size } as const;
    // The reducer refuses a size the widget does not offer; nothing is read out then.
    const next = layoutReducer(draft, action);
    const before = draft.find((item) => item.key === key);
    const after = next.find((item) => item.key === key);
    if (next === draft || !before || !after) return;
    dispatchLayout(action);
    const name = widgetName(before.id);
    const width = t(`edit.widthName.${after.width}`);
    const height = t(`edit.heightName.${after.height}`);
    const widthChanged = after.width !== before.width;
    const heightChanged = after.height !== before.height;
    setAnnouncement(
      widthChanged && heightChanged
        ? t('edit.resizedBoth', { name, width, height })
        : t('edit.resized', { name, size: widthChanged ? width : height }),
    );
  };
  const reorder = useGridReorder({
    containerRef: gridRef,
    count: draft?.length ?? 0,
    enabled: !!draft,
    onMove: (from, to, via) => moveWidget(from, to, via === 'keyboard' ? 'grip' : 'none'),
    fitsSlot: (from, width) => !!draft?.[from] && fitsWidth(draft[from].id, width),
    onSlotDrop: dropInGap,
  });
  const draggedItem = draft && reorder.draggingIndex !== null ? draft[reorder.draggingIndex] : undefined;

  const gridEditing: DashboardGridEditing | undefined = draft
    ? {
        overlay: (item, index) => (
          <WidgetEditOverlay
            item={item}
            index={index}
            count={draft.length}
            onMove={moveWidget}
            onRemove={(removed) => removeWidget(removed.key)}
            onResize={resizeWidget}
            grip={reorder.grip(index)}
          />
        ),
        placeholder: (item) => <WidgetPlaceholder item={item} />,
        trailing: <AddWidgetTile onClick={() => openAddWidget(null)} empty={draft.length === 0} />,
        gapSlot: (gap) => (
          <AddWidgetSlot gap={gap} highlighted={reorder.slotTarget === gap.index} onClick={openAddWidget} />
        ),
        announcement,
        saving,
        reorder: {
          draggingIndex: reorder.draggingIndex,
          axis: reorder.axis,
          dropIndicator: reorder.dropIndicator,
          chip: draggedItem ? <WidgetDragChip id={draggedItem.id} positionRef={reorder.chipRef} /> : null,
        },
      }
    : undefined;

  // The greeting for the part of the day, and today's date. They are the
  // page header whether or not the hero below them is on.
  const period = greetingPeriod(openedAt, timezonePref);
  const pageTitle = user?.firstName
    ? t(`page.greeting.${period}WithName`, { name: user.firstName })
    : t(`page.greeting.${period}`);
  const pageSubtitle = formatChartDate(today, 'EEEE MMMM d');

  const header = (
    <PageHeader
      title={pageTitle}
      subtitle={pageSubtitle}
      help='dashboard'
      // While editing, the edit bar is the bar pinned under the header.
      floatingBar={!editing}
      titleAdornment={
        !isDelegateView ? (
          <button
            ref={gearRef}
            type="button"
            {...tourAnchor(TOUR_ANCHORS.dashboardCustomize)}
            onClick={enterEditMode}
            aria-label={t('customize.button')}
            title={t('customize.button')}
            className={`p-1.5 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${HOVER_TOOLBAR_BUTTON}`}
          >
            <Cog6ToothIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        ) : undefined
      }
    />
  );

  return (
    <KnownAccountIdsContext.Provider value={knownAccountIds}>
    <PageLayout>
      <main className="px-(--page-gutter) pt-6 pb-8">
        <div className="sm:px-0">
          <TourBanner />
          {/* The greeting, with Customize as a gear beside it. The hero holds
              it in its figures column so the net worth chart can sit beside
              the greeting. A delegate sees only the sections they were
              granted; the net worth figures are not one of them, so for a
              delegate the header stands alone. */}
          {isDelegateView ? (
            header
          ) : (
            <DashboardHero
              portfolioValuation={portfolioValuation}
              hasInvestments={hasInvestments}
              accountsFailed={accountsFailed}
              isLoading={isLoading}
              investmentSummaryLoading={investmentSummaryLoading}
              investmentAccounts={portfolioAccounts}
              priceRefreshKey={priceRefreshKey}
              header={header}
              scheduledTransactions={scheduledFailed ? undefined : scheduledTransactions}
            />
          )}

          {!isDelegateView && <GettingStarted />}

          {draft && (
            <DashboardEditBar
              onAddWidget={() => openAddWidget(null)}
              onHeroSettings={() => setShowHeroSettings(true)}
              onReset={() => dispatchLayout({ type: 'reset' })}
              onCancel={layoutDraft.cancel}
              onDone={layoutDraft.save}
              doneDisabled={draft.length === 0}
              saving={layoutDraft.saving}
            />
          )}

          <DashboardGrid ref={gridRef} layout={layout} context={widgetContext} editing={gridEditing} />

          {draft && (
            <>
              <AddWidgetDialog
                isOpen={showAddWidget}
                onClose={() => setShowAddWidget(false)}
                shownIds={draft.map((item) => item.id)}
                fitWidth={addGap?.width}
                onAdd={(id) => (addGap ? insertWidget(id, addGap) : addWidget(id))}
              />
              <UnsavedChangesDialog
                isOpen={layoutDraft.confirmingLeave}
                onSave={layoutDraft.save}
                // Save of an empty draft would do nothing; say why instead.
                saveDisabledReason={draft.length === 0 ? t('customize.atLeastOne') : undefined}
                onDiscard={layoutDraft.discard}
                onCancel={layoutDraft.keepEditing}
              />
            </>
          )}
          {draft && showHeroSettings && (
            <DashboardHeroSettingsModal
              isOpen
              onClose={() => setShowHeroSettings(false)}
              investmentAccounts={portfolioAccounts}
            />
          )}
        </div>
      </main>
    </PageLayout>
    </KnownAccountIdsContext.Provider>
  );
}
