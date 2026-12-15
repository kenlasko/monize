import type { RawRateBasis } from "../built-in-reports/report-currency.service";

/**
 * The shapes the summary's two halves share (docs/specs/retirement-accounts.md
 * decisions 7, 8 and 11): `retirement-plan-rows.ts` reads a plan's candidate
 * rows and names the kind each counts in; `retirement-plan-summary.ts` folds
 * them into a `RetirementPlanSummary`. The Tax Summary reads the same rows
 * through the same loader (RA-4, `retirement-plan-tax.ts`).
 */

/** What a kind matches on (decision 7); the kinds are passed in `position` order. */
export interface PlanKindMatcher {
  id: string;
  /** The kind's category: it or any descendant matches. */
  categoryId: string | null;
  payeeId: string | null;
  matchTransfersIn: boolean;
}

/**
 * One candidate row of a plan (decision 8): money arriving in or leaving one of
 * the plan's accounts, inside that account's `valid_from`/`valid_to`, never VOID
 * and never the cash side of an investment transaction. Only two sorts are
 * returned: a row some kind matched, and an unmatched incoming transfer leg
 * (decision 11). An unmatched ordinary row (interest, a dividend) or transfer
 * out is dropped by the loader.
 *
 * `currency_code`, `tx_date` and `own_rate` are the rate basis the report
 * converter reads (`RawRateBasis`), built by `rateBasisColumnsSql` against the
 * currency the caller converts to: the plan's for the page, the report's for
 * the Tax Summary.
 */
export interface RetirementPlanRow extends RawRateBasis {
  /** The register transaction; for a split's transfer line, the row it creates in the plan account. */
  transactionId: string;
  /** The split line the row is, for a split's category line or transfer line; else null. */
  splitId: string | null;
  /** The plan account the row is in. */
  accountId: string;
  /** The row's date, `YYYY-MM-DD`: its plan year is `planYearOf` this date. */
  date: string;
  /** Signed, in `currency_code` (the plan account's currency); a negative row is a reversal or a transfer out. */
  amount: string;
  /** True for the incoming leg of a transfer from outside the plan, a split's transfer line included. */
  transferIn: boolean;
  /** The first kind, in position order, the row matches; null only for an unmatched transfer in. */
  kindId: string | null;
  /**
   * A transfer's leg outside the plan: the ledger row, and the split line when
   * that side is a split's transfer line. For a transfer in it is the leg the
   * Tax Summary would count (CT-7). Null for an ordinary row and for a
   * transfer whose other side the owner cannot see.
   */
  otherLeg: { transactionId: string; splitId: string | null } | null;
}
