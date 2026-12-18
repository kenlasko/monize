'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { deliveriesApi } from '@/lib/deliveries';
import type { DeliveryView } from '@/types/delivery';
import { Badge } from '@/components/ui/Badge';
import { DELIVERY_STATUS_VARIANT } from '@/components/deliveries/DeliveryStatusBadge';
import { useRelativeTime } from '@/hooks/useRelativeTime';
import { WidgetHeading } from './widget-meta';
import { CARD_CLASS, HOVER_ROW_ON_CARD } from '@/components/ui/Card';

const MAX_ON_THE_WAY = 5;
const MAX_DELIVERED = 3;

interface DeliveriesWidgetProps {
  isLoading: boolean;
}

const byNewestUpdate = (a: DeliveryView, b: DeliveryView) =>
  new Date(b.lastEventAt).getTime() - new Date(a.lastEventAt).getTime();

/**
 * Packages on the way (not delivered, and not gone quiet for a month), then the
 * few most recently delivered (docs/specs/delivery-tracking.md section 10).
 */
export function DeliveriesWidget({ isLoading: parentLoading }: DeliveriesWidgetProps) {
  const t = useTranslations('dashboard');
  const td = useTranslations('deliveries');
  const relativeTime = useRelativeTime();
  const [deliveries, setDeliveries] = useState<DeliveryView[] | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (parentLoading) return;
    let cancelled = false;

    const load = async () => {
      try {
        const [active, past] = await Promise.all([deliveriesApi.list('active'), deliveriesApi.list('past')]);
        if (cancelled) return;
        const onTheWay = active.filter((d) => !d.stale && d.status !== 'delivered').sort(byNewestUpdate);
        const delivered = past.filter((d) => d.status === 'delivered').sort(byNewestUpdate);
        setDeliveries([...onTheWay.slice(0, MAX_ON_THE_WAY), ...delivered.slice(0, MAX_DELIVERED)]);
        setHasError(false);
      } catch {
        if (cancelled) return;
        setHasError(true);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [parentLoading]);

  const heading = (
    <WidgetHeading id="deliveries" href="/reports/delivery-status" className="mb-4">
      {t('deliveries.title')}
    </WidgetHeading>
  );
  const cardClass = `${CARD_CLASS} p-3 sm:p-6`;

  if (parentLoading || (deliveries === null && !hasError)) {
    return (
      <div className={cardClass}>
        {heading}
        <div className="animate-pulse skeleton-shimmer space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-12 bg-gray-200 dark:bg-gray-700 rounded" />
          ))}
        </div>
      </div>
    );
  }

  if (hasError) {
    return (
      <div className={cardClass}>
        {heading}
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t('deliveries.loadFailed')}
        </p>
      </div>
    );
  }

  if (!deliveries || deliveries.length === 0) {
    return (
      <div className={cardClass}>
        {heading}
        <p className="text-gray-500 dark:text-gray-400 text-sm">{t('deliveries.empty')}</p>
      </div>
    );
  }

  return (
    <div className={cardClass}>
      {heading}
      <ul className="space-y-2 sm:space-y-3">
        {deliveries.map((delivery) => (
          <li key={delivery.id}>
            <Link
              href={`/transactions?targetTransactionId=${delivery.transactionId}`}
              className={`flex items-start justify-between gap-3 rounded-lg p-2 sm:p-3 ${HOVER_ROW_ON_CARD} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
            >
              <span className="block min-w-0 truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                {delivery.transaction.payeeName ?? td('report.noPayee')}
              </span>
              <span className="flex flex-shrink-0 flex-col items-end gap-1 text-right">
                <Badge variant={DELIVERY_STATUS_VARIANT[delivery.status]}>{td(`status.${delivery.status}`)}</Badge>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {t('deliveries.updated', { time: relativeTime(delivery.lastEventAt) })}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
