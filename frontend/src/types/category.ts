import type { CategoryType } from "@/lib/category-type";

/**
 * What a category's spending or income is for, in budgeting. Mirrors the
 * backend's `BUDGET_MARKS` (`category-tax.types.ts`): the first three fit an
 * expense or transfer category, the last two an income one.
 */
export type BudgetMark =
  | 'NEED'
  | 'WANT'
  | 'SAVING'
  | 'REGULAR_INCOME'
  | 'IRREGULAR_INCOME';

/** How a category counts on a tax report. Mirrors the backend's `TAX_TREATMENTS`. */
export type TaxTreatment =
  | 'TAXABLE_INCOME'
  | 'NON_TAXABLE_INCOME'
  | 'DEDUCTIBLE'
  | 'CREDIT'
  | 'TAX_PAID'
  | 'INFORMATIONAL';

/**
 * One tax form line a category is reported on: a form, optionally a line of
 * that form, and optionally a copy of the form ("2", "Rental: Main St").
 */
export interface CategoryTaxLine {
  taxFormId: string;
  /** A line of `taxFormId`, never of another form. */
  taxFormLineId: string | null;
  taxFormCopy: string | null;
  /**
   * Tags the line requires (issue #3021): the category counts on it only for
   * a transaction or split line carrying any of them; empty counts every row.
   * Absent on a write keeps the stored tags.
   */
  requiredTagIds?: string[];
  /**
   * How the category is treated on this line (issue #3047); null reports it
   * under the category's own treatment. Absent on a write keeps the stored
   * line's, or starts a new line with the category's.
   */
  taxTreatment?: TaxTreatment | null;
  /** The share claimable on this line, only with DEDUCTIBLE or CREDIT. */
  taxPercentage?: number | null;
  /**
   * Which payees the line counts the category for (issue #3044): every payee,
   * only `payeeIds`, or every payee except them (a transaction with no payee
   * is counted). Absent on a write keeps the stored rule.
   */
  payeeMode?: TaxLinePayeeMode;
  /** The payees `payeeMode` counts or leaves out; empty for `any`. */
  payeeIds?: string[];
}

/** Which payees a category's tax form line counts (issue #3044). */
export type TaxLinePayeeMode = 'any' | 'only' | 'except';

export interface Category {
  id: string;
  userId: string;
  parentId: string | null;
  parent: Category | null;
  children: Category[];
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  /**
   * The colour and icon actually shown: this category's own, or the nearest
   * ancestor's when it sets none. Resolved server-side in one walk up the
   * ancestry so every surface inherits identically.
   */
  effectiveColor: string | null;
  effectiveIcon: string | null;
  /**
   * This category's own explicit automatic-sign choice, or `null` to inherit
   * from the nearest ancestor that has one (a root with none behaves as on).
   * Never forced to match a parent the way the type is.
   */
  autoSign: boolean | null;
  /** Resolved server-side by walking the ancestor chain; always a concrete boolean. */
  effectiveAutoSign: boolean;
  /**
   * Income, expense or transfer; a Transfer category goes only on a transfer.
   * Read it through `@/lib/category-type`.
   */
  categoryType: CategoryType;
  isSystem: boolean;
  createdAt: string;
  /**
   * The fields below ride on every category response; they are optional only
   * so fixtures and partial rows need not spell them out. Absent reads as null/false.
   *
   * This category's own group, or `null` to inherit its nearest ancestor's.
   * Read the group a category is shown under from `effectiveCategoryGroupId`.
   */
  categoryGroupId?: string | null;
  /** The group actually in force: this category's own, else the nearest ancestor's; null for none. */
  effectiveCategoryGroupId?: string | null;
  effectiveCategoryGroupName?: string | null;
  /** This category's own budget mark, or `null` to inherit. */
  budgetMark?: BudgetMark | null;
  effectiveBudgetMark?: BudgetMark | null;
  /** A short unique code a quick-add entry may use in place of the name. */
  abbreviation?: string | null;
  /** Whether the category is included on tax reports; the settings below are meaningful only then. */
  taxInclude?: boolean;
  taxTreatment?: TaxTreatment | null;
  /** The claimable share in percent (0 to 100); only on a DEDUCTIBLE or CREDIT treatment. */
  taxPercentage?: number | null;
  /** The tax form lines the category is reported on, in order; empty for none. */
  taxLines?: CategoryTaxLine[];
  transactionCount?: number;
  /** Every row the delete guard refuses for (schedules, budget lines, ...); the list shows this. */
  usageCount?: number;
}

