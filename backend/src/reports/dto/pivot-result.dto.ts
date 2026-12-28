import type {
  PivotField,
  PivotPercentOf,
} from "../entities/custom-report.entity";

/**
 * One pivot figure: a cell, a row or column total, or the grand total
 * (docs/specs/custom-report-pivot.md section 4).
 */
export interface PivotFigure {
  /**
   * The metric over the figure's postings in the report's currency (a count
   * for the count metric). `null` while a posting in it had no rate, or the
   * read was truncated: `knownValue` then carries the part that did convert.
   */
  value: number | null;
  /** The known part of a withheld figure; absent when nothing converted. */
  knownValue?: number;
  /** Something is missing from the figure (a rate, or the truncated rows). */
  incomplete?: true;
  /** Transactions in the figure, each counted once. */
  count: number;
  /**
   * The figure's share, in percent, of the total `percentOf` names. Absent
   * when no percentage is asked for; `null` when either side is withheld or
   * the whole nets to zero. Under an Income and expenses axis the whole is the
   * header's own section's. A signed share keeps its sign against its whole.
   */
  percentage?: number | null;
}

/**
 * A header named by the client, not by a record: the lines with nothing on an
 * axis (no payee, untagged), and the lines of an Income and expenses axis.
 */
export type PivotSpecialKey =
  | "income"
  | "expense"
  | "transfers"
  | "netIncome"
  | "overallTotal"
  | "operatingResult"
  | "realizedGains"
  | "realizedLosses"
  | "overallResult"
  | "uncategorized"
  | "noCategory"
  | "noGroup"
  | "noPayee"
  | "untagged"
  | "noValue";

/**
 * What a header pins in the Transactions register, read by the client's
 * drill-down. A header the register cannot narrow to (untagged, no payee)
 * pins nothing, and the register then lists more than the cell, never less.
 */
export interface PivotDrill {
  categoryId?: string;
  /**
   * A section of an Income and expenses axis: the register's category filter
   * pseudo-ids that list its lines (`income`, `expense`, `transfer`,
   * `uncategorized`). Absent where a category's own type is not its section's.
   */
  categoryTypes?: string[];
  /**
   * The categories the section's lines hold, pinned where `categoryTypes` is
   * absent or the report already filters by category. Absent where some line
   * holds none the register can name.
   */
  heldCategoryIds?: string[];
  /**
   * On an Income and expenses axis, whether the header's lines are transfer
   * legs, all of them or none: a leg may hold the category a purchase does.
   */
  transfers?: boolean;
  categoryGroupId?: string;
  payeeId?: string;
  accountIds?: string[];
  tagIds?: string[];
  /** The tag names `tagIds` are, for a search term when both axes are tags. */
  tagNames?: string[];
  startDate?: string;
  endDate?: string;
}

export interface PivotHeader {
  key: string;
  label: string;
  /** Nesting depth: 0 at the top; a subcategory sits one below its parent. */
  depth: number;
  /** A parent's subtotal over itself and every descendant. */
  subtotal?: true;
  /** A parent's own postings, listed under its subtotal beside its children. */
  own?: true;
  special?: PivotSpecialKey;
  color?: string;
  drill?: PivotDrill;
}

export interface PivotAxisResult<F extends string = PivotField> {
  field: F;
  tagKey?: string;
  /** In display order: a subtotal comes before the headers it sums. */
  headers: PivotHeader[];
  /**
   * A posting can sit under several headers (a tag axis): the headers then
   * sum past the total, which counts each posting once.
   */
  overlapping: boolean;
  /**
   * The closing line's header on an Income and expenses axis: Net income (the
   * Overall result with realized gains), or the Overall total where transfers
   * are in the table. Absent, it is "Total".
   */
  total?: PivotHeader;
}

/**
 * Why a reconciliation was not computed: the report names no account; its
 * Account condition shares an OR group with another kind of condition; its
 * Account conditions sit in more than one AND group; or an account it names is
 * not in the reader's own ledger (deleted, or shared with them by another).
 */
export type PivotReconciliationReason =
  "noAccount" | "mixedGroup" | "severalGroups" | "accountUnavailable";

/** One line per account the report's Account filter names, in its order. */
export interface PivotReconciliationAccount {
  id: string;
  name: string;
  figure: PivotFigure;
}

/**
 * The tag key reconciled against the accounts' balances
 * (docs/specs/custom-report-pivot.md section 9), in the report's currency
 * whatever the metric: every movement to `asOf`, whatever the report's start
 * date, direction, category type or other filters.
 */
export interface PivotReconciliationFigures {
  tagKey: string;
  /** The report's end date, `YYYY-MM-DD`. */
  asOf: string;
  /** The day foreign accounts convert at: `asOf`, or today while it is to come. */
  rateDate: string;
  notComputedReason?: undefined;
  accounts: PivotReconciliationAccount[];
  accountsTotal: PivotFigure;
  /** Every line in those accounts carrying a value of the key, each once. */
  taggedTotal: PivotFigure;
  /**
   * `accountsTotal` less `taggedTotal`; its `count` is the transactions with a
   * line under no value of the key.
   */
  unassigned: PivotFigure;
  /** Currencies with no rate into the report's at `rateDate`. */
  missingCurrencies: string[];
  /** Provisional transfer amounts inside the balances that converted. */
  provisionalCount: number;
}

/** A reconciliation refused, which then holds no figure. */
export interface PivotReconciliationRefusal {
  tagKey: string;
  asOf: string;
  notComputedReason: PivotReconciliationReason;
}

export type PivotReconciliation =
  PivotReconciliationFigures | PivotReconciliationRefusal;

/** Why a pivot asked for realized gains is drawn without them. */
export type PivotRealizedLeftOut =
  /** A filter names what a sale does not have (a category, a payee, a tag). */
  | "filter"
  /** The other axis is a field a sale has nothing on. */
  | "axis";

/**
 * The realized capital gains of a pivot asked for them
 * (docs/specs/custom-report-pivot.md section 10).
 */
export interface PivotRealizedGains {
  /** Empty when they are in the table; else every reason they are not. */
  leftOut: PivotRealizedLeftOut[];
  /** Sales whose gain cannot be worked out, in none of the figures. */
  unknownCount: number;
  unknownSecurities: string[];
  missingRatePairs: string[];
}

export interface PivotResult<F extends string = PivotField> {
  rows: PivotAxisResult<F>;
  columns: PivotAxisResult<F>;
  /** rowKey -> columnKey -> figure; an empty intersection is absent. */
  cells: Record<string, Record<string, PivotFigure>>;
  rowTotals: Record<string, PivotFigure>;
  columnTotals: Record<string, PivotFigure>;
  /** Every posting once; `null` when the report has no posting. */
  grandTotal: PivotFigure | null;
  /** The percentage the figures carry: NONE under an average. */
  percentOf: PivotPercentOf;
  /** Present when the layout asks for it (`PivotConfig.reconcileAccounts`). */
  reconciliation?: PivotReconciliation;
  /** Present when the report asks for realized gains and has a Net income. */
  realized?: PivotRealizedGains;
}
