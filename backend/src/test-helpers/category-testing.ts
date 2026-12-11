import type { Category } from "../categories/entities/category.entity";

/**
 * The group, mark and tax columns of a category that has none of them set
 * (docs/future-plans/category-tax-groups.md section 5): what a row written
 * before the feature, or one the user never edited, holds. Spread into a
 * `Category` fixture so the fixture stays a whole row.
 */
export const CATEGORY_TAX_DEFAULTS: Pick<
  Category,
  | "categoryGroupId"
  | "budgetMark"
  | "abbreviation"
  | "taxInclude"
  | "taxTreatment"
  | "taxPercentage"
  | "taxFormId"
  | "taxFormLineId"
  | "taxFormCopy"
> = {
  categoryGroupId: null,
  budgetMark: null,
  abbreviation: null,
  taxInclude: false,
  taxTreatment: null,
  taxPercentage: null,
  taxFormId: null,
  taxFormLineId: null,
  taxFormCopy: null,
};
