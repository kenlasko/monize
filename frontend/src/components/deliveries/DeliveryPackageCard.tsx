'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { ClockIcon } from '@heroicons/react/24/outline';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DeliveryView } from '@/types/delivery';
import { DELIVERY_STATUS_COLOR } from './delivery-status-colors';
import { DELIVERY_STATUS_VARIANT } from './DeliveryStatusBadge';
import { DeliveryPackageDetails, useFormatDeliverySpan } from './DeliveryPackageDetails';
import { deliveryPath } from './delivery-path';
import { deliveryTotalTime } from './delivery-timeline';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';
import { useMarkDeliveryCollected } from './useMarkDeliveryCollected';

const transactionHref = (transactionId: string) => `/transactions?targetTransactionId=${transactionId}`;

interface DeliveryPackageCardProps {
  delivery: DeliveryView;
  /** When the list was read: an open status's time runs to it. */
  now: number;
  /** Mark a package gone quiet ("No recent update"); the Past list does. */
  showStale: boolean;
  /** Called after "Mark as picked up" saved, so the tab reads its lists again. */
  onChanged: () => void;
}

/**
 * One package on the Deliveries tab: the purchase (payee, date, amount) and its
 * status on one line, edged in the status's colour, the package's whole journey
 * so far ("Delivered in 4d 3h", "Picked up after 4d 3h", "Waiting for you for
 * 2d 1h", "On the way for 2d 1h"), then the same stepper and event list the
 * transaction form draws. An order ready for pickup also offers "Mark as picked
 * up"; every other change happens in the transaction, which the payee opens.
 */
export function DeliveryPackageCard({ delivery, now, showStale, onChanged }: DeliveryPackageCardProps) {
  const t = useTranslations('deliveries');
  const { formatCurrency } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const { transaction } = delivery;
  const payee = transaction.payeeName ?? t('noPayee');
  const formatSpan = useFormatDeliverySpan();
  const statusLabel = useDeliveryStatusLabel();
  const { markCollected, isSaving, isDisabled } = useMarkDeliveryCollected(delivery, onChanged);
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
          <Badge variant={DELIVERY_STATUS_VARIANT[delivery.status]}>{statusLabel(delivery.status, deliveryPath(delivery))}</Badge>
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
      {delivery.status === 'ready_for_pickup' && (
        <div className="mb-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDisabled}
            isLoading={isSaving}
            aria-label={t('actions.markCollectedFor', { payee })}
            onClick={markCollected}
          >
            {t('actions.markCollected')}
          </Button>
        </div>
      )}
      <DeliveryPackageDetails delivery={delivery} label={t('tab.progressLabel', { payee })} now={now} />
    </Card>
  );
}
