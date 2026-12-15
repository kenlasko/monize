import type { TaxTreatment } from "../../categories/category-tax.types";

/**
 * The tax year a summary covers (docs/specs/category-tax-groups.md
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
  /**
   * The tags the category's link to this line requires (issue #3021): its
   * figures count only rows carrying one of them, and a drill to the register
   * filters on them. Empty when the line counts every row.
   */
  requiredTagIds: string[];
  /** The names of those tags, A-Z; a tag deleted since is left out. */
  requiredTagNames: string[];
  /**
   * Which payees the category's link to this line counts (issue #3044):
   * `any`, `only` the ones in `payeeIds`, or every payee `except` them.
   */
  payeeMode: "any" | "only" | "except";
  /** The payees `payeeMode` names; empty for `any`. */
  payeeIds: string[];
  /** The names of those payees, A-Z. */
  payeeNames: string[];
  /**
   * Two links of the category land on this line (one link's line was
   * deleted) with payee rules that differ, so its figure here counts the rows
   * either admits: no single tag and payee rule states it, and the fields
   * above name none. A register drill cannot show those rows.
   */
  mixedRules: boolean;
  /**
   * The category's transactions dated in the tax year that a retirement plan
   * reports instead (INV-RETIRE-005): in none of the figures above, but in
   * what a register drill by category lists.
   */
  planTransactionCount: number;
}

/**
 * One contribution kind of a retirement plan
 * (docs/specs/retirement-accounts.md section 8): what the plan counted from
 * {@link startDate} to {@link endDate}, its own contribution window of this
 * tax year. Listed only when the kind counted a row in it. The rows are in no
 * category's figures, in any tax year (INV-RETIRE-005).
 */
export class TaxSummaryPlan {
  planId: string;
  kindId: string;
  /** "Plan: Kind". */
  name: string;
  /** The window's first day, `YYYY-MM-DD`. */
  startDate: string;
  /** The window's last day, inclusive, `YYYY-MM-DD`. */
  endDate: string;
  /** The window is the tax year itself. */
  aligned: boolean;
  total: number | null;
  knownTotal: number;
  /** The total: a kind has no percentage. */
  claimable: number | null;
  knownClaimable: number;
  transactionCount: number;
  /** Transactions with a receipt on either leg of the transfer. */
  withAttachmentCount: number;
  /** Source currencies of these contributions with no rate into the report's. */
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
  /** The retirement plan contributions reported on this line; empty when none. */
  plans: TaxSummaryPlan[];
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

/**
 * A headline figure in {@link TaxSummaryResponse.currency}, `null` when any
 * component could not be converted (a missing rate makes a tax total
 * unknowable, never smaller), and `known`, the part that did convert, never
 * shown under a "Total" caption while `headline` is `null`.
 */
export class TaxTotalFigure {
  headline: number | null;
  known: number;
}

/** The tax-included totals per treatment (section 8.3 `totals`). */
export class TaxSummaryTotals {
  taxableIncome: TaxTotalFigure;
  nonTaxableIncome: TaxTotalFigure;
  deductible: TaxTotalFigure;
  deductibleClaimable: TaxTotalFigure;
  credit: TaxTotalFigure;
  creditClaimable: TaxTotalFigure;
  taxPaid: TaxTotalFigure;
}

export class TaxSummaryResponse {
  taxYear: TaxYearRange;

  /**
   * The tax-included categories (CT-4) by treatment, then form and copy, then
   * line, with the retirement plan contributions reported there. A transfer
   * counts on its outgoing leg only (CT-7), or in the plan that counts it.
   */
  sections: TaxSummarySection[];

  /** The section 8.3 `totals`. */
  totals: TaxSummaryTotals;

  /** Income and expense categories with activity in the year that are not tax-included. */
  untrackedCategoryCount: number;

  /**
   * Transfers under a tax-included DEDUCTIBLE or CREDIT category that the
   * summary left out because the account they went into is not one of the
   * owner's tax-advantaged accounts (CT-7): a transfer between two unflagged
   * accounts, or into somebody else's account. A withdrawal from a
   * tax-advantaged account is never counted and is not in this number.
   */
  uncountedTransferCount: number;

  /**
   * Rows of tax-included categories (a whole transaction or one split line
   * each) that no tax form line of their category counted, because every
   * line the category is on requires a tag the row (its transaction, or its
   * split line) does not carry (issue #3021), or leaves out the row's payee
   * (issue #3044). They are in no figure. The name is kept from issue #3021.
   */
  untaggedRowCount: number;

  /** Reporting currency every figure above is expressed in. */
  currency: string;

  /**
   * Source currencies of the tax-included categories with no usable rate into
   * {@link currency}, and of the retirement plan contributions shown; a
   * category not on the report withholds nothing.
   */
  missingCurrencies: string[];

  /**
   * How many (category, currency) groups, and (plan kind, currency) ones, have
   * a row with no rate.
   */
  excludedCount: number;
}
