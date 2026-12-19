import { isLoanBillCandidate, loanOccurrenceLines } from '@/lib/loan-occurrence';
import { bookSplitRowsAtMinorUnit } from '@/lib/minor-unit-booking';
import { nextOccurrenceDueDate } from '@/lib/scheduled-effective-amount';
import type { InvestmentAction } from '@/types/investment';
import type {
  LoanOccurrenceMissing,
  LoanOccurrencesProjection,
  OverrideSplit,
  ScheduledTransaction,
  ScheduledTransactionSplit,
} from '@/types/scheduled-transaction';

/**
 * One line of the split a schedule's next occurrence would post, as the Bills
 * list's split tooltip names it. The names are what the payload carries; the
 * caller resolves a category's full path and an override line's account.
 */
export interface OccurrenceSplitLine {
  categoryId: string | null;
  /** The template line's own category name; an override line carries only the id. */
  categoryName: string | null;
  transferAccountId: string | null;
  /** The template line's transfer account name; an override line carries only the id. */
  transferAccountName: string | null;
  investmentAction: InvestmentAction | null;
  /** The investment line's security symbol (or name) when the payload carries it. */
  securityLabel: string | null;
  memo: string | null;
  /**
   * The line's signed amount in the schedule's currency. `null` is unknown,
   * and `amountUnknown` says why.
   */
  amount: number | null;
  /**
   * Why `amount` is null: `fx`, an investment line in another currency, whose
   * cash the posting converts at the posting date's rate; `missing`, the
   * payload carried no amount.
   */
  amountUnknown: 'fx' | 'missing' | null;
}

/**
 * The lines the schedule's next occurrence posts, chosen as the posting
 * chooses them (`ScheduledTransactionsService.post`, and the server's
 * `occurrenceIsSplit` / `effectiveTransferLines`): an override's own lines
 * when it carries them, nothing when the override unsplits the occurrence,
 * else the template's.
 *
 * `loanPricing` is set when the lines are the template's and the bill may be
 * a loan bill the server prices per occurrence (INV-LOAN-009): the template's
 * stored principal and interest are not what that payment posts, so the
 * caller asks for the projection and reads it through `priceLoanSplitLines`.
 * An override's figures stand, so a bill with a next override is never asked,
 * the rule the Post dialog follows.
 */
export type NextOccurrenceSplit =
  | { kind: 'unsplit' }
  | {
      kind: 'lines';
      source: 'override' | 'template';
      lines: OccurrenceSplitLine[];
      loanPricing: boolean;
    };

