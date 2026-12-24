'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { EnvelopeIcon } from '@heroicons/react/24/outline';
import { ReportError } from '@/components/reports/ReportError';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { Select } from '@/components/ui/Select';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { deliveriesApi } from '@/lib/deliveries';
import { getErrorMessage } from '@/lib/errors';
import { tourAnchor, TOUR_ANCHORS } from '@/lib/tours/anchors';
import type { UnmatchedDeliveryEventView } from '@/types/delivery';
import { DELIVERY_STATUS_COLOR } from './delivery-status-colors';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';
import { DELIVERY_STATUS_VARIANT } from './DeliveryStatusBadge';

interface UnmatchedDeliveryEmailsProps {
  items: UnmatchedDeliveryEventView[] | null;
  isLoading: boolean;
  hasError: boolean;
  onRetry: () => void;
  /** After a link or a dismissal: both lists are read again. */
  onChanged: () => void;
}

/**
 * The delivery emails Monize read a status from but matched to no purchase,
 * each with the likely purchases to link it to and a Dismiss. A failed load is
 * an error with a retry, never an empty list.
 */
export function UnmatchedDeliveryEmails({ items, isLoading, hasError, onRetry, onChanged }: UnmatchedDeliveryEmailsProps) {
  const t = useTranslations('deliveries.tab.unmatched');
  return (
    <section
      aria-labelledby="delivery-unmatched-heading"
      className="space-y-3"
      {...tourAnchor(TOUR_ANCHORS.deliveriesUnmatched)}
    >
      <div>
        <h2 id="delivery-unmatched-heading" className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('title')}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('description')}</p>
      </div>
      {hasError ? (
        <ReportError message={t('loadFailed')} onRetry={onRetry} />
      ) : isLoading || !items ? (
        <Skeleton className="h-24 w-full" />
      ) : items.length === 0 ? (
        <Card padding="md">
          <EmptyState icon={<EnvelopeIcon />} title={t('empty')} />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {items.map((item) => (
            <li key={item.id}>
              <UnmatchedRow item={item} onChanged={onChanged} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function UnmatchedRow({ item, onChanged }: { item: UnmatchedDeliveryEventView; onChanged: () => void }) {
  const t = useTranslations('deliveries');
  const statusLabel = useDeliveryStatusLabel();
  const { formatCurrency } = useNumberFormat();
  const { formatDate, formatDateTime } = useDateFormat();
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>, success: string, failure: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      onChanged();
    } catch (error) {
      toast.error(getErrorMessage(error, failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      padding="md"
      className="h-full border-l-4"
      style={{ borderLeftColor: DELIVERY_STATUS_COLOR[item.status].chart }}
      data-testid="delivery-unmatched-row"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">{item.email.subject}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t('tab.unmatched.from', { sender: item.email.fromAddress })}
            {' · '}
            {formatDateTime(item.email.date)}
          </p>
        </div>
        <Badge variant={DELIVERY_STATUS_VARIANT[item.status]}>
          {t('tab.unmatched.reads', { status: statusLabel(item.status) })}
        </Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {item.candidates.length > 0 ? (
          <>
            <div className="w-full min-w-0 sm:w-auto sm:flex-1">
              <Select
                id={`delivery-link-${item.id}`}
                aria-label={t('tab.unmatched.chooseLabel')}
                value={chosen}
                onChange={(e) => setChosen(e.target.value)}
                options={[
                  { value: '', label: t('tab.unmatched.choosePlaceholder') },
                  ...item.candidates.map((candidate) => ({
                    value: candidate.id,
                    label: t('tab.unmatched.candidate', {
                      payee: candidate.payeeName ?? t('noPayee'),
                      date: formatDate(candidate.transactionDate),
                      amount: formatCurrency(candidate.amount, candidate.currencyCode),
                    }),
                  })),
                ]}
              />
            </div>
            <Button
              size="sm"
              disabled={!chosen || busy}
              onClick={() =>
                run(
                  () => deliveriesApi.linkEvent(item.id, chosen),
                  t('tab.unmatched.linked'),
                  t('tab.unmatched.linkFailed'),
                )
              }
            >
              {t('tab.unmatched.link')}
            </Button>
          </>
        ) : (
          <span className="text-sm text-gray-500 dark:text-gray-400">{t('tab.unmatched.noCandidates')}</span>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            run(
              () => deliveriesApi.dismissEvent(item.id),
              t('tab.unmatched.dismissed'),
              t('tab.unmatched.dismissFailed'),
            )
          }
        >
          {t('tab.unmatched.dismiss')}
        </Button>
      </div>
    </Card>
  );
}
