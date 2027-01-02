'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { QifImportJob } from '@/lib/import';

interface QifImportProgressProps {
  job: QifImportJob | null;
  onStartOver: () => void;
  /** Absent when the file went with a reload, so there is no review to go back to. */
  onBackToReview?: () => void;
}

/**
 * A full-file QIF import as it runs, and what to do when it does not finish.
 *
 * Once the rows are saved, the server's state wins over any reason for the
 * failure: "nothing was saved" over a committed import invites a second import
 * of the file, which doubles its transactions.
 */
export function QifImportProgress({
  job,
  onStartOver,
  onBackToReview,
}: QifImportProgressProps) {
  const t = useTranslations('import');
  const { formatNumber } = useNumberFormat();

  if (job?.status === 'failed') {
    const reason = job.dataCommitted
      ? t('qifImporting.failedAfterCommit')
      : job.errorMessage
        ? t('qifImporting.refused', { reason: job.errorMessage })
        : t('qifImporting.failed');
    return (
      <div className="max-w-xl mx-auto">
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
          <h2 className="text-lg font-semibold text-red-800 dark:text-red-300">
            {t('mnyImporting.failedHeading')}
          </h2>
          <p className="mt-1 text-sm text-red-700 dark:text-red-300">{reason}</p>
        </div>
        <div className="flex justify-between pt-4">
          <Button variant="outline" onClick={onStartOver}>
            {t('mnyImporting.startOver')}
          </Button>
          {onBackToReview && !job.dataCommitted && (
            <Button onClick={onBackToReview}>
              {t('qifImporting.backToReview')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const phase = job?.progress?.phase ?? 'preparing';
  const processed = job?.progress?.processed ?? 0;
  const total = job?.progress?.total ?? 0;
  const percent =
    total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

  return (
    <div className="max-w-xl mx-auto">
      <div className="bg-card border border-border rounded-lg p-6">
        <div className="flex items-center gap-3 mb-4">
          <LoadingSpinner size="sm" fullContainer={false} />
          <h2 className="text-lg font-semibold text-foreground">
            {t('qifImporting.heading')}
          </h2>
        </div>
        <p className="text-sm text-muted-foreground mb-4">
          {t('mnyImporting.doNotClose')}
        </p>
        <p className="text-sm font-medium text-foreground">
          {t(`mnyImporting.phases.${phase}`)}
          {total > 0 && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {t('mnyImporting.rowProgress', {
                processed: formatNumber(processed, 0),
                total: formatNumber(total, 0),
              })}
            </span>
          )}
        </p>
        {total > 0 && (
          <div
            className="mt-4 h-2 w-full rounded bg-muted"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t('qifImporting.heading')}
          >
            <div
              className="h-2 rounded bg-primary transition-all motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
