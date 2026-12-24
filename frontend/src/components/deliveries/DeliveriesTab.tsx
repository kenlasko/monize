'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { TruckIcon } from '@heroicons/react/24/outline';
import { ReportError } from '@/components/reports/ReportError';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { TabPanel, Tabs, type TabItem } from '@/components/ui/Tabs';
import { useReportData } from '@/hooks/useReportData';
import { deliveriesApi } from '@/lib/deliveries';
import { tourAnchor, TOUR_ANCHORS } from '@/lib/tours/anchors';
import type { DeliveryView } from '@/types/delivery';
import { DeliveriesStatusDonut } from './DeliveriesStatusDonut';
import { DeliveriesStatusTimeChart } from './DeliveriesStatusTimeChart';
import { DELIVERY_TILES_GRID_CLASS, DeliveriesSummaryTiles } from './DeliveriesSummaryTiles';
import { DeliveryPackageCard } from './DeliveryPackageCard';
import { readyForPickupFirst } from './delivery-order';
import { summarizeDeliveries } from './delivery-summary';
import { UnmatchedDeliveryEmails } from './UnmatchedDeliveryEmails';

type PackageTab = 'active' | 'past';

const ID_PREFIX = 'deliveries-packages';

interface LoadedDeliveries {
  active: DeliveryView[];
  past: DeliveryView[];
  /** When the lists were read: an open status's time runs to it, so a render never reads the clock. */
  loadedAt: number;
}

/**
 * The Deliveries tab of Email Receipts (docs/specs/delivery-tracking.md section
 * 10): tiles counting the packages by where they are, a donut of the packages on
 * the way and the average time in each status, the packages themselves under
 * Current and Past, and the delivery emails that matched no purchase. Both lists
 * are read together, so the tiles, the charts and the lists describe one moment;
 * a failed read is an error with a retry, never an empty account.
 */
export function DeliveriesTab() {
  const t = useTranslations('deliveries.tab');
  const [tab, setTab] = useState<PackageTab>('active');

  const deliveries = useReportData<LoadedDeliveries>(async () => {
    const [active, past] = await Promise.all([deliveriesApi.list('active'), deliveriesApi.list('past')]);
    return { active, past, loadedAt: Date.now() };
  }, []);
  const unmatched = useReportData(() => deliveriesApi.listUnmatched(), []);

  const loaded = deliveries.data;
  const summary = useMemo(
    () => (loaded ? summarizeDeliveries(loaded.active, loaded.past, loaded.loadedAt) : null),
    [loaded],
  );

  const tabs: readonly TabItem<PackageTab>[] = [
    { key: 'active', label: t('packages.current') },
    { key: 'past', label: t('packages.past') },
  ];

  const unmatchedSection = (
    <UnmatchedDeliveryEmails
      items={unmatched.data}
      isLoading={unmatched.isLoading}
      hasError={!!unmatched.error}
      onRetry={unmatched.reload}
      onChanged={() => {
        unmatched.reload();
        deliveries.reload();
      }}
    />
  );

  if (deliveries.error && !loaded) {
    return (
      <div className="space-y-6">
        <ReportError message={t('loadFailed')} onRetry={deliveries.reload} />
        {unmatchedSection}
      </div>
    );
  }

  if (!loaded || !summary) {
    return (
      <div className="space-y-6" aria-busy="true" data-testid="deliveries-loading">
        <div className={DELIVERY_TILES_GRID_CLASS}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const nothingTracked = loaded.active.length === 0 && loaded.past.length === 0;

  return (
    <div className="space-y-6">
      {deliveries.error && <ReportError message={t('loadFailed')} onRetry={deliveries.reload} />}
      {!nothingTracked && (
        <>
          <DeliveriesSummaryTiles
            summary={summary}
            unmatched={unmatched.data ? unmatched.data.length : null}
            unmatchedFailed={!!unmatched.error}
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <DeliveriesStatusDonut byStatus={summary.activeByStatus} total={summary.onTheWay} />
            <DeliveriesStatusTimeChart
              averages={summary.averageDaysInStatus}
              averageDaysToDeliver={summary.averageDaysToDeliver}
              timedDeliveries={summary.timedDeliveries}
            />
          </div>
        </>
      )}

      <section aria-labelledby="deliveries-packages-heading" className="space-y-3" {...tourAnchor(TOUR_ANCHORS.deliveriesList)}>
        <h2 id="deliveries-packages-heading" className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('packages.title')}
        </h2>
        {nothingTracked ? (
          <Card padding="md">
            <EmptyState
              icon={<TruckIcon />}
              title={t('empty.title')}
              description={t('empty.description')}
              help="deliveries"
            />
          </Card>
        ) : (
          <>
            <Tabs tabs={tabs} value={tab} onChange={setTab} idPrefix={ID_PREFIX} ariaLabel={t('packages.tabsLabel')} />
            {tabs.map(({ key }) => {
              const items = key === 'active' ? readyForPickupFirst(loaded.active) : loaded.past;
              return (
                <TabPanel key={key} idPrefix={ID_PREFIX} tabKey={key} isActive={key === tab}>
                  {items.length === 0 ? (
                    <Card padding="md">
                      <EmptyState
                        icon={<TruckIcon />}
                        title={key === 'active' ? t('packages.emptyCurrent') : t('packages.emptyPast')}
                      />
                    </Card>
                  ) : (
                    <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {items.map((delivery) => (
                        <li key={delivery.id}>
                          <DeliveryPackageCard
                            delivery={delivery}
                            now={loaded.loadedAt}
                            showStale={key === 'past'}
                            onChanged={deliveries.reload}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </TabPanel>
              );
            })}
          </>
        )}
      </section>

      {unmatchedSection}
    </div>
  );
}
