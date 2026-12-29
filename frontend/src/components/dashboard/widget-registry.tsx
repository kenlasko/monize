'use client';

import { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { TopMover, FavouriteSecurityQuote } from '@/types/investment';
import { MonthlyNetWorth } from '@/types/net-worth';
import { DelegateSectionGrants } from '@/lib/delegation';
import { FavouriteAccounts } from './FavouriteAccounts';
import { UpcomingBills } from './UpcomingBills';
import { TopMovers } from './TopMovers';
import { FavouriteSecurities } from './FavouriteSecurities';
import { InsightsWidget } from './InsightsWidget';
import { BudgetStatusWidget } from './BudgetStatusWidget';
import { FavouriteReportsWidget } from './FavouriteReportsWidget';
import { Card } from '@/components/ui/Card';
import { favouriteAccountsOf } from '@/lib/account-utils';
import { WIDGET_COPY_SEPARATOR, WidgetHeading } from './widget-meta';
import type { WidgetHeight, WidgetWidth } from './dashboard-layout';

/**
 * Placeholder card while a lazy widget's chunk loads; matches WidgetCard's
 * shell. It takes its height from the grid item's floor, as the card does.
 */
function WidgetSkeleton() {
  return <Card padding="md" />;
}
const DeliveriesWidget = dynamic(() => import('./DeliveriesWidget').then(m => m.DeliveriesWidget), { ssr: false, loading: WidgetSkeleton });
const WarrantiesExpiringWidget = dynamic(() => import('./WarrantiesExpiringWidget').then(m => m.WarrantiesExpiringWidget), { ssr: false, loading: WidgetSkeleton });
const ExpensesPieChart = dynamic(() => import('./ExpensesPieChart').then(m => m.ExpensesPieChart), {
  ssr: false,
  loading: WidgetSkeleton,
});
const IncomeExpensesBarChart = dynamic(() => import('./IncomeExpensesBarChart').then(m => m.IncomeExpensesBarChart), {
  ssr: false,
  loading: WidgetSkeleton,
});
const NetWorthChart = dynamic(() => import('./NetWorthChart').then(m => m.NetWorthChart), {
  ssr: false,
  loading: WidgetSkeleton,
});
const AssetsVsLiabilities = dynamic(() => import('./AssetsVsLiabilities').then(m => m.AssetsVsLiabilities), {
  ssr: false,
  loading: WidgetSkeleton,
});
const PortfolioValueWidget = dynamic(() => import('./PortfolioValueWidget').then(m => m.PortfolioValueWidget), { ssr: false, loading: WidgetSkeleton });
const SpendingByPayeeWidget = dynamic(() => import('./SpendingByPayeeWidget').then(m => m.SpendingByPayeeWidget), { ssr: false, loading: WidgetSkeleton });
const MonthlySpendingTrendWidget = dynamic(() => import('./MonthlySpendingTrendWidget').then(m => m.MonthlySpendingTrendWidget), { ssr: false, loading: WidgetSkeleton });
const CashFlowSankeyWidget = dynamic(() => import('./CashFlowSankeyWidget').then(m => m.CashFlowSankeyWidget), { ssr: false, loading: WidgetSkeleton });
const IncomeBySourceWidget = dynamic(() => import('./IncomeBySourceWidget').then(m => m.IncomeBySourceWidget), { ssr: false, loading: WidgetSkeleton });
const CreditUtilizationAccountsWidget = dynamic(() => import('./CreditUtilizationAccountsWidget').then(m => m.CreditUtilizationAccountsWidget), { ssr: false, loading: WidgetSkeleton });
const CreditUtilizationTotalWidget = dynamic(() => import('./CreditUtilizationTotalWidget').then(m => m.CreditUtilizationTotalWidget), { ssr: false, loading: WidgetSkeleton });
const SectorWeightingsWidget = dynamic(() => import('./SectorWeightingsWidget').then(m => m.SectorWeightingsWidget), { ssr: false, loading: WidgetSkeleton });
const SecurityTypeAllocationWidget = dynamic(() => import('./SecurityTypeAllocationWidget').then(m => m.SecurityTypeAllocationWidget), { ssr: false, loading: WidgetSkeleton });
const GeographicAllocationWidget = dynamic(() => import('./GeographicAllocationWidget').then(m => m.GeographicAllocationWidget), { ssr: false, loading: WidgetSkeleton });
const RecurringExpensesWidget = dynamic(() => import('./RecurringExpensesWidget').then(m => m.RecurringExpensesWidget), { ssr: false, loading: WidgetSkeleton });
const CashFlowForecastWidget = dynamic(() => import('./CashFlowForecastWidget').then(m => m.CashFlowForecastWidget), { ssr: false, loading: WidgetSkeleton });
const TriviaWidget = dynamic(() => import('./TriviaWidget').then(m => m.TriviaWidget), { ssr: false, loading: WidgetSkeleton });
const RetirementPlansWidget = dynamic(() => import('./RetirementPlansWidget').then(m => m.RetirementPlansWidget), { ssr: false, loading: WidgetSkeleton });
const WeekendVsWeekdayWidget = dynamic(() => import('./WeekendVsWeekdayWidget').then(m => m.WeekendVsWeekdayWidget), { ssr: false, loading: WidgetSkeleton });

export type DashboardWidgetId =
  | 'favourite-accounts'
  | 'upcoming-bills'
  | 'cash-flow-forecast'
  | 'top-movers'
  | 'favourite-securities'
  | 'net-worth'
  | 'assets-liabilities'
  | 'expenses-pie'
  | 'income-expenses'
  | 'budget-status'
  | 'insights'
  | 'favourite-reports'
  | 'portfolio-value'
  | 'spending-by-payee'
  | 'monthly-spending-trend'
  | 'income-by-source'
  | 'credit-utilization-accounts'
  | 'credit-utilization-total'
  | 'sector-weightings'
  | 'security-type-allocation'
  | 'geographic-allocation'
  | 'recurring-expenses'
  | 'weekend-weekday'
  | 'cash-flow-sankey'
  | 'warranties-expiring'
  | 'deliveries'
  | 'retirement-plans'
  | 'trivia';

/** The kind of visualization a widget renders, shown as an icon where the widget stands in for itself. */
export type WidgetIconType = 'bar' | 'line' | 'pie' | 'table' | 'list';

/** Everything the dashboard page loads, handed to each widget's render. */
export interface DashboardWidgetContext {
  /** The open accounts. */
  accounts: Account[];
  /**
   * Open and closed accounts, for a widget that must count a closed account
   * still holding a balance (`accountCarriesBalance`): credit utilization.
   */
  accountsWithClosed: Account[];
  scheduledTransactions: ScheduledTransaction[];
  topMovers: TopMover[];
  favouriteSecurities: FavouriteSecurityQuote[];
  netWorthData: MonthlyNetWorth[];
  /** The net worth request failed; `netWorthData` is then empty, not "no history". */
  netWorthFailed: boolean;
  /** The accounts request failed; `accounts` is then empty, not "no accounts". */
  accountsFailed: boolean;
  /** The scheduled transactions request failed; the list is then empty, not "nothing due". */
  scheduledFailed: boolean;
  brokerageMarketValues: Map<string, number>;
  /** Holdings account id -> how many of its holdings have no price. */
  unpricedHoldingCounts: Map<string, number>;
  /** Holdings account ids whose valuation is a subtotal for any cause, a missing rate included. */
  incompleteHoldingAccountIds: ReadonlySet<string>;
  /** Empty for a delegate, or when the list could not be loaded. */
  institutions: Institution[];
  isLoading: boolean;
  hasInvestments: boolean;
  hasSecurities: boolean;
  isRefreshing: boolean;
  /** The page's price refresh, narrowed to the given securities when they are passed. */
  onRefresh: (scopeSecurityIds?: string[]) => void;
  /**
   * Bumped each time a price refresh wrote new prices, so a widget that
   * fetches its own valuation re-asks for it.
   */
  priceRefreshKey: number;
  onAccountsChanged: () => void;
}

export interface DashboardWidgetDefinition {
  id: DashboardWidgetId;
  /** Key inside the `dashboard` namespace whose `.title` names the widget. */
  titleSection: string;
  /** Visualization kind, surfaced as an icon in the Add widget dialog and edit mode's placeholder. */
  iconType: WidgetIconType;
  /** Part of the default layout shown to users who never customized. */
  defaultEnabled: boolean;
  /** The narrowest width the widget is legible at. Wider presets are always offered. */
  minWidth: Extract<WidgetWidth, 'third' | 'half'>;
  /** The height floor the widget has when the reader chose none. */
  defaultHeight: WidgetHeight;
  /** Rendered for a delegate acting on behalf of the account owner. */
  delegateVisible?: (delegateSections: DelegateSectionGrants | null) => boolean;
  /**
   * The layout may hold more than one copy, each with its own settings: a
   * widget whose settings (range, accounts, view) make a second copy show
   * something the first does not.
   */
  repeatable?: boolean;
  /** Data-driven condition; when false the widget is skipped entirely. */
  shouldRender?: (ctx: DashboardWidgetContext) => boolean;
  /**
   * `widgetKey` is this copy's instance key (`widgetInstanceKey`), the key its
   * settings are stored under; a repeatable widget passes it to its component.
   */
  render: (ctx: DashboardWidgetContext, widgetKey: string) => ReactNode;
}

const upcomingBillsMaxItems = (accounts: Account[]) =>
  favouriteAccountsOf(accounts).length + 2;

/**
 * All dashboard widgets in default display order. Each starts half the grid
 * wide, so in the default layout consecutive visible widgets pair up into rows.
 */
/** What a widget that reads the accounts shows when that request failed. */
function AccountsUnavailable({ id, titleSection, href }: { id: DashboardWidgetId; titleSection: string; href?: string }) {
  const t = useTranslations('dashboard');
  return (
    <Card padding="md">
      <WidgetHeading id={id} href={href} className="mb-4">
        {t(`${titleSection}.title` as Parameters<typeof t>[0])}
      </WidgetHeading>
      <p role="alert" className="text-gray-500 dark:text-gray-400 text-sm">
        {t('accountsLoadFailed')}
      </p>
    </Card>
  );
}

/**
 * Widgets with no failed state of their own that read `accounts` /
 * `accountsWithClosed` or `hasInvestments`. Favourite accounts, Upcoming bills
 * and the Cash flow forecast take the flags themselves; the report widgets
 * (Expenses, Income vs expenses, Sankey) load their own data.
 */
const NEEDS_ACCOUNTS: ReadonlyMap<DashboardWidgetId, string | undefined> = new Map([
  // Each widget's own title link, kept on the card that replaces it.
  ['top-movers', '/investments'],
  ['portfolio-value', '/reports/portfolio-value'],
  ['credit-utilization-accounts', undefined],
  ['credit-utilization-total', undefined],
  ['sector-weightings', undefined],
  ['security-type-allocation', '/investments'],
  ['geographic-allocation', '/investments'],
]);

/**
 * Gated on `hasInvestments`, which a failed accounts call leaves unknown: the
 * card must show instead of the widget vanishing. Top Movers is gated on
 * `hasSecurities`, which does not depend on accounts, so its gate stays.
 */
const GATED_ON_INVESTMENTS: ReadonlySet<DashboardWidgetId> = new Set([
  'portfolio-value',
  'sector-weightings',
  'security-type-allocation',
  'geographic-allocation',
]);

/** A failed accounts call must show the failure, never the empty state or a hidden widget. */
function withAccountsFailure(def: DashboardWidgetDefinition): DashboardWidgetDefinition {
  if (!NEEDS_ACCOUNTS.has(def.id)) return def;
  const href = NEEDS_ACCOUNTS.get(def.id);
  return {
    ...def,
    shouldRender:
      def.shouldRender && GATED_ON_INVESTMENTS.has(def.id)
        ? (ctx) => ctx.accountsFailed || def.shouldRender!(ctx)
        : def.shouldRender,
    render: (ctx, widgetKey) =>
      ctx.accountsFailed && !ctx.isLoading ? (
        <AccountsUnavailable id={def.id} titleSection={def.titleSection} href={href} />
      ) : (
        def.render(ctx, widgetKey)
      ),
  };
}

export const DASHBOARD_WIDGETS: DashboardWidgetDefinition[] = ([
  {
    id: 'favourite-accounts',
    titleSection: 'favouriteAccounts',
    iconType: 'table',
    defaultEnabled: true,
    minWidth: 'third',
    defaultHeight: 'auto',
    delegateVisible: () => true,
    render: (ctx) => (
      <FavouriteAccounts
        accounts={ctx.accounts}
        brokerageMarketValues={ctx.brokerageMarketValues}
        unpricedHoldingCounts={ctx.unpricedHoldingCounts}
        incompleteHoldingAccountIds={ctx.incompleteHoldingAccountIds}
        institutions={ctx.institutions}
        isLoading={ctx.isLoading}
        error={ctx.accountsFailed}
        onAccountsChanged={ctx.onAccountsChanged}
      />
    ),
  },
  {
    id: 'upcoming-bills',
    titleSection: 'upcomingBills',
    iconType: 'table',
    defaultEnabled: true,
    minWidth: 'third',
    defaultHeight: 'auto',
    delegateVisible: (sections) => !!sections?.bills,
    render: (ctx) => (
      <UpcomingBills
        scheduledTransactions={ctx.scheduledTransactions}
        accounts={ctx.accounts}
        isLoading={ctx.isLoading}
        maxItems={upcomingBillsMaxItems(ctx.accounts)}
        accountsError={ctx.accountsFailed}
        error={ctx.scheduledFailed}
      />
    ),
  },
  // Opt-in, and listed beside Upcoming Bills so the Add widget dialog offers
  // the two together.
  {
    id: 'cash-flow-forecast',
    titleSection: 'cashFlowForecast',
    iconType: 'line',
    defaultEnabled: false,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => (
      <CashFlowForecastWidget widgetId={widgetKey}
        scheduledTransactions={ctx.scheduledTransactions}
        accounts={ctx.accounts}
        isLoading={ctx.isLoading}
        accountsError={ctx.accountsFailed}
        scheduledError={ctx.scheduledFailed}
      />
    ),
  },
  {
    id: 'top-movers',
    titleSection: 'topMovers',
    iconType: 'table',
    defaultEnabled: true,
    minWidth: 'third',
    defaultHeight: 'standard',
    shouldRender: (ctx) => ctx.isLoading || ctx.hasSecurities,
    render: (ctx) => (
      <TopMovers
        movers={ctx.topMovers}
        isLoading={ctx.isLoading}
        hasInvestmentAccounts={ctx.hasInvestments}
        onRefresh={ctx.onRefresh}
        isRefreshing={ctx.isRefreshing}
      />
    ),
  },
  {
    id: 'favourite-securities',
    titleSection: 'favouriteSecurities',
    iconType: 'table',
    defaultEnabled: false,
    minWidth: 'half',
    defaultHeight: 'standard',
    shouldRender: (ctx) => ctx.isLoading || ctx.hasSecurities,
    render: (ctx) => (
      <FavouriteSecurities
        securities={ctx.favouriteSecurities}
        isLoading={ctx.isLoading}
        onRefresh={ctx.onRefresh}
        isRefreshing={ctx.isRefreshing}
      />
    ),
  },
  // Part of the default layout: the portfolio value chart occupies the slot
  // Favourite Securities used to hold. Hidden until the user has investments.
  {
    id: 'portfolio-value',
    titleSection: 'portfolioValue',
    iconType: 'line',
    defaultEnabled: true,
    minWidth: 'half',
    defaultHeight: 'standard',
    shouldRender: (ctx) => ctx.isLoading || ctx.hasInvestments,
    repeatable: true,
    render: (ctx, widgetKey) => (
      <PortfolioValueWidget widgetId={widgetKey}
        accounts={ctx.accounts}
        isLoading={ctx.isLoading}
        refreshKey={ctx.priceRefreshKey}
        onRefresh={ctx.onRefresh}
        isRefreshing={ctx.isRefreshing}
      />
    ),
  },
  {
    id: 'net-worth',
    titleSection: 'netWorth',
    iconType: 'line',
    defaultEnabled: true,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <NetWorthChart widgetId={widgetKey} isLoading={ctx.isLoading} refreshKey={ctx.priceRefreshKey} />,
  },
  {
    id: 'assets-liabilities',
    titleSection: 'assetsVsLiabilities',
    iconType: 'bar',
    defaultEnabled: true,
    minWidth: 'third',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <AssetsVsLiabilities widgetId={widgetKey} data={ctx.netWorthData} isLoading={ctx.isLoading} error={ctx.netWorthFailed} />,
  },
  {
    id: 'expenses-pie',
    titleSection: 'expensesPieChart',
    iconType: 'pie',
    defaultEnabled: true,
    minWidth: 'third',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => (
      <ExpensesPieChart widgetId={widgetKey} accounts={ctx.accounts} isLoading={ctx.isLoading} />
    ),
  },
  {
    id: 'income-expenses',
    titleSection: 'incomeExpenses',
    iconType: 'bar',
    defaultEnabled: true,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => (
      <IncomeExpensesBarChart widgetId={widgetKey} accounts={ctx.accounts} isLoading={ctx.isLoading} />
    ),
  },
  {
    id: 'budget-status',
    titleSection: 'budgetStatus',
    iconType: 'bar',
    defaultEnabled: true,
    minWidth: 'third',
    defaultHeight: 'compact',
    render: (ctx) => <BudgetStatusWidget isLoading={ctx.isLoading} />,
  },
  {
    id: 'insights',
    titleSection: 'insights',
    iconType: 'list',
    defaultEnabled: true,
    minWidth: 'third',
    defaultHeight: 'compact',
    render: (ctx) => <InsightsWidget isLoading={ctx.isLoading} />,
  },
  // Opt-in: not part of the default layout so existing users see no change.
  {
    id: 'favourite-reports',
    titleSection: 'favouriteReports',
    iconType: 'list',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'auto',
    render: (ctx) => <FavouriteReportsWidget isLoading={ctx.isLoading} />,
  },
  // Report-derived chart widgets: opt-in, each with its own persisted
  // settings. Investment widgets are hidden unless the user has investments.
  {
    id: 'spending-by-payee',
    titleSection: 'spendingByPayee',
    iconType: 'bar',
    defaultEnabled: false,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <SpendingByPayeeWidget widgetId={widgetKey} isLoading={ctx.isLoading} />,
  },
  {
    id: 'monthly-spending-trend',
    titleSection: 'monthlySpendingTrend',
    iconType: 'line',
    defaultEnabled: false,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <MonthlySpendingTrendWidget widgetId={widgetKey} isLoading={ctx.isLoading} />,
  },
  {
    id: 'income-by-source',
    titleSection: 'incomeBySource',
    iconType: 'pie',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <IncomeBySourceWidget widgetId={widgetKey} isLoading={ctx.isLoading} />,
  },
  {
    id: 'credit-utilization-accounts',
    titleSection: 'creditUtilizationAccounts',
    iconType: 'bar',
    defaultEnabled: false,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <CreditUtilizationAccountsWidget widgetId={widgetKey} accounts={ctx.accountsWithClosed} isLoading={ctx.isLoading} />,
  },
  {
    id: 'credit-utilization-total',
    titleSection: 'creditUtilizationTotal',
    iconType: 'pie',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <CreditUtilizationTotalWidget widgetId={widgetKey} accounts={ctx.accountsWithClosed} isLoading={ctx.isLoading} />,
  },
  {
    id: 'sector-weightings',
    titleSection: 'sectorWeightings',
    iconType: 'pie',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'standard',
    shouldRender: (ctx) => ctx.isLoading || ctx.hasInvestments,
    repeatable: true,
    render: (ctx, widgetKey) => <SectorWeightingsWidget widgetId={widgetKey} accounts={ctx.accounts} isLoading={ctx.isLoading} />,
  },
  {
    id: 'security-type-allocation',
    titleSection: 'securityTypeAllocation',
    iconType: 'pie',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'standard',
    shouldRender: (ctx) => ctx.isLoading || ctx.hasInvestments,
    repeatable: true,
    render: (ctx, widgetKey) => (
      <SecurityTypeAllocationWidget widgetId={widgetKey}
        accounts={ctx.accounts}
        isLoading={ctx.isLoading}
        refreshKey={ctx.priceRefreshKey}
      />
    ),
  },
  {
    id: 'geographic-allocation',
    titleSection: 'geographicAllocation',
    iconType: 'pie',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'standard',
    shouldRender: (ctx) => ctx.isLoading || ctx.hasInvestments,
    repeatable: true,
    render: (ctx, widgetKey) => (
      <GeographicAllocationWidget widgetId={widgetKey}
        accounts={ctx.accounts}
        isLoading={ctx.isLoading}
        refreshKey={ctx.priceRefreshKey}
      />
    ),
  },
  {
    id: 'recurring-expenses',
    titleSection: 'recurringExpenses',
    iconType: 'table',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <RecurringExpensesWidget widgetId={widgetKey} isLoading={ctx.isLoading} />,
  },
  {
    id: 'weekend-weekday',
    titleSection: 'weekendVsWeekday',
    iconType: 'bar',
    defaultEnabled: false,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <WeekendVsWeekdayWidget widgetId={widgetKey} isLoading={ctx.isLoading} />,
  },
  {
    id: 'cash-flow-sankey',
    titleSection: 'cashFlowSankey',
    iconType: 'bar',
    defaultEnabled: false,
    minWidth: 'half',
    defaultHeight: 'standard',
    repeatable: true,
    render: (ctx, widgetKey) => <CashFlowSankeyWidget widgetId={widgetKey} accounts={ctx.accounts} isLoading={ctx.isLoading} />,
  },
  // Opt-in, and owner-only: retirement plans are not shared with a delegate.
  {
    id: 'retirement-plans',
    titleSection: 'retirementPlans',
    iconType: 'bar',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'auto',
    repeatable: true,
    render: (ctx, widgetKey) => <RetirementPlansWidget widgetId={widgetKey} isLoading={ctx.isLoading} />,
  },
  // Opt-in for the owner; a delegate sees it with the warranties section.
  {
    id: 'warranties-expiring',
    titleSection: 'warrantiesExpiring',
    iconType: 'list',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'compact',
    delegateVisible: (sections) => !!sections?.warranties,
    render: (ctx) => <WarrantiesExpiringWidget isLoading={ctx.isLoading} />,
  },
  // Opt-in, owner only: deliveries are read from the owner's email.
  {
    id: 'deliveries',
    titleSection: 'deliveries',
    iconType: 'list',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'compact',
    render: (ctx) => <DeliveriesWidget isLoading={ctx.isLoading} />,
  },
  // Opt-in, as every widget added after the default layout was set. The
  // backend builds the facts only for a layout that holds it.
  {
    id: 'trivia',
    titleSection: 'trivia',
    iconType: 'list',
    defaultEnabled: false,
    minWidth: 'third',
    defaultHeight: 'compact',
    render: (ctx) => <TriviaWidget isLoading={ctx.isLoading} />,
  },
] satisfies DashboardWidgetDefinition[]).map(withAccountsFailure);

export const DEFAULT_DASHBOARD_WIDGET_IDS: DashboardWidgetId[] = DASHBOARD_WIDGETS.filter(
  (w) => w.defaultEnabled,
).map((w) => w.id);

// Instance keys: the bare id, then `<id>--<n>` with n >= 2
// (`WIDGET_COPY_SEPARATOR`, in widget-meta). No widget id holds `--`, and the
// key still matches the server's `[a-z0-9-]` pattern for `dashboardWidgets`
// and the `dashboardWidgetConfig` keys.

const DEFINITIONS_BY_ID: ReadonlyMap<string, DashboardWidgetDefinition> = new Map(
  DASHBOARD_WIDGETS.map((w) => [w.id, w]),
);

/** The instance key of copy `copy` (1-based) of widget `id`. */
export function widgetInstanceKey(id: DashboardWidgetId, copy = 1): string {
  return copy <= 1 ? id : `${id}${WIDGET_COPY_SEPARATOR}${copy}`;
}

/**
 * The widget an instance key names, or null for a key that names no widget:
 * an unknown id, a copy number that is not a whole number of 2 or more
 * written without leading zeros, or a copy of a widget that is not repeatable.
 */
export function widgetOfInstanceKey(key: string): DashboardWidgetDefinition | null {
  const at = key.indexOf(WIDGET_COPY_SEPARATOR);
  if (at < 0) return DEFINITIONS_BY_ID.get(key) ?? null;
  const def = DEFINITIONS_BY_ID.get(key.slice(0, at));
  const copy = key.slice(at + WIDGET_COPY_SEPARATOR.length);
  if (!def?.repeatable || !/^[1-9][0-9]*$/.test(copy) || Number(copy) < 2) return null;
  return def;
}

/**
 * The key for a new copy of `id`: its bare id while the layout does not hold
 * it (a widget that was removed comes back under its own key, so with the
 * settings it kept), else the lowest copy number neither the layout nor the
 * stored settings use, so a copy never inherits a removed copy's settings.
 * Null when the widget is already shown and cannot be repeated.
 */
export function nextWidgetInstanceKey(
  id: DashboardWidgetId,
  layoutKeys: readonly string[],
  storedConfigKeys: readonly string[] = [],
): string | null {
  const shown = new Set(layoutKeys);
  if (!shown.has(id)) return id;
  if (!DEFINITIONS_BY_ID.get(id)?.repeatable) return null;
  const taken = new Set([...layoutKeys, ...storedConfigKeys]);
  let copy = 2;
  while (taken.has(widgetInstanceKey(id, copy))) copy += 1;
  return widgetInstanceKey(id, copy);
}

export interface DashboardWidgetInstance {
  /** The instance key: where this copy sits in `dashboardWidgets` and keys its settings. */
  key: string;
  widget: DashboardWidgetDefinition;
}

/**
 * Resolve the stored `dashboardWidgets` preference into the ordered list of
 * widget instances to render. An empty/missing preference means the user
 * never customized and gets the default layout; unknown keys (e.g. from a
 * newer/older app version, or a copy of a widget that cannot repeat) are
 * silently dropped, and so is a repeated key (the first wins): a duplicate
 * would give React two keys and split a resize between two copies.
 */
export function resolveDashboardWidgetInstances(
  preferredKeys: string[] | null | undefined,
): DashboardWidgetInstance[] {
  const known = [...new Set(preferredKeys ?? [])].flatMap((key) => {
    const widget = widgetOfInstanceKey(key);
    return widget ? [{ key, widget }] : [];
  });
  if (known.length === 0) {
    return DASHBOARD_WIDGETS.filter((w) => w.defaultEnabled).map((widget) => ({ key: widget.id, widget }));
  }
  return known;
}

/** The widget definitions `resolveDashboardWidgetInstances` resolves, one per instance. */
export function resolveDashboardWidgets(
  preferredIds: string[] | null | undefined,
): DashboardWidgetDefinition[] {
  return resolveDashboardWidgetInstances(preferredIds).map((i) => i.widget);
}

/** The widgets a delegate may see, regardless of the owner's stored layout. */
export function delegateDashboardWidgets(
  delegateSections: DelegateSectionGrants | null,
): DashboardWidgetDefinition[] {
  return DASHBOARD_WIDGETS.filter((w) => w.delegateVisible?.(delegateSections));
}
