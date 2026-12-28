'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { upcomingOccurrences } from '@/components/dashboard/upcoming-occurrences';
import { useDateFormat } from '@/hooks/useDateFormat';
import {
  nextOccurrenceAutoPosts,
  nextOccurrenceDueDate,
  nextOccurrenceEffectiveAmount,
} from '@/lib/scheduled-effective-amount';
import { parseLocalDate } from '@/lib/utils';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { settlementAccountName } from './useBillsOutlook';
import { useDueDateStatus, useScheduledAmountFormatter } from './ScheduledTransactionListParts';

/** How many are drawn before "Show N more": enough for a week, short enough to leave the chart in reach. */
export const DUE_BILLS_SHOWN = 5;

interface DueBillsProps {
  scheduledTransactions: readonly ScheduledTransaction[];
  accounts: readonly Account[];
  /** `YYYY-MM-DD`, the user's financial today. */
  today: string;
  onPost: (transaction: ScheduledTransaction) => void;
}

/**
 * What is overdue or due soon, each with a Post button, at the top of the page:
 * its first screen once held no bill, and on a phone
 * posting one was behind a long press. "Due" is the status the list below gives
 * the same row (`useDueDateStatus`), in the dashboard's order
 * (`upcomingOccurrences`), and the list's filters do not narrow it. Nothing due
 * draws nothing.
 */
export function DueBills({ scheduledTransactions, accounts, today, onPost }: DueBillsProps) {
  const t = useTranslations('bills');
  const { formatDate } = useDateFormat();
  const formatAmount = useScheduledAmountFormatter();
  const statusOf = useDueDateStatus();
  const [showAll, setShowAll] = useState(false);

  const due = upcomingOccurrences(
    scheduledTransactions.filter((st) => statusOf(nextOccurrenceDueDate(st)) !== null),
    parseLocalDate(today),
    true,
  );
  if (due.length === 0) return null;

  const accountsById = new Map(accounts.map((account) => [account.id, account]));
  const shown = showAll ? due : due.slice(0, DUE_BILLS_SHOWN);
  const hidden = due.length - DUE_BILLS_SHOWN;

  return (
    <section aria-labelledby="due-bills-title" className={`${CARD_CLASS} ui-due-bills mb-6 px-4 pb-2 pt-4 sm:px-6`}>
      <h2 id="due-bills-title" className="pb-2 text-lg font-semibold text-gray-900 dark:text-gray-100">
        {t('due.title')}
      </h2>
      {/* One grid for every row, so the dates, amounts and buttons line up: date,
          bill, amount, Post. On a phone each row is two lines: bill and amount,
          then date and Post. */}
      <ul
        id="due-bills-list"
        className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:gap-x-6 ${TABLE_BODY_CLASS}`}
      >
        {shown.map((st) => {
          const status = statusOf(nextOccurrenceDueDate(st));
          const { amount, currencyCode } = nextOccurrenceEffectiveAmount(st);
          const payee = st.payeeName || st.payee?.name;
          const detail = [payee === st.name ? null : payee, settlementAccountName(st, accountsById)];
          return (
            <li
              key={st.id}
              className="col-span-full grid grid-cols-subgrid items-center gap-y-1 py-2"
            >
              <div className="min-w-0">
                <p className="line-clamp-2 text-sm font-medium text-gray-900 dark:text-gray-100">{st.name}</p>
                <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                  {detail.filter(Boolean).join(' · ')}
                </p>
              </div>
              <p className="whitespace-nowrap text-right text-sm font-medium tabular-nums">
                {amount === null ? <UnknownAmount /> : formatAmount(amount, currencyCode)}
              </p>
              <div className="text-sm text-gray-900 dark:text-gray-100 sm:order-first">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="whitespace-nowrap">{formatDate(nextOccurrenceDueDate(st))}</span>
                  {status && <Badge className={`px-1.5 ${status.className}`}>{status.label}</Badge>}
                </p>
                {nextOccurrenceAutoPosts(st) && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">{t('due.auto')}</p>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onPost(st)}
                aria-label={t('due.postNamed', { name: st.name })}
                className="min-h-11 justify-self-end sm:min-h-0"
              >
                {t('due.post')}
              </Button>
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <div className="border-t border-gray-200 pt-1 dark:border-gray-700">
          <button
            type="button"
            aria-expanded={showAll}
            aria-controls="due-bills-list"
            onClick={() => setShowAll(!showAll)}
            className="rounded-sm py-2 text-sm font-medium text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400"
          >
            {showAll ? t('due.showFewer') : t('due.showMore', { count: hidden })}
          </button>
        </div>
      )}
    </section>
  );
}
