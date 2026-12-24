'use client';

import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { DELIVERY_STATUSES, type DeliveryEventView, type DeliveryStatus } from '@/types/delivery';
import { DELIVERY_PATH_STEPS, type DeliveryPath } from './delivery-path';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';

interface DeliveryStepperProps {
  /** The delivery's furthest status: every step of the path ranked at or below it is reached. */
  status: DeliveryStatus;
  /** Whose steps are drawn (`deliveryPath`). */
  path: DeliveryPath;
  /** Oldest first. The time under a step is its first event's. */
  events: readonly DeliveryEventView[];
  /** Names the list for assistive technology. */
  label: string;
}

/**
 * The path's dots joined by lines, the reached ones filled, with the time of
 * the first event of each step under it (docs/specs/delivery-tracking.md
 * sections 9 and 10, docs/specs/pickup-orders.md section 9). A step is reached
 * when its rank is at most the status's; one the emails skipped (a package
 * cannot be in transit without having shipped) is drawn as passed, with no time.
 */
export function DeliveryStepper({ status, path, events, label }: DeliveryStepperProps) {
  const t = useTranslations('deliveries');
  const { formatDateTime } = useDateFormat();
  const statusLabel = useDeliveryStatusLabel();
  const reachedRank = DELIVERY_STATUSES.indexOf(status);

  return (
    <ol aria-label={label} className="flex w-full items-start" data-testid="delivery-stepper">
      {DELIVERY_PATH_STEPS[path].map((step: DeliveryStatus, index) => {
        const reached = DELIVERY_STATUSES.indexOf(step) <= reachedRank;
        const first = events.find((event) => event.status === step);
        const time = first ? formatDateTime(first.occurredAt) : '';
        return (
          <li
            key={step}
            data-testid={`delivery-step-${step}`}
            data-reached={reached ? 'true' : 'false'}
            className="relative flex min-w-0 flex-1 flex-col items-center text-center"
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={`absolute left-[-50%] top-[7px] h-0.5 w-full ${
                  reached ? 'bg-blue-600 dark:bg-blue-400' : 'bg-gray-300 dark:bg-gray-600'
                }`}
              />
            )}
            <span
              aria-hidden="true"
              className={`relative z-10 h-4 w-4 rounded-full border-2 ${
                reached
                  ? 'border-blue-600 bg-blue-600 dark:border-blue-400 dark:bg-blue-400'
                  : 'border-gray-300 bg-white dark:border-gray-600 dark:bg-gray-800'
              }`}
            />
            <span
              className={`mt-1 px-0.5 text-[11px] leading-tight sm:text-xs ${
                reached ? 'font-medium text-gray-900 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {statusLabel(step, path)}
              <span className="sr-only">{reached ? t('stepper.reached') : t('stepper.notReached')}</span>
            </span>
            {time !== '' && (
              <span className="px-0.5 text-[10px] leading-tight text-gray-500 dark:text-gray-400 sm:text-[11px]">
                {time}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
