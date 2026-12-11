import type { CategoryType } from "./category-type.util";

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

/**
 * The budget marks each category type takes (CT-1,
 * docs/future-plans/category-tax-groups.md section 6): Necessary,
 * Discretionary and Savings for an expense or a transfer category, Regular and
 * Irregular income for an income one.
 */
export const BUDGET_MARKS_BY_CATEGORY_TYPE: Readonly<
  Record<CategoryType, readonly BudgetMark[]>
> = {
  expense: ["NEED", "WANT", "SAVING"],
  transfer: ["NEED", "WANT", "SAVING"],
  income: ["REGULAR_INCOME", "IRREGULAR_INCOME"],
};

/** Whether `mark` fits a category of `type` (CT-1). */
export function budgetMarkFits(mark: BudgetMark, type: CategoryType): boolean {
  return BUDGET_MARKS_BY_CATEGORY_TYPE[type].includes(mark);
}

/**
 * The tax treatments each category type takes (CT-1,
 * docs/future-plans/category-tax-groups.md section 6). A transfer category
 * takes no TAX_PAID: an RRSP or IRA contribution is a deduction, not tax paid.
 */
export const TAX_TREATMENTS_BY_CATEGORY_TYPE: Readonly<
  Record<CategoryType, readonly TaxTreatment[]>
> = {
  expense: ["DEDUCTIBLE", "CREDIT", "TAX_PAID", "INFORMATIONAL"],
  transfer: ["DEDUCTIBLE", "CREDIT", "INFORMATIONAL"],
  income: ["TAXABLE_INCOME", "NON_TAXABLE_INCOME", "INFORMATIONAL"],
};

/** Whether `treatment` fits a category of `type` (CT-1). */
export function taxTreatmentFits(
  treatment: TaxTreatment,
  type: CategoryType,
): boolean {
  return TAX_TREATMENTS_BY_CATEGORY_TYPE[type].includes(treatment);
}

/** Whether `treatment` may carry a percentage (CT-3). */
export function treatmentTakesPercentage(
  treatment: TaxTreatment | null | undefined,
): boolean {
  return !!treatment && PERCENTAGE_TAX_TREATMENTS.includes(treatment);
}

/** The treatment ticking "Include on Tax Reports" defaults to. */
export function defaultTaxTreatment(type: CategoryType): TaxTreatment {
  return type === "income" ? "TAXABLE_INCOME" : "DEDUCTIBLE";
}
