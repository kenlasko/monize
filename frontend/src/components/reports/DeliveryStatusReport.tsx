'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { deliveriesApi } from '@/lib/deliveries';
import { getErrorMessage } from '@/lib/errors';
import type {
  DeliveryListState,
  DeliveryView,
  UnmatchedDeliveryEventView,
} from '@/types/delivery';
import { Select } from '@/components/ui/Select';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { TabPanel, Tabs, type TabItem } from '@/components/ui/Tabs';
import { ReportError } from '@/components/reports/ReportError';
import { DELIVERY_STATUS_VARIANT } from '@/components/deliveries/DeliveryStatusBadge';
import {
  buildDeliveryTimeline,
  splitDuration,
} from '@/components/deliveries/delivery-timeline';
import { useReportData } from '@/hooks/useReportData';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';

type ReportTab = Extract<DeliveryListState, 'active' | 'past'>;

const ID_PREFIX = 'delivery-status';

const transactionHref = (transactionId: string) => `/transactions?targetTransactionId=${transactionId}`;

export function DeliveryStatusReport() {
  const t = useTranslations('deliveries');
  const [tab, setTab] = useState<ReportTab>('active');

  const tabs: readonly TabItem<ReportTab>[] = [
    { key: 'active', label: t('report.current') },
    { key: 'past', label: t('report.past') },
  ];

  const deliveries = useReportData(
    // `loadedAt` is when the list was read: the span a still-moving package has
    // spent in its status runs to that instant, so a render never reads the clock.
    // `state` says which tab the list is for: the hook keeps the previous value
    // and error until the new fetch settles, so a mismatch means "still loading".
    async () => {
      try {
        return { items: await deliveriesApi.list(tab), loadedAt: Date.now(), state: tab };
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { state: tab });
      }
    },
    [tab],
  );
  const loaded = deliveries.data?.state === tab ? deliveries.data : null;
  const loadError = (deliveries.error as (Error & { state?: ReportTab }) | null)?.state === tab ? deliveries.error : null;
  const unmatched = useReportData(() => deliveriesApi.listUnmatched(), []);

  return (
    <div className="space-y-6">
      <Tabs
        tabs={tabs}
        value={tab}
        onChange={setTab}
        idPrefix={ID_PREFIX}
        ariaLabel={t('report.tabsLabel')}
      />
      {tabs.map(({ key }) => (
        <TabPanel key={key} idPrefix={ID_PREFIX} tabKey={key} isActive={key === tab}>
          {loadError ? (
            <ReportError message={t('report.loadFailed')} onRetry={deliveries.reload} />
          ) : deliveries.isLoading || !loaded ? (
            <Skeleton className="h-40 w-full" />
          ) : loaded.items.length === 0 ? (
            <Card padding="md">
              <EmptyState
                title={key === 'active' ? t('report.emptyCurrent') : t('report.emptyPast')}
              />
            </Card>
          ) : (
            <ul className="space-y-4">
              {loaded.items.map((delivery) => (
                <li key={delivery.id}>
                  <DeliveryRow delivery={delivery} now={loaded.loadedAt} showStale={key === 'past'} />
                </li>
              ))}
            </ul>
          )}
        </TabPanel>
      ))}
      <UnmatchedEmails
        items={unmatched.data}
        isLoading={unmatched.isLoading}
        hasError={!!unmatched.error}
        onRetry={unmatched.reload}
        onChanged={() => {
          unmatched.reload();
          deliveries.reload();
        }}
      />
    </div>
  );
}

