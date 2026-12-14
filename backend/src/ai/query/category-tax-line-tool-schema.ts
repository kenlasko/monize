import { z } from "zod";
import { MAX_CATEGORY_TAX_LINE_TAGS } from "../../categories/category-tax-line.types";
import { TAX_TREATMENTS } from "../../categories/category-tax.types";
import { taxPercentageArg } from "./category-tool-schema";
import {
  TAX_FORM_LINE_REF_MAX,
  TAX_FORM_NAME_MAX,
} from "../../tax-forms/tax-form-limits";

/** A category name or "Parent: Child" path; two names of 255 and a separator. */
export const CATEGORY_REF_MAX = 520;
/** A link's copy, as `CategoryTaxLineDto.taxFormCopy` takes it. */
export const TAX_FORM_COPY_MAX = 50;
/** A tag name, as `tags.name` holds it. */
const TAG_NAME_MAX = 100;

/**
 * The `manage_category_tax_lines` input on both surfaces (issue #3021). `list`
 * reads a category's tax form lines; `add`, `update` and `remove` act on one
 * link, named by `form`, `line` and `copy`. Name resolution, a link the
 * category is or is not on, and an edit that changes nothing are checked by
 * `CategoryTaxLineToolPrepService`, the one door both surfaces use.
 */
export const manageCategoryTaxLinesSchema = z
  .object({
    operation: z.enum(["list", "add", "update", "remove"]),
    category: z.string().trim().min(1).max(CATEGORY_REF_MAX),
    form: z.string().trim().min(1).max(TAX_FORM_NAME_MAX).optional(),
    line: z.string().trim().min(1).max(TAX_FORM_LINE_REF_MAX).optional(),
    copy: z.string().max(TAX_FORM_COPY_MAX).optional(),
    newCopy: z.string().max(TAX_FORM_COPY_MAX).optional(),
    requiredTags: z
      .array(z.string().max(TAG_NAME_MAX))
      .max(MAX_CATEGORY_TAX_LINE_TAGS)
      .optional(),
    // How the category is treated on the line (issue #3047); "" follows the
    // category's own treatment.
    taxTreatment: z.enum([...TAX_TREATMENTS, ""]).optional(),
    taxPercentage: taxPercentageArg(),
  })
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (value.operation === "list") {
      for (const key of [
        "form",
        "line",
        "copy",
        "newCopy",
        "requiredTags",
        "taxTreatment",
        "taxPercentage",
      ] as const) {
        if (value[key] !== undefined) {
          issue(key, "list takes only category.");
        }
      }
      return;
    }
    if (value.form === undefined) {
      issue("form", `${value.operation} needs form.`);
    }
    if (value.newCopy !== undefined && value.operation !== "update") {
      issue("newCopy", "newCopy is used only with update.");
    }
    if (value.requiredTags !== undefined && value.operation === "remove") {
      issue("requiredTags", "remove takes no requiredTags.");
    }
    if (value.operation === "remove") {
      for (const key of ["taxTreatment", "taxPercentage"] as const) {
        if (value[key] !== undefined) issue(key, `remove takes no ${key}.`);
      }
    }
    if (
      value.operation === "update" &&
      value.newCopy === undefined &&
      value.requiredTags === undefined &&
      value.taxTreatment === undefined &&
      value.taxPercentage === undefined
    ) {
      issue(
        "newCopy",
        "Provide at least one change (newCopy, requiredTags, taxTreatment or taxPercentage).",
      );
    }
  });

export type ManageCategoryTaxLinesInput = z.infer<
  typeof manageCategoryTaxLinesSchema
>;