function amountOf(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * An investment line's cash is its trade's, converted at the posting date's
 * rate across the settlement pair (`resolveEffectiveSplitCash`). Only a pair
 * known to be one currency makes the stored figure the posted one; a pair
 * that is foreign, or not stated, is converted at posting.
 */
function investmentAmount(
  raw: unknown,
  from: string | null | undefined,
  to: string | null | undefined,
): Pick<OccurrenceSplitLine, 'amount' | 'amountUnknown'> {
  if (!from || !to || from !== to) return { amount: null, amountUnknown: 'fx' };
  const amount = amountOf(raw);
  return { amount, amountUnknown: amount === null ? 'missing' : null };
}

function fromTemplate(split: ScheduledTransactionSplit): OccurrenceSplitLine {
  const isInvestment = split.investmentAction != null || split.kind === 'investment';
  const amount = amountOf(split.amount);
  return {
    categoryId: split.categoryId,
    categoryName: split.category?.name ?? null,
    transferAccountId: split.transferAccountId,
    transferAccountName: split.transferAccount?.name ?? null,
    investmentAction: split.investmentAction ?? null,
    securityLabel: split.investmentSecurity?.symbol ?? split.investmentSecurity?.name ?? null,
    memo: split.memo,
    ...(isInvestment
      ? investmentAmount(
          split.amount,
          split.investmentExchangeRateFromCurrency,
          split.investmentExchangeRateToCurrency,
        )
      : { amount, amountUnknown: amount === null ? 'missing' : null }),
  };
}

function fromOverride(split: OverrideSplit): OccurrenceSplitLine {
  const investment = split.investment ?? null;
  const isInvestment = investment !== null || split.splitKind === 'investment';
  const amount = amountOf(split.amount);
  return {
    categoryId: split.categoryId,
    categoryName: null,
    transferAccountId: split.transferAccountId ?? null,
    transferAccountName: null,
    investmentAction: investment?.action ?? null,
    securityLabel: null,
    memo: split.memo ?? null,
    ...(isInvestment
      ? investmentAmount(
          split.amount,
          investment?.exchangeRateFromCurrency,
          investment?.exchangeRateToCurrency,
        )
      : { amount, amountUnknown: amount === null ? 'missing' : null }),
  };
}

export function nextOccurrenceSplit(st: ScheduledTransaction): NextOccurrenceSplit {
  const override = st.nextOverride ?? null;
  if (override?.isSplit === true && override.splits && override.splits.length > 0) {
    return {
      kind: 'lines',
      source: 'override',
      lines: override.splits.map(fromOverride),
      loanPricing: false,
    };
  }
  if (override?.isSplit === false || !st.isSplit) return { kind: 'unsplit' };
  return {
    kind: 'lines',
    source: 'template',
    lines: (st.splits ?? []).map(fromTemplate),
    loanPricing: !override && !st.isInvestment && isLoanBillCandidate(st),
  };
}

/**
 * What a loan projection says about the next occurrence's template lines:
 *
 * - `stored`: the bill is not one the loan pricing re-prices, so its stored
 *   lines are what the posting moves.
 * - `priced`: the lines carrying the principal, interest, extra principal and
 *   fees the server priced for the occurrence's date, booked at the
 *   currency's smallest unit as the Post dialog books them, and the payment
 *   they add up to.
 * - `unknown`: the occurrence could not be priced, or its lines are not the
 *   loan's shape; `missing` names why when the server said.
 */
export type LoanSplitPricing =
  | { status: 'stored' }
  | { status: 'priced'; lines: OccurrenceSplitLine[]; amount: number }
  | { status: 'unknown'; missing: LoanOccurrenceMissing | null };

export function priceLoanSplitLines(
  st: ScheduledTransaction,
  lines: readonly OccurrenceSplitLine[],
  projection: LoanOccurrencesProjection,
): LoanSplitPricing {
  if (projection.status !== 'priced') return { status: 'stored' };
  const occurrence = projection.occurrences[0];
  // No override governs the occurrence (`loanPricing` requires it), so the
  // date it falls on is its slot, the projection's identity.
  if (
    !occurrence ||
    occurrence.originalDate !== nextOccurrenceDueDate(st) ||
    occurrence.overrideId !== null
  ) {
    return { status: 'unknown', missing: null };
  }
  if (occurrence.amount === null) return { status: 'unknown', missing: occurrence.missing };
  if (lines.some((line) => line.amount === null)) {
    return { status: 'unknown', missing: occurrence.missing };
  }
  // Direction only: the projection's money is unsigned and the bill moves it
  // the way the template does.
  const sign: 1 | -1 = Number(st.amount) < 0 ? -1 : 1;
  const rows = lines.map((line) => ({
    ...line,
    amount: line.amount as number,
    splitType: line.transferAccountId ? 'transfer' : 'category',
  }));
  const priced = loanOccurrenceLines(rows, occurrence, projection.loanAccountId, sign);
  if (!priced) return { status: 'unknown', missing: occurrence.missing };
  const parent = sign * occurrence.amount;
  const booked = bookSplitRowsAtMinorUnit(priced, parent, st.currencyCode, st.splits);
  const bookedRows = booked ? booked.rows : priced;
  return {
    status: 'priced',
    lines: bookedRows.map(({ splitType: _splitType, ...line }) => line),
    amount: booked ? booked.parentAmount : parent,
  };
}
