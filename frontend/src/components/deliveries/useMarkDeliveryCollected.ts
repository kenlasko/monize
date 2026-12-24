'use client';

import { useCallback, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { deliveriesApi } from '@/lib/deliveries';
import { getErrorMessage } from '@/lib/errors';
import type { DeliveryView } from '@/types/delivery';

/**
 * "Mark as picked up" (docs/specs/pickup-orders.md section 9): adds a manual
 * `collected` event with no date, which the server sets to now. A second click
 * while one is saving is ignored (a ref, because state is stale until the next
 * render), and `onCollected` runs only after success, so a failure leaves the
 * row as it was. After success it stays disabled until the reload brings the
 * delivery as it is now: the row still reads "Ready for pickup" until then, and
 * another click would add a second event.
 */
export function useMarkDeliveryCollected(delivery: DeliveryView, onCollected: () => void) {
  const t = useTranslations('deliveries');
  const [isSaving, setIsSaving] = useState(false);
  /** The delivery as it was read when it was marked; a reload replaces the object. */
  const [marked, setMarked] = useState<DeliveryView | null>(null);
  const inFlight = useRef(false);
  const isMarked = marked === delivery;

  const markCollected = useCallback(async () => {
    if (inFlight.current || isMarked) return;
    inFlight.current = true;
    setIsSaving(true);
    try {
      await deliveriesApi.addEvent(delivery.id, { status: 'collected' });
      setMarked(delivery);
      toast.success(t('toasts.updated'));
      onCollected();
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.updateFailed')));
    } finally {
      inFlight.current = false;
      setIsSaving(false);
    }
  }, [delivery, isMarked, onCollected, t]);

  return { markCollected, isSaving, isDisabled: isSaving || isMarked };
}
