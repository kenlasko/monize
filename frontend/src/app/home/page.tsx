'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/authStore';
import { accountsApi } from '@/lib/accounts';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { createLogger } from '@/lib/logger';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import { KnownAccountIdsContext } from '@/hooks/useWidgetConfig';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { UpcomingBills } from '@/components/dashboard/UpcomingBills';
import { HOME_UPCOMING_BILLS_DEFAULT, type UpcomingBillsScope } from '@/components/dashboard/widget-config';
import { NotificationsSection } from '@/components/notifications/NotificationsSection';
import { Skeleton } from '@/components/ui/LoadingSkeleton';

const logger = createLogger('Home');

// The chart and its forecast code load on demand, as on the dashboard.
const CashFlowForecastWidget = dynamic(
  () => import('@/components/dashboard/CashFlowForecastWidget').then((m) => m.CashFlowForecastWidget),
  { ssr: false, loading: () => <Skeleton className="h-[360px] w-full" /> },
);

/** Where the Home page keeps its bills section's scope and view. */
const HOME_BILLS_CONFIG_ID = 'home-upcoming-bills';
const HOME_BILLS_SCOPES: readonly UpcomingBillsScope[] = ['week', 'all'];
/** The Home page lists more rows than the dashboard widget: it is the page's main list. */
const HOME_BILLS_MAX_ITEMS = 15;

export default function HomePage() {
  return (
    <ProtectedRoute>
      <HomeContent />
    </ProtectedRoute>
  );
}

/**
 * The Home page: the Bills & Deposits cash flow forecast, what is overdue or
 * due in the next week, and the notification feed, each a section built from
 * the component that already shows it elsewhere (the dashboard's forecast and
 * upcoming bills widgets, the header bell's list), so no figure here can
 * disagree with the page it came from.
 */
function HomeContent() {
  const t = useTranslations('dashboard');
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  const isDelegateView = !!actingAsUserId;
  const delegateBills = !!useAuthStore((s) => s.delegateSections?.bills);
  const authHydrated = useAuthStore((s) => s._hasHydrated);
  // A delegate sees the bills and the forecast only with the Bills & Deposits grant.
  const showBills = !isDelegateView || delegateBills;

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [knownAccountIds, setKnownAccountIds] = useState<ReadonlySet<string> | null>(null);
  const [scheduledTransactions, setScheduledTransactions] = useState<ScheduledTransaction[]>([]);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [scheduledFailed, setScheduledFailed] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  // Writes live in `run` so they land after the requests, not during the effect.
  const fetchData = useCallback(() => {
    const run = async () => {
      if (!authHydrated) return;
      if (!showBills) {
        setIsLoading(false);
        return;
      }
      try {
        // Each source fails on its own: a lost accounts call must not blank
        // the bills, and neither may read as "none yet".
        const [accountsData, scheduledData] = await Promise.all([
          accountsApi.getAll(!isDelegateView).catch((error) => {
            logger.error('Failed to load accounts:', error);
            return null;
          }),
          scheduledTransactionsApi.getAll().catch((error) => {
            logger.error('Failed to load scheduled transactions:', error);
            return null;
          }),
        ]);
        setAccountsFailed(accountsData === null);
        setScheduledFailed(scheduledData === null);
        setAccounts((accountsData ?? []).filter((a: Account) => !a.isClosed));
        // A failed load leaves the known ids unknown, so no saved id is filtered.
        setKnownAccountIds(accountsData === null ? null : new Set(accountsData.map((a: Account) => a.id)));
        setScheduledTransactions(scheduledData ?? []);
      } finally {
        setIsLoading(false);
      }
    };
    return run();
  }, [authHydrated, showBills, isDelegateView]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const reload = useCallback(() => {
    if (authHydrated) setIsLoading(true);
    return fetchData();
  }, [authHydrated, fetchData]);
  useOnUndoRedo(reload);
  useOnAiAction(reload);

  return (
    <PageLayout>
      <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
        <PageHeader title={t('home.title')} subtitle={t('home.subtitle')} help="dashboard" />
        <KnownAccountIdsContext.Provider value={knownAccountIds}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6" data-testid="home-sections">
            {showBills && (
              <section aria-label={t('cashFlowForecast.title')} className="flex min-w-0 flex-col">
                <CashFlowForecastWidget
                  scheduledTransactions={scheduledTransactions}
                  accounts={accounts}
                  isLoading={isLoading}
                  accountsError={accountsFailed}
                  scheduledError={scheduledFailed}
                />
              </section>
            )}
            {showBills && (
              <section aria-label={t('upcomingBills.title')} className="min-w-0">
                <UpcomingBills
                  scheduledTransactions={scheduledTransactions}
                  accounts={accounts}
                  isLoading={isLoading}
                  maxItems={HOME_BILLS_MAX_ITEMS}
                  accountsError={accountsFailed}
                  error={scheduledFailed}
                  configId={HOME_BILLS_CONFIG_ID}
                  defaultConfig={HOME_UPCOMING_BILLS_DEFAULT}
                  scopes={HOME_BILLS_SCOPES}
                />
              </section>
            )}
            <section aria-label={t('home.notifications')} className="min-w-0 lg:col-span-2">
              <NotificationsSection />
            </section>
          </div>
        </KnownAccountIdsContext.Provider>
      </main>
    </PageLayout>
  );
}