function DeliveryRow({ delivery, now, showStale }: { delivery: DeliveryView; now: number; showStale: boolean }) {
  const t = useTranslations('deliveries');
  const { formatCurrency } = useNumberFormat();
  const { formatDate, formatDateTime } = useDateFormat();
  const { transaction } = delivery;
  const payee = transaction.payeeName ?? t('report.noPayee');
  const timeline = useMemo(() => buildDeliveryTimeline(delivery, now), [delivery, now]);

  const formatSpan = (ms: number): string => {
    const { days, hours, minutes } = splitDuration(ms);
    if (days > 0) return t('report.duration.days', { days, hours });
    if (hours > 0) return t('report.duration.hours', { hours, minutes });
    if (minutes > 0) return t('report.duration.minutes', { minutes });
    return t('report.duration.lessThanMinute');
  };

  return (
    <Card padding="md" data-testid="delivery-report-row">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Link
          href={transactionHref(transaction.id)}
          aria-label={t('report.openTransaction', { payee })}
          className="min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <span className="block truncate text-base font-medium text-gray-900 dark:text-gray-100">{payee}</span>
          <span className="block text-sm text-gray-500 dark:text-gray-400">
            {formatDate(transaction.transactionDate)}
            {' \u00b7 '}
            {formatCurrency(transaction.amount, transaction.currencyCode)}
          </span>
        </Link>
        <div className="flex flex-col items-end gap-1">
          <Badge variant={DELIVERY_STATUS_VARIANT[delivery.status]}>{t(`status.${delivery.status}`)}</Badge>
          {showStale && delivery.stale && (
            <span className="text-xs text-amber-700 dark:text-amber-400">{t('report.noRecentUpdate')}</span>
          )}
        </div>
      </div>
      {(delivery.trackingNumber || delivery.carrier) && (
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          {[
            delivery.trackingNumber && t('trackingNumber', { number: delivery.trackingNumber }),
            delivery.carrier && t('carrier', { carrier: delivery.carrier }),
          ]
            .filter(Boolean)
            .join(' \u00b7 ')}
        </p>
      )}
      <h3 className="mt-3 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {t('report.timeline')}
      </h3>
      <ol className="mt-1 space-y-1" data-testid="delivery-report-timeline">
        {timeline.map((entry) => (
          <li
            key={`${entry.status}-${entry.at}`}
            className="flex flex-wrap items-baseline justify-between gap-2 text-sm"
          >
            <span className="text-gray-900 dark:text-gray-100">
              {t('report.statusSince', { status: t(`status.${entry.status}`), time: formatDateTime(entry.at) })}
            </span>
            {entry.durationMs !== null && (
              <span className="text-gray-500 dark:text-gray-400" data-testid="delivery-report-duration">
                {formatSpan(entry.durationMs)}
              </span>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

interface UnmatchedEmailsProps {
  items: UnmatchedDeliveryEventView[] | null;
  isLoading: boolean;
  hasError: boolean;
  onRetry: () => void;
  onChanged: () => void;
}

function UnmatchedEmails({ items, isLoading, hasError, onRetry, onChanged }: UnmatchedEmailsProps) {
  const t = useTranslations('deliveries');
  return (
    <section aria-labelledby="delivery-unmatched-heading" className="space-y-3">
      <div>
        <h2 id="delivery-unmatched-heading" className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('report.unmatched.title')}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('report.unmatched.description')}</p>
      </div>
      {hasError ? (
        <ReportError message={t('report.unmatched.loadFailed')} onRetry={onRetry} />
      ) : isLoading || !items ? (
        <Skeleton className="h-24 w-full" />
      ) : items.length === 0 ? (
        <Card padding="md">
          <EmptyState title={t('report.unmatched.empty')} />
        </Card>
      ) : (
        <ul className="space-y-3">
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

  const selectId = `delivery-link-${item.id}`;

  return (
    <Card padding="md" data-testid="delivery-unmatched-row">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">{item.email.subject}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t('report.unmatched.from', { sender: item.email.fromAddress })}
            {' \u00b7 '}
            {formatDateTime(item.email.date)}
          </p>
        </div>
        <Badge variant={DELIVERY_STATUS_VARIANT[item.status]}>
          {t('report.unmatched.reads', { status: t(`status.${item.status}`) })}
        </Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {item.candidates.length > 0 ? (
          <>
            <div className="min-w-0 flex-1 sm:max-w-md">
              <Select
                id={selectId}
                aria-label={t('report.unmatched.chooseLabel')}
                value={chosen}
                onChange={(e) => setChosen(e.target.value)}
                options={[
                  { value: '', label: t('report.unmatched.choosePlaceholder') },
                  ...item.candidates.map((candidate) => ({
                    value: candidate.id,
                    label: t('report.unmatched.candidate', {
                      payee: candidate.payeeName ?? t('report.noPayee'),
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
                  t('report.unmatched.linked'),
                  t('report.unmatched.linkFailed'),
                )
              }
            >
              {t('report.unmatched.link')}
            </Button>
          </>
        ) : (
          <span className="text-sm text-gray-500 dark:text-gray-400">{t('report.unmatched.noCandidates')}</span>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            run(
              () => deliveriesApi.dismissEvent(item.id),
              t('report.unmatched.dismissed'),
              t('report.unmatched.dismissFailed'),
            )
          }
        >
          {t('report.unmatched.dismiss')}
        </Button>
      </div>
    </Card>
  );
}
