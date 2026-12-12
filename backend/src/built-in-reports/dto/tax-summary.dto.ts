import type { TaxTreatment } from "../../categories/category-tax.types";

export class CategoryTotal {
  name: string;
  total: number;
}

/**
 * Totals in {@link TaxSummaryResponse.currency}. Each is `null` when any row
 * could not be converted -- a missing rate makes a tax total unknowable, never
 * smaller. The `known*` fields carry the part that did convert and are never to
 * be shown under a "Total" caption while the field above is `null`.
 *
 * Legacy: computed from the category-name keyword list until task C1 of
 * docs/future-plans/category-tax-groups.md removes it with the fields beside
 * it. The tax-included figures are {@link TaxSummaryResponse.taxTotals}.
 */
export class TaxTotals {
  income: number | null;
  expenses: number | null;
  deductible: number | null;
  knownIncome: number;
  knownExpenses: number;
  knownDeductible: number;
}

/**
 * The tax year a summary covers (docs/future-plans/category-tax-groups.md
 * section 4): from the user's start month and day in `year` up to the day
 * before the same date in `year + 1`, the start day clamped to the month's
 * length. Labelled "N" when it starts on 1 January, else "N-(N+1)".
 */
export class TaxYearRange {
  year: number;
  label: string;
  /** First day, `YYYY-MM-DD`. */
  startDate: string;
  /** Last day, inclusive, `YYYY-MM-DD`. */
  endDate: string;
}

/**
 * One node's figures, in {@link TaxSummaryResponse.currency}, signed by the
 * direction of its section: income positive, spending positive as spent, a
 * refund lowering its category (INV-REPORT-004).
 *
 * `total` and `claimable` are `null` when any component could not be converted
 * (INV-FX-001): a subtotal is not a total. `knownTotal` and `knownClaimable`
 * carry the part that converted and are never shown under a "Total" caption
 * while the field beside them is `null`. `claimable` is the total times the
 * category's percentage for a DEDUCTIBLE or CREDIT category that has one, else
 * the total.
 */
export class TaxSummaryFigures {
  total: number | null;
  knownTotal: number;
  claimable: number | null;
  knownClaimable: number;
}

/**
 * Receipt coverage: the distinct register transactions behind a node (a split
 * line counts as its parent), and how many of them have at least one
 * attachment (`has:attachment`). An investment posting counts in neither.
 */
export class TaxSummaryCoverage {
  transactionCount: number;
  withAttachmentCount: number;
}

export class TaxSummaryCategory {
  categoryId: string;
  /** The category's path, "Parent: Child". */
  name: string;
  /** The claimable percentage that applied, or `null` when none did. */
  percentage: number | null;
  total: number | null;
  knownTotal: number;
  claimable: number | null;
  knownClaimable: number;
  transactionCount: number;
  withAttachmentCount: number;
  /** Source currencies of this category with no rate into the report's. */
  missingCurrencies: string[];
}

export class TaxSummaryLine {
  /** `null` for the form's categories that name no line. */
  lineId: string | null;
  lineNumber: string | null;
  lineName: string | null;
  total: number | null;
  knownTotal: number;
  claimable: number | null;
  knownClaimable: number;
  transactionCount: number;
  withAttachmentCount: number;
  categories: TaxSummaryCategory[];
}

export class TaxSummaryForm {
  /** `null` (with `formName` `null`) for the Unassigned bucket. */
  formId: string | null;
  formName: string | null;
  copy: string | null;
  total: number | null;
  knownTotal: number;
  claimable: number | null;
  knownClaimable: number;
  lines: TaxSummaryLine[];
}

export class TaxSummarySection {
  treatment: TaxTreatment;
  total: number | null;
  knownTotal: number;
  claimable: number | null;
  knownClaimable: number;
  forms: TaxSummaryForm[];
}

/** A headline figure and the part of it that converted, like {@link TaxTotals}. */
export class TaxTotalFigure {
  headline: number | null;
  known: number;
}

/** The tax-included totals per treatment (section 8.3 `totals`). */
export class TaxSummaryTaxTotals {
  taxableIncome: TaxTotalFigure;
  nonTaxableIncome: TaxTotalFigure;
  deductible: TaxTotalFigure;
  deductibleClaimable: TaxTotalFigure;
  credit: TaxTotalFigure;
  creditClaimable: TaxTotalFigure;
  taxPaid: TaxTotalFigure;
}

export class TaxSummaryResponse {
  /** Legacy, keyword-based (task C1 removes it). */
  incomeBySource: CategoryTotal[];
  /** Legacy, keyword-based (task C1 removes it). */
  deductibleExpenses: CategoryTotal[];
  /** Legacy, keyword-based (task C1 removes it). */
  allExpenses: CategoryTotal[];
  /** Legacy, keyword-based (task C1 removes it). */
  totals: TaxTotals;

  taxYear: TaxYearRange;

  /**
   * The tax-included categories (CT-4) by treatment, then form and copy, then
   * line. A transfer counts on its outgoing leg only (CT-7).
   */
  sections: TaxSummarySection[];

  /**
   * The section 8.3 `totals`, named apart because `totals` still carries the
   * legacy keyword figures until task C1.
   */
  taxTotals: TaxSummaryTaxTotals;

  /** Income and expense categories with activity in the year that are not tax-included. */
  untrackedCategoryCount: number;

  /**
   * Reporting currency every figure above is expressed in. The category lists
   * hold only the rows that converted when `missingCurrencies` is non-empty.
   */
  currency: string;

  /** Source currencies with no usable rate into {@link currency}. */
  missingCurrencies: string[];

  /** How many rows were left out because their currency had no rate. */
  excludedCount: number;
}
