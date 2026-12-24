'use client';

import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { TrashIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { deliveriesApi } from '@/lib/deliveries';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import type { DeliveryEventView, DeliveryView } from '@/types/delivery';
import { deliveryPath } from './delivery-path';
import { DeliveryPackageDetails } from './DeliveryPackageDetails';
import { DeliveryStatusForm, type DeliveryStatusFormValues } from './DeliveryStatusForm';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';

const logger = createLogger('DeliveryProgress');

type Panel = { kind: 'update'; deliveryId: string } | null;

interface DeliveryProgressProps {
  /** The saved transaction whose packages are shown. */
  transactionId: string;
  /** Called after a change so the host can refresh what shows the register's badge. */
  onChanged?: () => void;
}

/**
 * Delivery tracking in the transaction edit form (docs/specs/delivery-tracking.md
 * section 10): one stepper per package, its tracking number and carrier, an
 * event list with a remove action per event, and "Update status" and "Stop
 * tracking" per package. It shows only what Monize detected: a transaction with
 * no delivery renders nothing (no empty state, no loading placeholder), so the
 * form looks as it always did until a package is matched to it. It loads and
 * changes deliveries through `deliveriesApi` itself, so the form holds no
 * state for it. Mount it with `key={transactionId}`: it keeps what it loaded.
 */
export function DeliveryProgress({ transactionId, onChanged }: DeliveryProgressProps) {
  const t = useTranslations('deliveries');
  const statusLabel = useDeliveryStatusLabel();
  // `loadedAt` is when the list was read: a status still open runs to it.
  const [loaded, setLoaded] = useState<{ deliveries: DeliveryView[]; loadedAt: number } | null>(null);
  const deliveries = loaded?.deliveries ?? null;
  const [loadFailed, setLoadFailed] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [stopping, setStopping] = useState<DeliveryView | null>(null);

  // Bumped after each change: the effect below asks again.
  const [reloads, setReloads] = useState(0);
  const load = useCallback(() => setReloads((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    deliveriesApi
      .forTransaction(transactionId)
      .then((result) => {
        if (cancelled) return;
        setLoaded({ deliveries: result, loadedAt: Date.now() });
        setLoadFailed(false);
      })
      .catch((error) => {
        logger.error('Failed to load the transaction deliveries:', error);
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [transactionId, reloads]);

  /** Runs one change, then reloads; the failure is a toast and leaves the panel open. */
  const run = async (action: () => Promise<unknown>, success: string, failure: string): Promise<boolean> => {
    setIsSaving(true);
    try {
      await action();
      toast.success(success);
      load();
      onChanged?.();
      return true;
    } catch (error) {
      toast.error(getErrorMessage(error, failure));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const updateStatus = async (delivery: DeliveryView, values: DeliveryStatusFormValues) => {
    if (await run(() => deliveriesApi.addEvent(delivery.id, values), t('toasts.updated'), t('toasts.updateFailed'))) {
      setPanel(null);
    }
  };

  const stopTracking = async (delivery: DeliveryView) => {
    setStopping(null);
    await run(() => deliveriesApi.stopTracking(delivery.id), t('toasts.stopped'), t('toasts.stopFailed'));
  };

  const removeEvent = (event: DeliveryEventView) =>
    run(() => deliveriesApi.removeEvent(event.id), t('toasts.eventRemoved'), t('toasts.eventRemoveFailed'));

  // This sits inside the transaction's `<form>`: Enter in one of its inputs
  // must not save the transaction.
  const swallowEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') event.preventDefault();
  };

  // One package: the buttons sit level with the section title; several: level with each package's label.
  const actionButtons = (delivery: DeliveryView) => (
    <div className="flex gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setPanel({ kind: 'update', deliveryId: delivery.id })}
      >
        {t('actions.update')}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => setStopping(delivery)}>
        {t('actions.stop')}
      </Button>
    </div>
  );

  if (loadFailed && deliveries === null) {
    return (
      <p className="text-sm text-red-600 dark:text-red-400" role="alert" data-testid="delivery-progress-error">
        {t('loadFailed')}
      </p>
    );
  }
  // Nothing detected (or not loaded yet): the form shows no delivery section.
  if (deliveries === null || deliveries.length === 0) return null;

  return (
    <section
      aria-label={t('title')}
      className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700"
      data-testid="delivery-progress"
      onKeyDown={swallowEnter}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('title')}</h3>
        {deliveries.length === 1 && actionButtons(deliveries[0])}
      </div>

      {loadFailed && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert" data-testid="delivery-progress-error">
          {t('loadFailed')}
        </p>
      )}

      {deliveries.map((delivery, index) => {
        const label = deliveries.length > 1 ? t('package', { number: index + 1 }) : t('title');
        return (
          <DeliveryPackageDetails
            key={delivery.id}
            delivery={delivery}
            label={label}
            now={loaded?.loadedAt}
            lead={deliveries.length > 1 ? label : undefined}
            actions={deliveries.length > 1 ? actionButtons(delivery) : undefined}
            eventAction={(event) => (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => removeEvent(event)}
                aria-label={t('events.remove', { status: statusLabel(event.status, deliveryPath(delivery)) })}
                title={t('events.removeTitle')}
                className="shrink-0 rounded p-1 text-gray-500 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:text-gray-400 dark:hover:text-red-400"
              >
                <TrashIcon className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          >
            {panel?.deliveryId === delivery.id && (
              <DeliveryStatusForm
                initialStatus={delivery.status}
                path={deliveryPath(delivery)}
                submitLabel={t('actions.saveStatus')}
                isSubmitting={isSaving}
                onSubmit={(values) => updateStatus(delivery, values)}
                onCancel={() => setPanel(null)}
              />
            )}
          </DeliveryPackageDetails>
        );
      })}

      <ConfirmDialog
        isOpen={stopping !== null}
        title={t('stopDialog.title')}
        message={t('stopDialog.message')}
        confirmLabel={t('stopDialog.confirm')}
        onConfirm={() => stopping && stopTracking(stopping)}
        onCancel={() => setStopping(null)}
        pushHistory
      />
    </section>
  );
}
