import { differenceInCalendarDays } from 'date-fns';
import { projectPayrollOccurrence } from '@/lib/forecast';
import { isLoanBillCandidate, LOAN_OCCURRENCES_MAX_COUNT } from '@/lib/loan-occurrence';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { parseLocalDate } from '@/lib/utils';
import type { PayrollOccurrenceLines } from '@/lib/payroll-deduction-lines';
import type { Account } from '@/types/account';
import type {
  LoanOccurrence,
  ScheduledTransaction,
  ScheduledTransactionOverride,
  SelectedLoanOccurrence,
} from '@/types/scheduled-transaction';
import type { WhatIfOccurrenceChange } from './plan';
import { simulateWhatIf } from './simulate';

/** The plan's change that puts the payment of `slot` on `day`, and does nothing else. */
const onDay = (schedule: ScheduledTransaction, slot: string, day: string): WhatIfOccurrenceChange => ({
  id: slot,
  kind: 'occurrences',
  enabled: true,
  scheduleId: schedule.id,
  scheduleName: schedule.name,
  slots: [slot],
  skip: false,
  amount: null,
  shiftDays: differenceInCalendarDays(parseLocalDate(day), parseLocalDate(slot)),
});

/** A payment the server prices no further ahead than it was asked for. */
const unpriced = (slot: string): LoanOccurrence => ({
  originalDate: slot,
  dueDate: slot,
  overrideId: null,
  amount: null,
  principal: null,
  interest: null,
  extraPrincipal: null,
  fees: null,
  annualRate: null,
  debtBefore: null,
  complete: false,
  missing: null,
});

/**
 * Whether what the server priced on one day holds on another: nothing falls due
 * on the loan between them, and the payments around both are at one rate with
 * the same fees. Before the first or after the last one priced it is not known.
 */
function holdsOn(day: string, occurrence: LoanOccurrence, priced: readonly LoanOccurrence[]): boolean {
  if (day === occurrence.dueDate) return true;
  const [from, to] = [day, occurrence.dueDate].sort();
  const before = priced.filter((o) => o.dueDate <= from).at(-1);
  const after = priced.find((o) => o.dueDate >= to);
  if (!before || !after || priced.some((o) => o.dueDate > before.dueDate && o.dueDate < after.dueDate)) return false;
  return before.annualRate === after.annualRate && JSON.stringify(before.fees) === JSON.stringify(after.fees);
}

/** The loan payment of `slot`, on `day`, as the server prices it; `null` for a bill that pays no loan. */
async function loanPayment(
  schedule: ScheduledTransaction,
  slot: string,
  day: string | null,
): Promise<SelectedLoanOccurrence | null> {
  if (!isLoanBillCandidate(schedule)) return null;
  const { status, loanAccountId, occurrences } = await scheduledTransactionsApi.getLoanOccurrences(
    schedule.id,
    LOAN_OCCURRENCES_MAX_COUNT,
  );
  if (status !== 'priced') return null;
  const found = occurrences.find((o) => o.originalDate === slot);
  return { loanAccountId, occurrence: found && holdsOn(day ?? found.dueDate, found, occurrences) ? found : unpriced(slot) };
}

/**
 * The payment of `slot` with the lines it has by itself, on the `date` planned
 * for it or else its own, for the editor a What If amount is finished in: a
 * loan's principal and interest on that day (INV-LOAN-009) and a paycheque's
 * deductions in what is left of the year (INV-PAYROLL-003), never the
 * template's. Rejects when they cannot be read: an editor on the template's
 * lines would store another payment's.
 */
export async function paymentLines(
  schedules: ScheduledTransaction[],
  schedule: ScheduledTransaction,
  slot: string,
  date: string | null,
  accounts: readonly Account[],
  today: string,
): Promise<{
  existingOverride: ScheduledTransactionOverride | null;
  loanOccurrence: SelectedLoanOccurrence | null;
  payrollDeductions: PayrollOccurrenceLines | null;
}> {
  const [existingOverride, loanOccurrence] = await Promise.all([
    scheduledTransactionsApi.getOverrideByDate(schedule.id, slot),
    loanPayment(schedule, slot, date),
  ]);
  const day = date ?? existingOverride?.overrideDate.split('T')[0] ?? slot;
  // The room left in the year is that of the day the payment is moved to.
  const moved = simulateWhatIf(schedules, [onDay(schedule, slot, day)], new Map(accounts.map((a) => [a.id, a])));
  return {
    existingOverride,
    loanOccurrence,
    payrollDeductions: projectPayrollOccurrence(moved.schedules, schedule.id, day, today, slot),
  };
}
