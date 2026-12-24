'use client';

import { useCallback, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { deliveriesApi } from '@/lib/deliveries';
import { getErrorMessage } from '@/lib/errors';

/**
 * "Mark as picked up" (docs/specs/pickup-orders.md section 9): adds a manual
 * `collected` event with no date, which the server sets to now. A second click
 * while one is saving is ignored (a ref, because state is stale until the next
 * render), and `onCollected` runs only after success, so a failure leaves the
 * row as it was.
 */
export function useMarkDeliveryCollected(onCollected: () => void) {
  const t = useTranslations('deliveries');
  const [isSaving, setIsSaving] = useState(false);
  const inFlight = useRef(false);

  const markCollected = useCallback(
    async (deliveryId: string) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setIsSaving(true);
      try {
        await deliveriesApi.addEvent(deliveryId, { status: 'collected' });
        toast.success(t('toasts.updated'));
        onCollected();
      } catch (error) {
        toast.error(getErrorMessage(error, t('toasts.updateFailed')));
      } finally {
        inFlight.current = false;
        setIsSaving(false);
      }
    },
    [onCollected, t],
  );

  return { markCollected, isSaving };
}
