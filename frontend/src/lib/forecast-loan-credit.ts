import { LOAN_LIKE_ACCOUNT_TYPES } from '@/lib/minor-unit-booking';
import { sumMoney } from '@/lib/format';
import { LOAN_OCCURRENCES_MAX_COUNT } from '@/lib/loan-occurrence';
import type { Account } from '@/types/account';
import type {
  LoanOccurrence,
  LoanOccurrencesProjection,
  ScheduledTransaction,
} from '@/types/scheduled-transaction';

/**
 * How many occurrences the cash flow forecast asks a loan bill's projection
 * for: the server's bound (spec 8.5), which covers the forecast's longest
 * window (a year) at a weekly cadence.
 */
export const FORECAST_LOAN_OCCURRENCE_COUNT = LOAN_OCCURRENCES_MAX_COUNT;

/** The server's per-occurrence loan projections, by scheduled transaction id. */
export type LoanProjections = ReadonlyMap<string, LoanOccurrencesProjection>;

/**
 * What one later occurrence of a loan bill credits the loan account, as the
 * server prices it (`priceLoanOccurrences` / `withLoanAmount` in
 * `backend/src/scheduled-transactions/scheduled-occurrence.service.ts`,
 * INV-LOAN-009, INV-OCCURRENCE-003):
 *
 *  - `lines`: the occurrence's own transfer lines are what posts (the bill is
 *    not one the server re-prices, an override states its own lines, or the
 *    lines go to another account than the projected loan).
 *  - `priced`: `credit` is the signed amount the loan's balance moves by: the
 *    projected principal plus extra principal, never the template's line.
 *  - `settled`: the debt is paid off before this slot, so it never posts.
 *  - `unknown`: no projection, or the projection cannot state the principal.
 */
export type LoanLineCredit =
  | { kind: 'lines' }
  | { kind: 'priced'; credit: number }
  | { kind: 'settled' }
  | { kind: 'unknown' };

/**
 * Whether the server may re-price this schedule's later occurrences as a loan
 * bill: the server's `projected()` gate, a non-investment split template with
 * a transfer line. The caller has already found the line's target loan-like;
 * the projection's `status` decides whether it IS a loan bill.
 */
function serverPricesAsLoanBill(tx: ScheduledTransaction): boolean {
  return !tx.isInvestment && (tx.splits ?? []).some((split) => !!split.transferAccountId);
}

/**
 * The loan bills whose projection a forecast over `accountIds` needs: active
 * schedules the server re-prices with a template line into one of the
 * selected loan-like accounts. Sorted, so the list is a stable request key.
 */
export function loanBillIdsForForecast(
  scheduledTransactions: readonly ScheduledTransaction[],
  accounts: readonly Account[],
  accountIds: readonly string[],
): string[] {
  const selectedLoans = new Set(
    accounts
      .filter((a) => accountIds.includes(a.id) && LOAN_LIKE_ACCOUNT_TYPES.has(a.accountType))
      .map((a) => a.id),
  );
  if (selectedLoans.size === 0) return [];
  return scheduledTransactions
    .filter(
      (tx) =>
        tx.isActive &&
        serverPricesAsLoanBill(tx) &&
        (tx.splits ?? []).some((s) => !!s.transferAccountId && selectedLoans.has(s.transferAccountId)),
    )
    .map((tx) => tx.id)
    .sort();
}

const ymd = (date: string): string => date.split('T')[0];

/**
 * The credit a later (non-cursor) occurrence of `tx` makes to `loanAccountId`.
 * `slotDate` is the occurrence's recurrence slot, the projection's
 * `originalDate`; `ownLines` is true when an override states the occurrence's
 * own split lines, which the server keeps as stated.
 */
export function loanLineCredit(
  tx: ScheduledTransaction,
  loanAccountId: string,
  slotDate: string,
  ownLines: boolean,
  projections: LoanProjections,
): LoanLineCredit {
  if (!serverPricesAsLoanBill(tx) || ownLines) return { kind: 'lines' };
  const projection = projections.get(tx.id);
  if (!projection) return { kind: 'unknown' };
  if (projection.status !== 'priced') return { kind: 'lines' };
  if (projection.loanAccountId !== loanAccountId) return { kind: 'lines' };

  const rows = projection.occurrences;
  const row = rows.find((o) => ymd(o.originalDate) === slotDate);
  if (!row) {
    const lastSlot = rows.reduce((last, o) => (ymd(o.originalDate) > last ? ymd(o.originalDate) : last), '');
    // A full answer may simply have stopped at the count asked for; only a
    // shorter one ends because the debt is settled (spec 8.2).
    if (rows.length >= FORECAST_LOAN_OCCURRENCE_COUNT) return { kind: 'unknown' };
    // Any other slot the projection does not list (the schedule moved between
    // the two reads) the server leaves as its template.
    return lastSlot !== '' && slotDate > lastSlot ? { kind: 'settled' } : { kind: 'lines' };
  }
  if (row.principal === null || row.extraPrincipal === null) return { kind: 'unknown' };
  // The template's sign is the bill's direction (the projection is unsigned);
  // a line of that sign credits its target by the negated amount.
  const sign = Number(tx.amount) > 0 ? 1 : -1;
  const principal = sumMoney([row.principal, row.extraPrincipal]);
  return { kind: 'priced', credit: principal === 0 ? 0 : -sign * principal };
}

/**
 * The first occurrence of a priced projection whose principal is unknown, so
 * a withheld forecast can say what is missing and where to add it.
 */
export function firstUnpricedLoanOccurrence(
  projection: LoanOccurrencesProjection | undefined,
): LoanOccurrence | null {
  if (!projection || projection.status !== 'priced') return null;
  return (
    projection.occurrences.find((o) => o.principal === null || o.extraPrincipal === null) ?? null
  );
}
