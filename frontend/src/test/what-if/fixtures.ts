import type { WhatIfNewItem, WhatIfOccurrenceChange, WhatIfScheduleChange } from '@/lib/what-if/plan';
import type { Account } from '@/types/account';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';

/** The day every What If example starts on (docs/specs/bills-what-if.md section 3). */
export const TODAY = '2031-01-01';

/** Ids a plan can be stored with: it is read back through a UUID check. */
export const ids = {
  chequing: '00000000-0000-4000-8000-0000000000a1',
  savings: '00000000-0000-4000-8000-0000000000a2',
  rent: '00000000-0000-4000-8000-0000000000b1',
  pay: '00000000-0000-4000-8000-0000000000b2',
  payments: '00000000-0000-4000-8000-0000000000c1',
  permanent: '00000000-0000-4000-8000-0000000000c2',
  madeUp: '00000000-0000-4000-8000-0000000000c3',
};

export const account = (id: string, fields: Partial<Account> = {}): Account =>
  ({
    id,
    userId: 'u-1',
    name: id === ids.chequing ? 'Chequing' : id === ids.savings ? 'Savings' : id,
    accountType: 'CHEQUING',
    currencyCode: 'USD',
    currentBalance: 1000,
    isClosed: false,
    ...fields,
  }) as Account;

/** A monthly bill of 800 from chequing, next due January 5. */
export const schedule = (id: string, fields: Partial<ScheduledTransaction> = {}): ScheduledTransaction =>
  ({
    id,
    accountId: ids.chequing,
    name: id === ids.rent ? 'Rent' : id === ids.pay ? 'Pay' : id,
    amount: -800,
    currencyCode: 'USD',
    originalAmount: null,
    originalCurrencyCode: null,
    frequency: 'MONTHLY',
    nextDueDate: '2031-01-05',
    startDate: '2031-01-05',
    endDate: null,
    occurrencesRemaining: null,
    isActive: true,
    isSplit: false,
    isTransfer: false,
    transferAccountId: null,
    isInvestment: false,
    nextOverride: null,
    futureOverrides: [],
    updatedAt: '2030-12-01T00:00:00.000Z',
    ...fields,
  }) as ScheduledTransaction;

export const override = (
  slot: string,
  fields: Partial<ScheduledTransactionOverride> = {},
): ScheduledTransactionOverride =>
  ({
    id: `o-${slot}`,
    originalDate: slot,
    overrideDate: slot,
    amount: null,
    isSplit: null,
    splits: null,
    updatedAt: '2030-12-02T00:00:00.000Z',
    ...fields,
  }) as ScheduledTransactionOverride;

export const chequing = account(ids.chequing);
export const savings = account(ids.savings, { accountType: 'SAVINGS', currentBalance: 0 });
export const rent = schedule(ids.rent);
export const pay = schedule(ids.pay, { amount: 900, nextDueDate: '2031-01-20', startDate: '2031-01-20' });

/** A change of the rent's payments of `slots`. */
export const payments = (slots: string[], fields: Partial<WhatIfOccurrenceChange> = {}): WhatIfOccurrenceChange => ({
  id: ids.payments,
  kind: 'occurrences',
  enabled: true,
  scheduleId: ids.rent,
  scheduleName: 'Rent',
  slots,
  skip: false,
  amount: null,
  shiftDays: null,
  ...fields,
});

/** A change of the rent from `from` on. */
export const permanent = (from: string, fields: Partial<WhatIfScheduleChange> = {}): WhatIfScheduleChange => ({
  id: ids.permanent,
  kind: 'schedule',
  enabled: true,
  scheduleId: ids.rent,
  scheduleName: 'Rent',
  from,
  stop: false,
  amount: null,
  firstDate: null,
  frequency: null,
  ...fields,
});

export const madeUp = (fields: Partial<WhatIfNewItem> = {}): WhatIfNewItem => ({
  id: ids.madeUp,
  kind: 'new',
  enabled: true,
  name: 'Roof',
  accountId: ids.chequing,
  transferAccountId: null,
  categoryId: null,
  amount: -500,
  date: '2031-02-01',
  frequency: 'ONCE',
  payments: null,
  ...fields,
});
