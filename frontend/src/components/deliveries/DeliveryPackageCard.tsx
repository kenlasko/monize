'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { ClockIcon } from '@heroicons/react/24/outline';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DeliveryView } from '@/types/delivery';
import { DELIVERY_STATUS_COLOR } from './delivery-status-colors';
import { DELIVERY_STATUS_VARIANT } from './DeliveryStatusBadge';
import { DeliveryPackageDetails, useFormatDeliverySpan } from './DeliveryPackageDetails';
import { deliveryTotalTime } from './delivery-timeline';

const transactionHref = (transactionId: string) => `/transactions?targetTransactionId=${transactionId}`;

interface DeliveryPackageCardProps {
  delivery: DeliveryView;
  /** When the list was read: an open status's time runs to it. */
  now: number;
  /** Mark a package gone quiet ("No recent update"); the Past list does. */
  showStale: boolean;
}

/**
 * One package on the Deliveries tab: the purchase (payee, date, amount) and its
 * status on one line, edged in the status's colour, the package's whole journey
 * so far ("Delivered in 4d 3h", "On the way for 2d 1h"), then the same stepper
 * and event list the transaction form draws. Changing a package happens in the
 * transaction, which the payee opens.
 */
export function DeliveryPackageCard({ delivery, now, showStale }: DeliveryPackageCardProps) {
  const t = useTranslations('deliveries');
  const { formatCurrency } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const { transaction } = delivery;
  const payee = transaction.payeeName ?? t('noPayee');
  const formatSpan = useFormatDeliverySpan();
  const total = useMemo(() => deliveryTotalTime(delivery, now), [delivery, now]);

  return (
    <Card
      as="article"
      aria-label={payee}
      padding="md"
      className="h-full border-l-4"
      style={{ borderLeftColor: DELIVERY_STATUS_COLOR[delivery.status].chart }}
      data-testid="delivery-package-card"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Link
          href={transactionHref(transaction.id)}
          aria-label={t('tab.openTransaction', { payee })}
          className="min-w-0 max-w-full rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <span className="block truncate text-base font-semibold text-gray-900 hover:underline dark:text-gray-100">
            {payee}
          </span>
          <span className="block text-sm text-gray-500 dark:text-gray-400">
            {formatDate(transaction.transactionDate)}
            {' · '}
            {formatCurrency(transaction.amount, transaction.currencyCode)}
          </span>
        </Link>
        <span className="flex flex-wrap items-center gap-2">
          {showStale && delivery.stale && (
            <Badge variant="amber">{t('tab.noRecentUpdate')}</Badge>
          )}
          <Badge variant={DELIVERY_STATUS_VARIANT[delivery.status]}>{t(`status.${delivery.status}`)}</Badge>
        </span>
      </div>
      {total && (
        <p className="mb-3" data-testid="delivery-total-time">
          <Badge variant={DELIVERY_STATUS_VARIANT[delivery.status]}>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <ClockIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(`tab.totalTime.${total.state}`, { duration: formatSpan(total.ms) })}
            </span>
          </Badge>
        </p>
      )}
      <DeliveryPackageDetails delivery={delivery} label={t('tab.progressLabel', { payee })} now={now} />
    </Card>
  );
}
