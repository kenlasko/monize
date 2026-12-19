'use client';

import { useTranslations } from 'next-intl';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { DELIVERY_STATUSES, type DeliveryStatus } from '@/types/delivery';
import { DELIVERY_STATUS_COLOR } from './delivery-status-colors';
import type { Transaction } from '@/types/transaction';

/** Each status's pill colour, read from the one status colour map. */
export const DELIVERY_STATUS_VARIANT = Object.fromEntries(
  DELIVERY_STATUSES.map((status) => [status, DELIVERY_STATUS_COLOR[status].badge]),
) as Record<DeliveryStatus, BadgeVariant>;

type DeliveryRowFields = Pick<Transaction, 'deliveryStatus' | 'deliveryCount' | 'deliveryDeliveredCount'>;

/**
 * Whether a register row carries a tracked delivery. The counts are the
 * server's; they are absent on a surface whose endpoint does not count them,
 * which reads as none.
 */
export function rowHasDeliveries(transaction: DeliveryRowFields): boolean {
  return transaction.deliveryCount !== undefined && transaction.deliveryCount > 0;
}

/**
 * The pill beside a register row's payee name (docs/specs/delivery-tracking.md
 * section 10). One package reads its status ("In transit"); several read
 * "1 of 2 delivered", or "Delivered" once every one is. The caller shows it
 * only when `rowHasDeliveries`. `className` adds to the pill's own classes (the
 * register hides it below `sm`, where the payee has no width to spare).
 */
export function DeliveryStatusBadge({
  transaction,
  className,
}: {
  transaction: DeliveryRowFields;
  className?: string;
}) {
  const t = useTranslations('deliveries');
  const count = transaction.deliveryCount ?? 0;
  const delivered = transaction.deliveryDeliveredCount ?? 0;
  const allDelivered = count > 0 && delivered >= count;
  const status: DeliveryStatus = allDelivered ? 'delivered' : (transaction.deliveryStatus ?? 'order_received');
  const label =
    count > 1 && !allDelivered ? t('badge.partial', { delivered, count }) : t(`status.${status}`);

  return (
    <Badge
      variant={DELIVERY_STATUS_VARIANT[status]}
      data-testid="delivery-status-badge"
      aria-label={t('badge.ariaLabel', { label })}
      className={cn('shrink-0', className)}
    >
      {label}
    </Badge>
  );
}
