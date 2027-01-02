'use client';

import { useTranslations } from 'next-intl';
import type { ImportDuplicateReviewFile } from '@/app/import/import-utils';
import { ScheduledMatchCard } from '@/components/import/ScheduledMatchCard';
import { Card } from '@/components/ui/Card';
import { useDateFormat } from '@/hooks/useDateFormat';
import {
  scheduledMatchKey,
  schedulesOfEarlierFiles,
  type ResolvedScheduledMatch,
  type ScheduledChoice,
} from '@/lib/import-scheduled';

interface ScheduledMatchListProps {
  review: readonly ImportDuplicateReviewFile[];
  resolved: ReadonlyMap<string, ResolvedScheduledMatch>;
  onChange: (key: string, choice: ScheduledChoice) => void;
  disabled: boolean;
}

/**
 * The rows that look like a scheduled bill or deposit still due, and those
 * whose schedule has an earlier occurrence to post or skip first
 * (docs/specs/import-scheduled-match.md sections 4 and 5).
 */
export function ScheduledMatchList({ review, resolved, onChange, disabled }: ScheduledMatchListProps) {
  const t = useTranslations('import.scheduled');
  const tRow = useTranslations('import.duplicates');
  const { formatDate } = useDateFormat();
  const files = review.filter((file) => file.scheduledMatches.length + file.scheduledBlocked.length > 0);
  const total = files.reduce(
    (sum, file) => sum + file.scheduledMatches.length + file.scheduledBlocked.length,
    0,
  );
  if (total === 0) return null;
  const earlierFiles = schedulesOfEarlierFiles(files);

  return (
    <Card padding="md">
      <h2 className="mb-2 text-xl font-semibold text-gray-900 dark:text-gray-100">
        {t('heading', { count: total })}
      </h2>
      <p className="mb-4 text-sm text-gray-600 dark:text-gray-300">{t('intro')}</p>
      <div className="space-y-6">
        {files.map((file) => (
          <section
            key={file.fileIndex}
            aria-label={tRow('fileHeading', { file: file.fileName, account: file.accountName })}
          >
            {review.length > 1 && (
              <h3 className="mb-2 font-medium text-gray-900 dark:text-gray-100">
                {tRow('fileHeading', { file: file.fileName, account: file.accountName })}
              </h3>
            )}
            {file.scheduledMatches.length > 0 && (
              <ul className="space-y-4">
                {file.scheduledMatches.map((match) => {
                  const key = scheduledMatchKey(file.fileIndex, match.row);
                  const answer = resolved.get(key);
                  return answer ? (
                    <li key={key}>
                      <ScheduledMatchCard
                        matchKey={key}
                        resolved={answer}
                        currencyCode={file.currencyCode}
                        onChange={(choice) => onChange(key, choice)}
                        disabled={disabled}
                      />
                    </li>
                  ) : null;
                })}
              </ul>
            )}
            {file.scheduledBlocked.length > 0 && (
              <div className="mt-4 space-y-1 text-sm text-gray-700 first:mt-0 dark:text-gray-300">
                <h4 className="font-medium text-gray-900 dark:text-gray-100">{t('blockedHeading')}</h4>
                <p>{t('blockedIntro')}</p>
                {file.scheduledBlocked.some((row) =>
                  earlierFiles.get(file.fileIndex)?.has(row.scheduledTransactionId),
                ) && <p>{t('blockedOtherFile')}</p>}
                <ul className="list-disc space-y-1 pl-5">
                  {file.scheduledBlocked.map((row) => (
                    <li key={row.row}>
                      {t('blockedRow', {
                        payee: row.payee ?? tRow('noPayee'),
                        date: formatDate(row.transactionDate),
                        name: row.name,
                        dueDate: formatDate(row.dueDate),
                        blockedBy: formatDate(row.blockedByDueDate),
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        ))}
      </div>
    </Card>
  );
}
