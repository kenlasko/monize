'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DocumentLibrarySummary } from '@/types/document-library';
import { groupContentTypes } from './document-groups';
import { useProviderLabel } from './useProviderLabel';

interface DocumentsSummaryProps {
  summary: DocumentLibrarySummary | null;
  isLoading: boolean;
  failed: boolean;
  onRetry: () => void;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {label}
      </dt>
      <dd className="mt-1 truncate text-lg font-semibold text-gray-900 dark:text-gray-100">
        {value}
      </dd>
      {hint && (
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>
      )}
    </div>
  );
}

function Breakdown({
  title,
  rows,
  emptyLabel,
  hint,
}: {
  title: string;
  hint?: string;
  rows: Array<{ key: string; label: string; value: string }>;
  emptyLabel: string;
}) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
        {title}
      </h3>
      {hint && <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{emptyLabel}</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((row) => (
            <li
              key={row.key}
              className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"
            >
              <span className="text-gray-700 dark:text-gray-300">{row.label}</span>
              <span className="text-gray-500 dark:text-gray-400">{row.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The totals over every document the reader stores (not the page below).
 * A failed read says so and offers a retry; it never renders as zero totals.
 */
export function DocumentsSummary({
  summary,
  isLoading,
  failed,
  onRetry,
}: DocumentsSummaryProps) {
  const t = useTranslations('settings.documents');
  const { formatBytes, formatNumber } = useNumberFormat();
  const providerLabel = useProviderLabel();

  if (isLoading) {
    return (
      <Card padding="md" className="mb-6" aria-busy="true">
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }

  if (failed || !summary) {
    return (
      <Card padding="md" className="mb-6">
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-700 dark:text-gray-300">{t('summaryFailed')}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        </div>
      </Card>
    );
  }

  const countAndSize = (count: number, bytes: number) =>
    t('summary.countAndSize', { count, size: formatBytes(bytes) });

  const typeRows = groupContentTypes(summary.byContentType).map((row) => ({
    key: row.group,
    label: t(`typeGroups.${row.group}`),
    value: countAndSize(row.count, row.bytes),
  }));
  const kindRows = summary.byParentKind.map((row) => ({
    key: row.kind,
    label: t(`kinds.${row.kind}`),
    value: countAndSize(row.count, row.bytes),
  }));
  const locationRows = summary.byStorageProvider.map((row) => ({
    key: row.provider,
    label: providerLabel(row.provider),
    value: countAndSize(row.count, row.bytes),
  }));

  return (
    <Card as="section" padding="md" className="mb-6" aria-label={t('summary.heading')}>
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label={t('summary.totalItems')} value={formatNumber(summary.totalItems, 0)} />
        <Stat
          label={t('summary.totalSize')}
          value={formatBytes(summary.totalBytes)}
          hint={t('summary.totalSizeHint')}
        />
        <Stat
          label={t('summary.scanOriginals')}
          value={t('summary.scanOriginalsValue', {
            count: summary.scanOriginals.count,
            size: formatBytes(summary.scanOriginals.bytes),
          })}
        />
        <Stat
          label={t('summary.largest')}
          value={
            summary.largest
              ? t('summary.largestValue', {
                  filename: summary.largest.filename,
                  size: formatBytes(summary.largest.byteSize),
                })
              : t('summary.largestNone')
          }
        />
        <Stat
          label={t('summary.activeProvider')}
          value={providerLabel(summary.activeStorageProvider)}
        />
      </dl>
      <div className="mt-6 grid gap-6 border-t border-gray-200 pt-4 dark:border-gray-700 sm:grid-cols-3">
        <Breakdown title={t('summary.byType')} rows={typeRows} emptyLabel={t('summary.none')} />
        <Breakdown title={t('summary.byKind')} rows={kindRows} emptyLabel={t('summary.none')} />
        <Breakdown
          title={t('summary.byLocation')}
          hint={t('summary.byLocationHint')}
          rows={locationRows}
          emptyLabel={t('summary.none')}
        />
      </div>
    </Card>
  );
}
