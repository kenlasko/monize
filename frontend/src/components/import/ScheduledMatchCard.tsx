'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { IMPORT_PREVIEW_HEADING_CLASS } from '@/components/import-preview/ImportPreviewPayeeMapping';
import { Badge } from '@/components/ui/Badge';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { Select } from '@/components/ui/Select';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { ImportScheduledLine } from '@/lib/import';
import type { ResolvedScheduledMatch, ScheduledChoice } from '@/lib/import-scheduled';

interface Fact {
  label: string;
  value: string;
  shown?: ReactNode;
}

function Side({ heading, facts }: { heading: string; facts: readonly Fact[] }) {
  return (
    <div className="min-w-0 space-y-1">
      <h4 className={IMPORT_PREVIEW_HEADING_CLASS}>{heading}</h4>
      <dl className="space-y-1">
        {facts.map(({ label, value, shown }) => (
          <div key={label} className="flex min-w-0 gap-2">
            <dt className="shrink-0 text-gray-500 dark:text-gray-400">{label}</dt>
            <dd className="min-w-0 break-words">{shown ?? value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

interface ScheduledMatchCardProps {
  /** Makes the control names unique to the row. */
  matchKey: string;
  resolved: ResolvedScheduledMatch;
  currencyCode: string;
  onChange: (choice: ScheduledChoice) => void;
  disabled?: boolean;
}

/**
 * A row of the file beside the scheduled transaction it looks like, and which
 * of the two is written (docs/specs/import-scheduled-match.md section 5). A
 * split shows its lines at the amounts that will be posted, and when they do
 * not add up to the bank's amount, which line takes the difference.
 */
export function ScheduledMatchCard({
  matchKey,
  resolved,
  currencyCode,
  onChange,
  disabled = false,
}: ScheduledMatchCardProps) {
  const t = useTranslations('import.scheduled');
  const tRow = useTranslations('import.duplicates');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const { match, post, hold, difference, differenceLineId, lines } = resolved;
  const { scheduled } = match;
  const money = (amount: number) => formatCurrency(amount, currencyCode);
  const lineName = (line: ImportScheduledLine) =>
    line.transferAccountName
      ? t('lineTransfer', { account: line.transferAccountName })
      : (line.categoryName ?? t('lineNoCategory'));
  const payee = match.payee ?? tRow('noPayee');

  const fileFacts: Fact[] = [
    { label: t('date'), value: formatDate(match.transactionDate) },
    { label: t('amount'), value: money(match.amount) },
    { label: t('payee'), value: payee },
  ];
  if (match.memo) {
    fileFacts.push({ label: t('memo'), value: match.memo, shown: <LinkifiedText text={match.memo} /> });
  }
  if (match.referenceNumber) fileFacts.push({ label: t('reference'), value: match.referenceNumber });

  const scheduledFacts: Fact[] = [
    { label: t('name'), value: scheduled.name },
    { label: t('date'), value: formatDate(scheduled.dueDate) },
    {
      label: t('amount'),
      value: scheduled.estimated
        ? t('amountEstimated', { amount: money(scheduled.amount) })
        : money(scheduled.amount),
    },
  ];
  if (scheduled.payeeName) scheduledFacts.push({ label: t('payee'), value: scheduled.payeeName });
  const category = scheduled.transferAccountName
    ? t('transferTo', { account: scheduled.transferAccountName })
    : lines.length > 0
      ? t('split')
      : scheduled.categoryName;
  if (category) scheduledFacts.push({ label: t('category'), value: category });

  const options = [
    {
      value: true,
      label: t('post'),
      help: t('postHelp', { date: formatDate(match.transactionDate), amount: money(match.amount) }),
    },
    { value: false, label: t('import'), help: t('importHelp') },
  ];

  return (
    <div className="space-y-3 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-gray-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-gray-100">
      <Badge variant={match.exact ? 'green' : 'amber'}>{match.exact ? t('exact') : t('possible')}</Badge>
      <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <Side heading={t('inFile')} facts={fileFacts} />
        <Side heading={t('scheduledSide')} facts={scheduledFacts} />
      </div>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-medium text-gray-700 dark:text-gray-300">
          {t('legend', { payee })}
        </legend>
        {options.map(({ value, label, help }) => (
          <label key={String(value)} className="flex cursor-pointer items-start gap-2">
            <input
              type="radio"
              name={`scheduled-${matchKey}`}
              className="mt-0.5 h-3.5 w-3.5 cursor-pointer text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500"
              checked={post === value}
              onChange={() => onChange({ post: value })}
              disabled={disabled || (value && hold !== null)}
            />
            <span>
              <span className="font-medium">{label}</span>{' '}
              <span className="text-xs text-gray-600 dark:text-gray-300">{help}</span>
            </span>
          </label>
        ))}
        {hold && (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            {hold.reason === 'earlier'
              ? t('holdEarlier', { date: formatDate(hold.dueDate) })
              : t('holdOtherFile')}
          </p>
        )}
      </fieldset>
      {post && lines.length > 0 && (
        <div className="space-y-2">
          <h4 className={IMPORT_PREVIEW_HEADING_CLASS}>{t('lines')}</h4>
          <ul className="space-y-1">
            {lines.map((line) => (
              <li key={line.id} className="flex justify-between gap-4">
                <span className="min-w-0">
                  {lineName(line)}
                  {line.memo && (
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      <LinkifiedText text={line.memo} />
                    </span>
                  )}
                </span>
                <span className="whitespace-nowrap tabular-nums">{money(line.amount)}</span>
              </li>
            ))}
          </ul>
          {difference !== 0 && (
            <Select
              id={`scheduled-difference-${matchKey}`}
              label={t('differenceLabel', { amount: money(difference) })}
              value={differenceLineId ?? ''}
              onChange={(event) => onChange({ differenceLineId: event.target.value })}
              options={lines.map((line) => ({ value: line.id, label: lineName(line) }))}
              disabled={disabled}
            />
          )}
        </div>
      )}
    </div>
  );
}
