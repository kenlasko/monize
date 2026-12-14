import { z } from "zod";
import { MAX_BULK_ACTION_ROWS } from "../actions/ai-action.types";
import { booleanArg } from "../../common/tool-schemas";
import { CATEGORY_TYPES } from "../../categories/category-type.util";
import {
  BUDGET_MARKS,
  TAX_TREATMENTS,
} from "../../categories/category-tax.types";
import { MAX_CATEGORY_TAX_LINES } from "../../categories/category-tax-line.types";
import {
  CATEGORY_ABBREVIATION_MAX,
  CATEGORY_DESCRIPTION_MAX,
  CATEGORY_GROUP_NAME_MAX,
  CATEGORY_ICON_MAX,
  CATEGORY_NAME_MAX,
  CATEGORY_REF_MAX,
  CATEGORY_TAX_COPY_MAX,
} from "../../categories/category-tool.types";
import {
  TAX_FORM_LINE_REF_MAX,
  TAX_FORM_NAME_MAX,
} from "../../tax-forms/tax-form-limits";

/**
 * Whether `value` has at most two decimals, as `CreateCategoryDto`'s
 * `@IsNumber({ maxDecimalPlaces: 2 })` requires, compared with a tolerance
 * so a float such as 0.07 * 100 is not refused.
 */
export function hasAtMostTwoDecimals(value: number): boolean {
  const cents = value * 100;
  return (
    Math.abs(cents - Math.round(cents)) < 1e-9 * Math.max(1, Math.abs(cents))
  );
}

/**
 * A tax percentage on both surfaces: above 0, up to 100, at most two decimals
 * (the DTO's rule, so a card never shows one confirm refuses); null clears
 * it. The decimals are checked on the server, not in the published JSON
 * Schema: a client's `multipleOf: 0.01` in float arithmetic refuses 0.07.
 */
export const taxPercentageArg = () =>
  z
    .number()
    .min(0.01)
    .max(100)
    .refine(hasAtMostTwoDecimals, "taxPercentage takes at most 2 decimals.")
    .nullable()
    .optional();

/** A tax form line a category is reported on, by name. */
export const categoryTaxLineInputSchema = z.object({
  form: z.string().trim().min(1).max(TAX_FORM_NAME_MAX),
  line: z.string().max(TAX_FORM_LINE_REF_MAX).optional(),
  copy: z.string().max(CATEGORY_TAX_COPY_MAX).optional(),
  // addTaxLines only: how the category is treated on the added line (issue
  // #3047). Absent starts it with the category's own treatment.
  taxTreatment: z.enum(TAX_TREATMENTS).optional(),
  taxPercentage: taxPercentageArg(),
});

/**
 * One `manage_categories` item: a category by name and what to set. Lengths
 * are the REST DTO's (`CreateCategoryDto`); `category`, `parent` and
 * `reassignTo` may be "Parent: Child", so they allow two names.
 */
export const manageCategoryItemSchema = z.object({
  category: z.string().trim().min(1).max(CATEGORY_REF_MAX),
  newName: z.string().trim().min(1).max(CATEGORY_NAME_MAX).optional(),
  parent: z.string().max(CATEGORY_REF_MAX).optional(),
  type: z.enum(CATEGORY_TYPES).optional(),
  description: z.string().max(CATEGORY_DESCRIPTION_MAX).optional(),
  color: z.string().max(7).optional(),
  icon: z.string().max(CATEGORY_ICON_MAX).optional(),
  autoSign: booleanArg().nullable().optional(),
  group: z.string().max(CATEGORY_GROUP_NAME_MAX).optional(),
  markAs: z.enum([...BUDGET_MARKS, ""]).optional(),
  abbreviation: z.string().max(CATEGORY_ABBREVIATION_MAX).optional(),
  taxInclude: booleanArg().optional(),
  taxTreatment: z.enum([...TAX_TREATMENTS, ""]).optional(),
  taxPercentage: taxPercentageArg(),
  addTaxLines: z
    .array(categoryTaxLineInputSchema)
    .max(MAX_CATEGORY_TAX_LINES)
    .optional(),
  removeTaxLines: z
    .array(categoryTaxLineInputSchema)
    .max(MAX_CATEGORY_TAX_LINES)
    .optional(),
  applyTaxToDescendants: booleanArg().optional(),
  reassignTo: z.string().max(CATEGORY_REF_MAX).optional(),
});

type Item = z.infer<typeof manageCategoryItemSchema>;

/** The fields an edit may change: at least one must be present on an update. */
const CHANGE_FIELDS = [
  "newName",
  "parent",
  "type",
  "description",
  "color",
  "icon",
  "autoSign",
  "group",
  "markAs",
  "abbreviation",
  "taxInclude",
  "taxTreatment",
  "taxPercentage",
  "addTaxLines",
  "removeTaxLines",
  "applyTaxToDescendants",
] as const satisfies readonly (keyof Item)[];

/** Why an item does not fit its operation, or null when it does. */
function itemIssue(operation: string, item: Item): string | null {
  if (operation === "delete") {
    const extra = CHANGE_FIELDS.filter((key) => item[key] !== undefined);
    return extra.length > 0
      ? `delete takes only category and reassignTo (not ${extra.join(", ")}).`
      : null;
  }
  if (item.reassignTo !== undefined) {
    return "reassignTo is used only with delete.";
  }
  // A line given a percentage says which treatment it claims under; one with
  // none starts from the category's treatment and percentage (issue #3047).
  if (
    (item.addTaxLines ?? []).some(
      (line) =>
        line.taxPercentage !== undefined && line.taxTreatment === undefined,
    )
  ) {
    return "An addTaxLines item with taxPercentage needs its taxTreatment.";
  }
  if (operation === "create") {
    if (item.newName !== undefined) return "newName is used only with update.";
    if (item.removeTaxLines !== undefined) {
      return "removeTaxLines is used only with update.";
    }
    if (item.applyTaxToDescendants !== undefined) {
      return "applyTaxToDescendants is used only with update.";
    }
    return null;
  }
  if (CHANGE_FIELDS.every((key) => item[key] === undefined)) {
    return "Provide at least one change.";
  }
  if (
    (item.removeTaxLines ?? []).some(
      (line) =>
        line.taxTreatment !== undefined || line.taxPercentage !== undefined,
    )
  ) {
    return "removeTaxLines items take no taxTreatment or taxPercentage.";
  }
  return null;
}

/**
 * The `manage_categories` input on both surfaces: 1-25 items, one
 * operation. Name resolution, conflicts, the type rules and a change that
 * changes nothing are checked by `CategoryToolPrepService`, the one door both
 * surfaces use.
 */
export const manageCategoriesSchema = z
  .object({
    operation: z.enum(["create", "update", "delete"]),
    items: z.array(manageCategoryItemSchema).min(1).max(MAX_BULK_ACTION_ROWS),
    approvalMode: z.enum(["bulk", "individual"]).optional(),
  })
  .superRefine((value, ctx) => {
    value.items.forEach((item, index) => {
      const message = itemIssue(value.operation, item);
      if (message) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index],
          message,
        });
      }
    });
  });
