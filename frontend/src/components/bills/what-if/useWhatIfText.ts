'use client';

import { useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useFrequencyLabel } from '@/components/scheduled-transactions/useFrequencyLabel';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { amountNow, paymentsOf, settlementCurrency } from '@/lib/what-if/entry';
import type { WhatIfChange } from '@/lib/what-if/plan';
import { ymdPlusDays } from '@/lib/what-if/simulate';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

/** One change in words: the bill, which of its payments, and what happens to them. */
export interface WhatIfChangeText {
  name: string;
  when: string;
  what: string[];
}

/** `plan` is what else is being tried: a payment is named beside what the plan makes of its bill. */
export function useWhatIfText(
  schedules: readonly ScheduledTransaction[],
  accounts: readonly Account[],
  plan: readonly WhatIfChange[],
): (change: WhatIfChange) => WhatIfChangeText {
  const t = useTranslations('bills.whatIf');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const frequencyLabel = useFrequencyLabel();
  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  return useCallback(
    (change) => {
      if (change.kind === 'new') {
        const account = accountsById.get(change.accountId);
        const into = change.transferAccountId ? accountsById.get(change.transferAccountId) : undefined;
        const amount = formatCurrency(Math.abs(change.amount), account?.currencyCode);
        const names = { amount, account: account?.name ?? t('unknownAccount') };
        const date = formatDate(change.date);
        const frequency = frequencyLabel({ frequency: change.frequency });
        return {
          name: change.name,
          when:
            change.frequency === 'ONCE'
              ? t('when.once', { date })
              : change.payments === null
                ? t('when.repeating', { frequency, date })
                : t('when.repeatingTimes', { frequency, date, count: change.payments }),
          what: [
            change.transferAccountId !== null
              ? t('what.newTransfer', { ...names, to: into?.name ?? t('unknownAccount') })
              : t(change.amount > 0 ? 'what.newDeposit' : 'what.newBill', names),
          ],
        };
      }

      const schedule = schedules.find((s) => s.id === change.scheduleId);
      const currency = schedule ? settlementCurrency(schedule, accountsById) : undefined;
      const slots = change.kind === 'schedule' ? [change.from] : change.slots;
      const others = plan.filter((c) => c.id !== change.id);
      const pending = schedule ? paymentsOf(schedule, accountsById, others) : [];
      // The day a payment falls on, as the form names it: an edit may have moved it.
      const dayOf = (slot: string) => formatDate(pending.find((p) => p.slotDate === slot)?.date ?? slot);
      const was = amountNow(
        change.kind === 'occurrences'
          ? pending.filter((p) => slots.includes(p.slotDate))
          : schedule
            ? paymentsOf(schedule, accountsById, others, { edited: false }).filter((p) => p.slotDate >= change.from)
            : [],
      );
      const what: string[] = [];
      if (change.amount !== null) {
        const amount = formatCurrency(Math.abs(change.amount), currency);
        what.push(
          was === null
            ? t('what.amount', { amount })
            : t('what.amountInstead', { amount, was: formatCurrency(Math.abs(was), currency) }),
        );
      }
      const name = schedule?.name ?? change.scheduleName;
      if (change.kind === 'schedule') {
        if (change.stop) what.push(t('what.stops'));
        if (change.firstDate !== null) what.push(t('what.firstDate', { date: formatDate(change.firstDate) }));
        if (change.frequency !== null) {
          what.push(t('what.frequency', { frequency: frequencyLabel({ frequency: change.frequency }) }));
        }
        return { name, when: t('when.onwards', { date: dayOf(change.from) }), what };
      }

      if (change.skip) what.push(t('what.skipped'));
      if (change.shiftDays !== null) {
        what.push(
          slots.length === 1
            ? t('what.movedTo', { date: formatDate(ymdPlusDays(slots[0], change.shiftDays)) })
            : t(change.shiftDays > 0 ? 'what.daysLater' : 'what.daysEarlier', { count: Math.abs(change.shiftDays) }),
        );
      }
      return {
        name,
        when:
          slots.length === 1
            ? t('when.one', { date: dayOf(slots[0]) })
            : t('when.several', {
                count: slots.length,
                from: dayOf(slots[0]),
                to: dayOf(slots[slots.length - 1]),
              }),
        what,
      };
    },
    [schedules, accountsById, plan, t, formatDate, formatCurrency, frequencyLabel],
  );
}
