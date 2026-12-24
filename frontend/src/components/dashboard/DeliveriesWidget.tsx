'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { deliveriesApi } from '@/lib/deliveries';
import { isFinishedDelivery, type DeliveryView } from '@/types/delivery';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { readyForPickupFirst } from '@/components/deliveries/delivery-order';
import { useMarkDeliveryCollected } from '@/components/deliveries/useMarkDeliveryCollected';
import { deliveryPath } from '@/components/deliveries/delivery-path';
import { useDeliveryStatusLabel } from '@/components/deliveries/useDeliveryStatusLabel';
import { DELIVERY_STATUS_VARIANT } from '@/components/deliveries/DeliveryStatusBadge';
import { useRelativeTime } from '@/hooks/useRelativeTime';
import { WidgetHeading } from './widget-meta';
import { CARD_CLASS, HOVER_ROW_ON_CARD } from '@/components/ui/Card';

const MAX_ON_THE_WAY = 5;
const MAX_FINISHED = 3;

interface DeliveriesWidgetProps {
  isLoading: boolean;
}

const byNewestUpdate = (a: DeliveryView, b: DeliveryView) =>
  new Date(b.lastEventAt).getTime() - new Date(a.lastEventAt).getTime();

/**
 * One row: the link to the purchase, and, for an order ready for pickup, a
 * "Mark as picked up" button beside it, not inside it (nothing interactive
 * goes in a link). The row carries the hover look so it covers both.
 */
function DeliveryRow({ delivery, onChanged }: { delivery: DeliveryView; onChanged: () => void }) {
  const t = useTranslations('dashboard');
  const td = useTranslations('deliveries');
  const relativeTime = useRelativeTime();
  const statusLabel = useDeliveryStatusLabel();
  const { markCollected, isSaving, isDisabled } = useMarkDeliveryCollected(delivery, onChanged);
  const payee = delivery.transaction.payeeName ?? td('noPayee');

  return (
    <li className={`rounded-lg ${HOVER_ROW_ON_CARD}`}>
      <Link
        href={`/transactions?targetTransactionId=${delivery.transactionId}`}
        className="flex items-start justify-between gap-3 rounded-lg p-2 sm:p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <span className="block min-w-0 truncate text-sm font-medium text-gray-900 dark:text-gray-100">{payee}</span>
        <span className="flex flex-shrink-0 flex-col items-end gap-1 text-right">
          <Badge variant={DELIVERY_STATUS_VARIANT[delivery.status]}>
            {statusLabel(delivery.status, deliveryPath(delivery))}
          </Badge>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {t('deliveries.updated', { time: relativeTime(delivery.lastEventAt) })}
          </span>
        </span>
      </Link>
      {delivery.status === 'ready_for_pickup' && (
        <div className="px-2 pb-2 sm:px-3 sm:pb-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDisabled}
            isLoading={isSaving}
            aria-label={td('actions.markCollectedFor', { payee })}
            onClick={markCollected}
          >
            {td('actions.markCollected')}
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * Packages on the way (not finished, and not gone quiet for a month), orders
 * ready for pickup first, then the few most recently finished
 * (docs/specs/delivery-tracking.md section 10, docs/specs/pickup-orders.md
 * section 9).
 */
export function DeliveriesWidget({ isLoading: parentLoading }: DeliveriesWidgetProps) {
  const t = useTranslations('dashboard');
  const [deliveries, setDeliveries] = useState<DeliveryView[] | null>(null);
  const [hasError, setHasError] = useState(false);
  // Bumped after "Mark as picked up": the effect reads the lists again, keeping the rows on screen.
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  useEffect(() => {
    if (parentLoading) return;
    let cancelled = false;

    const load = async () => {
      try {
        const [active, past] = await Promise.all([deliveriesApi.list('active'), deliveriesApi.list('past')]);
        if (cancelled) return;
        const onTheWay = active.filter((d) => !d.stale && !isFinishedDelivery(d.status)).sort(byNewestUpdate);
        // Finished means at the door or in the person's hands.
        const finished = past.filter((d) => isFinishedDelivery(d.status)).sort(byNewestUpdate);
        // Waiting orders lead, before the cut, so newer parcels never push one off.
        setDeliveries([...readyForPickupFirst(onTheWay).slice(0, MAX_ON_THE_WAY), ...finished.slice(0, MAX_FINISHED)]);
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
  }, [parentLoading, reloads]);

  const heading = (
    <WidgetHeading id="deliveries" href="/email-receipts?tab=deliveries" className="mb-4">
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

  // A failed reload keeps the rows it was to replace; only a first load that failed has none.
  if (deliveries === null) {
    return (
      <div className={cardClass}>
        {heading}
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t('deliveries.loadFailed')}
        </p>
      </div>
    );
  }

  if (deliveries.length === 0) {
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
          <DeliveryRow key={delivery.id} delivery={delivery} onChanged={reload} />
        ))}
      </ul>
    </div>
  );
}
