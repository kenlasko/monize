'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { useDateFormat } from '@/hooks/useDateFormat';
import { datetimeLocalToIso, isoToDatetimeLocal, resolveTimezone } from '@/lib/utils';
import {
  CARRIER_MAX_LENGTH,
  DELIVERY_STATUSES,
  TRACKING_NUMBER_MAX_LENGTH,
  type DeliveryStatus,
} from '@/types/delivery';
import type { DeliveryPath } from './delivery-path';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';

/**
 * What a carrier's collection or delivery means once the order was at the
 * counter: that the person has it (docs/specs/pickup-orders.md section 3).
 * "Picked up" says so, so these two are not offered beside it.
 */
const COUNTED_AS_PICKED_UP: readonly DeliveryStatus[] = ['picked_up', 'delivered'];

export interface DeliveryStatusFormValues {
  status: DeliveryStatus;
  /** An ISO instant, or undefined for "now". */
  occurredAt?: string;
  trackingNumber?: string;
  carrier?: string;
}

interface DeliveryStatusFormProps {
  /** Also ask for the tracking number and carrier (starting to track). */
  withPackageFields?: boolean;
  /** The status the picker starts on. */
  initialStatus: DeliveryStatus;
  /** The delivery's path: what `ready_to_ship` is called, and which statuses still mean what they say. */
  path?: DeliveryPath;
  submitLabel: string;
  isSubmitting: boolean;
  onSubmit: (values: DeliveryStatusFormValues) => void;
  onCancel: () => void;
}

/**
 * The inline form of "Track delivery" and "Update status": a status, an
 * optional date-time (now when empty, read in the timezone chosen in
 * Preferences) and, when starting, an optional tracking number and carrier.
 * It sits inside the transaction form, so it is not a `<form>` of its own and
 * Enter inside it is swallowed by the host rather than saving the transaction.
 */
export function DeliveryStatusForm({
  withPackageFields = false,
  initialStatus,
  path,
  submitLabel,
  isSubmitting,
  onSubmit,
  onCancel,
}: DeliveryStatusFormProps) {
  const t = useTranslations('deliveries');
  const statusLabel = useDeliveryStatusLabel();
  const { timezone } = useDateFormat();
  const [status, setStatus] = useState<DeliveryStatus>(initialStatus);
  const [occurredAt, setOccurredAt] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [carrier, setCarrier] = useState('');
  const isPickup = path !== undefined && path !== 'delivery';
  const statuses = isPickup
    ? DELIVERY_STATUSES.filter((value) => !COUNTED_AS_PICKED_UP.includes(value))
    : DELIVERY_STATUSES;

  // A package cannot have been seen in the future: the input's latest value is
  // now, written in the zone the typed value is read in.
  const maxOccurredAt = isoToDatetimeLocal(new Date().toISOString(), resolveTimezone(timezone));

  const submit = () => {
    const values: DeliveryStatusFormValues = { status };
    if (occurredAt) values.occurredAt = datetimeLocalToIso(occurredAt, resolveTimezone(timezone));
    if (withPackageFields) {
      if (trackingNumber.trim()) values.trackingNumber = trackingNumber.trim();
      if (carrier.trim()) values.carrier = carrier.trim();
    }
    onSubmit(values);
  };

  return (
    <div className="space-y-3 rounded-md border border-gray-200 p-3 dark:border-gray-700" data-testid="delivery-status-form">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select
          label={t('form.status')}
          value={status}
          onChange={(event) => setStatus(event.target.value as DeliveryStatus)}
          options={statuses.map((value) => ({ value, label: statusLabel(value, path) }))}
        />
        <Input
          label={t('form.occurredAt')}
          type="datetime-local"
          max={maxOccurredAt}
          value={occurredAt}
          onChange={(event) => setOccurredAt(event.target.value)}
        />
        {withPackageFields && (
          <>
            <Input
              label={t('form.trackingNumber')}
              value={trackingNumber}
              maxLength={TRACKING_NUMBER_MAX_LENGTH}
              onChange={(event) => setTrackingNumber(event.target.value)}
            />
            <Input
              label={t('form.carrier')}
              value={carrier}
              maxLength={CARRIER_MAX_LENGTH}
              onChange={(event) => setCarrier(event.target.value)}
            />
          </>
        )}
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.occurredAtHelp')}</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={isSubmitting}>
          {t('form.cancel')}
        </Button>
        <Button type="button" size="sm" onClick={submit} isLoading={isSubmitting} disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
