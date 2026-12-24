'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import type { DeliveryStatus } from '@/types/delivery';
import type { DeliveryPath } from './delivery-path';

/**
 * A status's name. Every surface reads it here so a store pickup's
 * `ready_to_ship` is "Being prepared" in one place (docs/specs/pickup-orders.md
 * section 9); without a path the status reads as it does everywhere else.
 */
export function useDeliveryStatusLabel() {
  const t = useTranslations('deliveries');
  return useCallback(
    (status: DeliveryStatus, path?: DeliveryPath): string =>
      path === 'store_pickup' && status === 'ready_to_ship' ? t('status.beingPrepared') : t(`status.${status}`),
    [t],
  );
}
