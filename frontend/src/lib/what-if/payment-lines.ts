import { projectPayrollOccurrence } from '@/lib/forecast';
import { isLoanBillCandidate, LOAN_OCCURRENCES_MAX_COUNT } from '@/lib/loan-occurrence';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import type {
  LoanOccurrence,
  ScheduledTransaction,
  ScheduledTransactionOverride,
  SelectedLoanOccurrence,
} from '@/types/scheduled-transaction';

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

/** The loan payment of `slot` as the server prices it; `null` for a bill that pays no loan. */
async function loanPayment(schedule: ScheduledTransaction, slot: string): Promise<SelectedLoanOccurrence | null> {
  if (!isLoanBillCandidate(schedule)) return null;
  const { status, loanAccountId, occurrences } = await scheduledTransactionsApi.getLoanOccurrences(
    schedule.id,
    LOAN_OCCURRENCES_MAX_COUNT,
  );
  if (status !== 'priced') return null;
  return { loanAccountId, occurrence: occurrences.find((o) => o.originalDate === slot) ?? unpriced(slot) };
}

/**
 * The payment of `slot` with the lines it has by itself, for the editor a What
 * If amount is finished in: a loan's principal and interest on that day
 * (INV-LOAN-009) and a paycheque's deductions in what is left of the year
 * (INV-PAYROLL-003), never the template's. Rejects when they cannot be read:
 * an editor on the template's lines would store another payment's.
 */
export async function paymentLines(
  schedules: ScheduledTransaction[],
  schedule: ScheduledTransaction,
  slot: string,
  today: string,
): Promise<{
  existingOverride: ScheduledTransactionOverride | null;
  loanOccurrence: SelectedLoanOccurrence | null;
  payrollDeductions: Record<string, number> | null;
}> {
  const [existingOverride, loanOccurrence] = await Promise.all([
    scheduledTransactionsApi.getOverrideByDate(schedule.id, slot),
    loanPayment(schedule, slot),
  ]);
  const day = existingOverride?.overrideDate.split('T')[0] ?? slot;
  return {
    existingOverride,
    loanOccurrence,
    payrollDeductions: projectPayrollOccurrence(schedules, schedule.id, day, today),
  };
}
