'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ScheduledMatchList } from '@/components/import/ScheduledMatchList';
import { ImportPreviewDuplicatePanel } from '@/components/import-preview/ImportPreviewDuplicatePanel';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useDuplicateChoices } from '@/hooks/useDuplicateChoices';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { gainLossColor } from '@/lib/format';
import { duplicateChoiceOf, duplicateOptions } from '@/lib/import-duplicates';
import {
  resolveScheduledMatches,
  scheduledPostsOf,
  withScheduledChoice,
  type ScheduledChoices,
} from '@/lib/import-scheduled';
import type { ImportDuplicateReviewFile, ImportFileDecisions } from '@/app/import/import-utils';
import type { ImportDuplicateAction } from '@/types/import-preview';

/** The key a row's decision is kept under: its file and its position in it. */
const keyOf = (fileIndex: number, row: number) => `${fileIndex}:${row}`;

/**
 * The decisions of the duplicates step about one file: every listed pair gets
 * one, `keep` unless the person chose otherwise.
 */
function duplicateDecisionsOf(
  file: ImportDuplicateReviewFile,
  choiceOf: (key: string, options: readonly ImportDuplicateAction[]) => ImportDuplicateAction,
): ImportFileDecisions['duplicateDecisions'] {
  return file.rows.map((row) => ({
    row: row.row,
    transactionId: row.existingTransaction.id,
    action: choiceOf(keyOf(file.fileIndex, row.row), row.duplicateActions),
  }));
}

interface DuplicatesStepProps {
  review: readonly ImportDuplicateReviewFile[];
  isLoading: boolean;
  onBack: () => void;
  onImport: (decisions: ReadonlyMap<number, ImportFileDecisions>) => void;
}

/**
 * What the person decides immediately before the import: the rows that look
 * like a scheduled transaction still due (docs/specs/import-scheduled-match.md),
 * and the rows that look like transactions already in the account
 * (docs/specs/import-duplicate-review.md section 5). Each possible duplicate
 * shows the file's row beside the transaction it looks like and what to do with
 * it; every one is "Keep mine" until changed, so nothing the person did not
 * choose is written twice.
 */
export function DuplicatesStep({ review, isLoading, onBack, onImport }: DuplicatesStepProps) {
  const t = useTranslations('import.duplicates');
  // The same labels the existing transaction's side uses.
  const tFact = useTranslations('import.preview.duplicate');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const { choices, setChoice } = useDuplicateChoices();

  const choiceOf = (key: string, options: readonly ImportDuplicateAction[]): ImportDuplicateAction =>
    duplicateChoiceOf(choices, key, 'keep', options) as ImportDuplicateAction;
  const [scheduledChoices, setScheduledChoices] = useState<ScheduledChoices>(new Map());
  const scheduled = resolveScheduledMatches(review, scheduledChoices);
  const withPairs = review.filter((file) => file.rows.length > 0);
  const total = review.reduce((sum, file) => sum + file.rows.length, 0);

  const decisions = () =>
    new Map(
      review.map((file) => [
        file.fileIndex,
        {
          duplicateDecisions: duplicateDecisionsOf(file, choiceOf),
          scheduledPosts: scheduledPostsOf(file, scheduled),
        },
      ]),
    );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <ScheduledMatchList
        review={review}
        resolved={scheduled}
        onChange={(key, choice) =>
          setScheduledChoices((current) => withScheduledChoice(current, key, choice))
        }
        disabled={isLoading}
      />
      {total > 0 && (
        <Card padding="md">
          <h2 className="mb-2 text-xl font-semibold text-gray-900 dark:text-gray-100">
            {t('heading', { count: total })}
          </h2>
          <p className="mb-4 text-sm text-gray-600 dark:text-gray-300">{t('intro')}</p>
          <div className="space-y-6">
            {withPairs.map((file) => (
              <section key={file.fileIndex} aria-label={t('fileHeading', { file: file.fileName, account: file.accountName })}>
                {review.length > 1 && (
                  <h3 className="mb-2 font-medium text-gray-900 dark:text-gray-100">
                    {t('fileHeading', { file: file.fileName, account: file.accountName })}
                  </h3>
                )}
                <ul className="space-y-4">
                  {file.rows.map((row) => {
                    const key = keyOf(file.fileIndex, row.row);
                    const options = duplicateOptions(row.duplicateActions);
                    const label = row.payee ?? t('noPayee');
                    return (
                      <li key={key} className="space-y-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                          <span className="min-w-0">
                            <span className="text-gray-500 dark:text-gray-400">
                              {t('fromFile', { date: formatDate(row.transactionDate) })}
                            </span>{' '}
                            <span className="font-medium text-gray-900 dark:text-gray-100">{label}</span>
                            {row.memo && (
                              <span className="block truncate text-xs text-gray-500 dark:text-gray-400" title={row.memo}>
                                <LinkifiedText text={row.memo} />
                              </span>
                            )}
                            {row.referenceNumber && (
                              <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                                {tFact('reference')}{' '}
                                <span className="text-gray-700 dark:text-gray-300">{row.referenceNumber}</span>
                              </span>
                            )}
                          </span>
                          <span className={`whitespace-nowrap font-medium tabular-nums ${gainLossColor(row.amount)}`}>
                            {formatCurrency(row.amount, file.currencyCode)}
                          </span>
                        </div>
                        <ImportPreviewDuplicatePanel
                          rowId={key}
                          rowLabel={label}
                          existing={row.existingTransaction}
                          currencyCode={file.currencyCode}
                          options={options}
                          choice={choiceOf(key, row.duplicateActions)}
                          onChange={(choice) => setChoice(key, choice)}
                          disabled={isLoading}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </Card>
      )}
      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} disabled={isLoading}>
          {t('back')}
        </Button>
        <Button onClick={() => onImport(decisions())} isLoading={isLoading}>
          {t('import')}
        </Button>
      </div>
    </div>
  );
}
