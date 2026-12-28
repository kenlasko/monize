import { useMemo } from 'react';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import type { Account } from '@/types/account';
import { parseLocalDate } from '@/lib/utils';
import {
  nextOccurrenceDueDate,
  nextOccurrenceEffectiveAmount,
  occurrenceSettlementAccountId,
} from '@/lib/scheduled-effective-amount';
import { occurrenceKind } from '@/lib/scheduled-kind';
import { buildUpcomingStrip, upcomingOccurrences } from '@/components/dashboard/upcoming-occurrences';
import { dueStateOf } from './ScheduledTransactionListParts';
import type { BillsOutlookProps } from './variants/bills-outlook-view';

/**
 * The name of the account the next occurrence's cash settles in
 * (`occurrenceSettlementAccountId`): for a scheduled investment the funding or
 * linked cash account, not the brokerage (INV-OCCURRENCE-003). `null` when it
 * is not known here.
 */
export function settlementAccountName(
  st: ScheduledTransaction,
  accountsById: ReadonlyMap<string, Account>,
): string | null {
  const id = occurrenceSettlementAccountId(st, accountsById);
  if (!id) return null;
  return accountsById.get(id)?.name ?? (id === st.accountId ? st.account?.name : undefined) ?? null;
}

/**
 * The outlook band's data, from the schedules the Bills page already holds.
 * It reuses the dashboard's ordering and its two-week strip, so the band and
 * the Upcoming Bills widget cannot disagree about which occurrence is next.
 */
export function useBillsOutlook(
  scheduledTransactions: readonly ScheduledTransaction[],
  accounts: readonly Account[],
  /** `YYYY-MM-DD`, the user's financial today. */
  todayDate: string,
): Pick<BillsOutlookProps, 'strip' | 'next'> {
  const accountsById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts],
  );
  return useMemo(() => {
    const today = parseLocalDate(todayDate);
    const occurrences = upcomingOccurrences(scheduledTransactions, today, true);
    const strip = buildUpcomingStrip(occurrences, today);
    // What is due already heads the page with its own Post button (`DueBills`);
    // the block below it is for the first occurrence that list does not reach.
    const first = occurrences.find((st) => !dueStateOf(nextOccurrenceDueDate(st), todayDate));
    if (!first) return { strip, next: null };
    const effective = nextOccurrenceEffectiveAmount(first);
    return {
      strip,
      next: {
        transaction: first,
        name: first.name,
        payee: first.payeeName || first.payee?.name || null,
        account: settlementAccountName(first, accountsById),
        dueDate: nextOccurrenceDueDate(first),
        amount: effective.amount,
        currencyCode: effective.currencyCode,
        kind: occurrenceKind(effective, first),
      },
    };
  }, [scheduledTransactions, accountsById, todayDate]);
}
