'use client';

import { useMemo, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ClockIcon } from '@heroicons/react/24/outline';
import { useDateFormat } from '@/hooks/useDateFormat';
import type { DeliveryEventView, DeliveryView } from '@/types/delivery';
import { deliveryEventDurations, splitDuration } from './delivery-timeline';
import { deliveryPath } from './delivery-path';
import { DeliveryStepper } from './DeliveryStepper';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';

/** A short line for who observed an event: an email, an AI reading of one, or a person. */
export function useDeliverySourceLabel() {
  const t = useTranslations('deliveries');
  return (event: DeliveryEventView) =>
    event.source === 'manual'
      ? t('source.manual')
      : event.detectedBy === 'ai'
        ? t('source.ai')
        : t('source.email');
}

/** A span as its two largest units ("2d 4h", "3h 10m"), translated. */
export function useFormatDeliverySpan() {
  const t = useTranslations('deliveries');
  return (ms: number): string => {
    const { days, hours, minutes } = splitDuration(ms);
    if (days > 0) return t('duration.days', { days, hours });
    if (hours > 0) return t('duration.hours', { hours, minutes });
    if (minutes > 0) return t('duration.minutes', { minutes });
    return t('duration.lessThanMinute');
  };
}

interface DeliveryPackageDetailsProps {
  delivery: DeliveryView;
  /** Names the stepper for assistive technology. */
  label: string;
  /** Drawn before the tracking number and carrier ("Package 2"). */
  lead?: ReactNode;
  /** Drawn at the end of the tracking line (the form's Update status and Stop tracking). */
  actions?: ReactNode;
  /** Drawn between the stepper and the events (the form's status panel). */
  children?: ReactNode;
  /** A control at the end of each event row (the form's remove button). */
  eventAction?: (event: DeliveryEventView) => ReactNode;
  /**
   * When the delivery was read. Given, each status change in the event list
   * shows the time spent in that status, an open one running to this instant
   * (so a render never reads the clock).
   */
  now?: number;
}

/**
 * One package as the transaction form and the Deliveries tab both draw it
 * (docs/specs/delivery-tracking.md section 10): the tracking number and
 * carrier, the stepper of its path, then the events oldest first with when each
 * came and where from, and the time spent in each status beside the event that
 * started it. Presentational: the owner loads the delivery and supplies any
 * controls, so both surfaces stay one drawing.
 */
export function DeliveryPackageDetails({
  delivery,
  label,
  lead,
  actions,
  children,
  eventAction,
  now,
}: DeliveryPackageDetailsProps) {
  const t = useTranslations('deliveries');
  const { formatDateTime } = useDateFormat();
  const sourceLabel = useDeliverySourceLabel();
  const statusLabel = useDeliveryStatusLabel();
  const path = deliveryPath(delivery);
  const formatSpan = useFormatDeliverySpan();
  const durations = useMemo(
    () => (now === undefined ? null : deliveryEventDurations(delivery, now)),
    [delivery, now],
  );

  const trackingParts = [
    delivery.trackingNumber && t('trackingNumber', { number: delivery.trackingNumber }),
    delivery.carrier && t('carrier', { carrier: delivery.carrier }),
  ].filter(Boolean);
  const hasTrackingLine = lead !== undefined || trackingParts.length > 0 || actions !== undefined;

  return (
    <div className="space-y-3" data-testid="delivery-package">
      {hasTrackingLine && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-sm text-gray-600 dark:text-gray-300">
            {lead !== undefined && <span className="font-medium">{lead}</span>}
            {trackingParts.map((part, index) => (
              <span key={index} className="break-all">
                {lead !== undefined || index > 0 ? ' · ' : ''}
                {part}
              </span>
            ))}
          </p>
          {actions}
        </div>
      )}

      <DeliveryStepper status={delivery.status} path={path} events={delivery.events} label={label} />

      {children}

      <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-700" aria-label={t('events.title')}>
        {delivery.events.map((event) => {
          const span = durations?.get(event.id);
          const status = statusLabel(event.status, path);
          return (
            <li key={event.id} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 text-gray-700 dark:text-gray-300">
                <span className="font-medium">{status}</span>
                <span className="text-gray-500 dark:text-gray-400">
                  {' · '}
                  {formatDateTime(event.occurredAt)}
                  {' · '}
                  {sourceLabel(event)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {span !== undefined && span !== null && (
                  <span
                    className="inline-flex items-center gap-1 whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-gray-400"
                    title={t('events.timeIn', { duration: formatSpan(span), status })}
                    data-testid="delivery-event-duration"
                  >
                    <ClockIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="sr-only">{t('events.timeIn', { duration: formatSpan(span), status })}</span>
                    <span aria-hidden="true">{formatSpan(span)}</span>
                  </span>
                )}
                {eventAction?.(event)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
