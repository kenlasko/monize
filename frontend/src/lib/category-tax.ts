import type { CategoryType } from "@/lib/category-type";
import type { BudgetMark, TaxTreatment } from "@/types/category";

/**
 * Which budget marks and tax treatments each category type takes (CT-1,
 * docs/future-plans/category-tax-groups.md section 6). Mirrors the backend's
 * `category-tax.types.ts`.
 */
export const BUDGET_MARKS_BY_TYPE: Readonly<
  Record<CategoryType, readonly BudgetMark[]>
> = {
  expense: ["NEED", "WANT", "SAVING"],
  transfer: ["NEED", "WANT", "SAVING"],
  income: ["REGULAR_INCOME", "IRREGULAR_INCOME"],
};

export const TAX_TREATMENTS_BY_TYPE: Readonly<
  Record<CategoryType, readonly TaxTreatment[]>
> = {
  expense: ["DEDUCTIBLE", "CREDIT", "TAX_PAID", "INFORMATIONAL"],
  transfer: ["DEDUCTIBLE", "CREDIT", "INFORMATIONAL"],
  income: ["TAXABLE_INCOME", "NON_TAXABLE_INCOME", "INFORMATIONAL"],
};

/** Whether a treatment may carry a percentage (CT-3). */
export function treatmentTakesPercentage(
  treatment: string | null | undefined,
): boolean {
  return treatment === "DEDUCTIBLE" || treatment === "CREDIT";
}

/** The treatment ticking "Include on tax reports" starts with for a type. */
export function defaultTaxTreatment(type: CategoryType): TaxTreatment {
  return type === "income" ? "TAXABLE_INCOME" : "DEDUCTIBLE";
}
