/**
 * The values a category's budget mark and tax treatment may hold
 * (docs/future-plans/category-tax-groups.md sections 5 and 6). Each list is the
 * CHECK on `categories` in `database/schema.sql`; which values fit which
 * category type is the service's rule (CT-1), not the column's.
 */
export const BUDGET_MARKS = [
  "NEED",
  "WANT",
  "SAVING",
  "REGULAR_INCOME",
  "IRREGULAR_INCOME",
] as const;

export type BudgetMark = (typeof BUDGET_MARKS)[number];

export const TAX_TREATMENTS = [
  "TAXABLE_INCOME",
  "NON_TAXABLE_INCOME",
  "DEDUCTIBLE",
  "CREDIT",
  "TAX_PAID",
  "INFORMATIONAL",
] as const;

export type TaxTreatment = (typeof TAX_TREATMENTS)[number];

/** The treatments that may carry a percentage (CT-3). */
export const PERCENTAGE_TAX_TREATMENTS: readonly TaxTreatment[] = [
  "DEDUCTIBLE",
  "CREDIT",
];