/**
 * One account the category's transactions live in, in the account's own
 * currency. Mirrors the backend's CategoryAccountBreakdownRow.
 */
export interface CategoryAccountBreakdownRow {
  accountId: string;
  accountName: string;
  accountType: string;
  currencyCode: string;
  transactionCount: number;
  /**
   * In the account's currency; null while an investment posting in another
   * currency (a reinvestment's, in its security's) has no rate into it.
   */
  total: number | null;
  lastTransactionDate: string | null;
  /** The reporting currency `convertedTotal` is in. */
  convertedCurrency?: string;
  /** `total` converted by the server at each row's own rate or date; null without one. */
  convertedTotal?: number | null;
  /**
   * Provisional transfer legs (an imported estimate of what the other account
   * received or sent) inside `total`; above 0 the panel marks the row.
   */
  provisionalCount?: number;
}

/**
 * The category's single largest contribution by absolute amount. For a split
 * transaction this is the matching split line's amount, not the parent's.
 */
export interface CategoryLargestTransaction {
  id: string;
  transactionDate: string;
  amount: number;
  currencyCode: string;
  accountId: string;
  accountName: string;
  description: string | null;
  payeeName: string | null;
  /**
   * Set when the largest contribution is an investment transaction's
   * categorized fee, tax or distribution (docs/specs/investment-charges.md
   * section 9.4): `id` is then that investment transaction.
   */
  investmentTransactionId?: string;
}

/**
 * Lifetime facts computed over real (non-void, non-split-child) transactions
 * across the whole subtree -- this category plus all its descendants.
 */
export interface CategoryDetailStats {
  transactionCount: number;
  firstTransactionDate: string | null;
  lastTransactionDate: string | null;
  payeeCount: number;
  subcategoryCount: number;
}

/** The detail-page aggregate from GET /categories/:id/detail. */
export interface CategoryDetail {
  category: Category;
  stats: CategoryDetailStats;
  accounts: CategoryAccountBreakdownRow[];
  largestTransaction: CategoryLargestTransaction | null;
  /** Set when the largest is unknown: the currencies with no rate into the reporting currency. */
  largestTransactionMissingRates: {
    currencies: string[];
    reportingCurrency: string;
  } | null;
  defaultCategoryForPayees: { payeeId: string; payeeName: string }[];
}

export interface CreateCategoryData {
  name: string;
  parentId?: string;
  description?: string;
  icon?: string;
  color?: string;
  /** The category type; a subcategory takes its parent's. */
  type?: CategoryType;
  autoSign?: boolean | null;
  categoryGroupId?: string | null;
  budgetMark?: BudgetMark | null;
  abbreviation?: string | null;
  taxInclude?: boolean;
  taxTreatment?: TaxTreatment | null;
  taxPercentage?: number | null;
  /** Replaces the stored list when sent; an empty list clears it. */
  taxLines?: CategoryTaxLine[];
}

/** A user-defined category group, from GET /category-groups. */
export interface CategoryGroup {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  /** Categories naming this group as their own (not those inheriting it). */
  categoryCount: number;
  /** Saved custom reports whose category group filter names this group. */
  customReportCount: number;
}

export interface CategoryGroupInput {
  name: string;
  description?: string | null;
}

export interface UpdateCategoryData extends Partial<CreateCategoryData> {
  /**
   * The tax form lines the client read, tags included (issue #3021): the
   * server refuses the update with 409, writing nothing, when they changed.
   */
  expectedTaxLines?: CategoryTaxLine[];
}
