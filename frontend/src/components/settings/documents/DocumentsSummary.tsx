'use client';

import { useTranslations } from 'next-intl';
import {
  ArchiveBoxIcon,
  CameraIcon,
  CloudArrowUpIcon,
  DocumentTextIcon,
} from '@heroicons/react/24/outline';
import { summaryGridClass } from '@/components/accounts/shared/SummaryCardGrid';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SummaryCard, SummaryIcons } from '@/components/ui/SummaryCard';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DocumentLibrarySummary } from '@/types/document-library';
import { DocumentsBreakdown } from './DocumentsBreakdown';
import type { BreakdownSlice } from './DocumentsDonut';
import { groupContentTypes } from './document-groups';
import { useProviderLabel } from './useProviderLabel';

interface DocumentsSummaryProps {
  summary: DocumentLibrarySummary | null;
  isLoading: boolean;
  failed: boolean;
  onRetry: () => void;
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

  const countAndSize = (slice: BreakdownSlice) =>
    t('summary.countAndSize', { count: slice.count, size: formatBytes(slice.bytes) });

  const typeSlices = groupContentTypes(summary.byContentType).map((row) => ({
    key: row.group,
    label: t(`typeGroups.${row.group}`),
    count: row.count,
    bytes: row.bytes,
  }));
  const kindSlices = summary.byParentKind.map((row) => ({
    key: row.kind,
    label: t(`kinds.${row.kind}`),
    count: row.count,
    bytes: row.bytes,
  }));
  const locationSlices = summary.byStorageProvider.map((row) => ({
    key: row.provider,
    label: providerLabel(row.provider),
    count: row.count,
    bytes: row.bytes,
  }));

  return (
    <section aria-label={t('summary.heading')} className="mb-6 space-y-4">
      <div className={summaryGridClass(5)}>
        <SummaryCard
          label={t('summary.totalItems')}
          value={formatNumber(summary.totalItems, 0)}
          icon={SummaryIcons.list}
        />
        <SummaryCard
          lead
          label={t('summary.totalSize')}
          value={formatBytes(summary.totalBytes)}
          icon={<ArchiveBoxIcon className="h-6 w-6 text-blue-400" />}
          hint={t('summary.totalSizeHint')}
        />
        <SummaryCard
          label={t('summary.scanOriginals')}
          value={t('summary.scanOriginalsValue', {
            count: summary.scanOriginals.count,
            size: formatBytes(summary.scanOriginals.bytes),
          })}
          icon={<CameraIcon className="h-6 w-6 text-green-400" />}
        />
        <SummaryCard
          label={t('summary.largest')}
          value={
            summary.largest
              ? t('summary.largestValue', {
                  filename: summary.largest.filename,
                  size: formatBytes(summary.largest.byteSize),
                })
              : t('summary.largestNone')
          }
          icon={<DocumentTextIcon className="h-6 w-6 text-yellow-400" />}
        />
        <SummaryCard
          label={t('summary.activeProvider')}
          value={providerLabel(summary.activeStorageProvider)}
          icon={<CloudArrowUpIcon className="h-6 w-6 text-blue-400" />}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <DocumentsBreakdown
          title={t('summary.byType')}
          slices={typeSlices}
          emptyLabel={t('summary.none')}
          countAndSize={countAndSize}
        />
        <DocumentsBreakdown
          title={t('summary.byKind')}
          slices={kindSlices}
          emptyLabel={t('summary.none')}
          countAndSize={countAndSize}
        />
        <DocumentsBreakdown
          title={t('summary.byLocation')}
          hint={t('summary.byLocationHint')}
          slices={locationSlices}
          emptyLabel={t('summary.none')}
          countAndSize={countAndSize}
        />
      </div>
    </section>
  );
}
