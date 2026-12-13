import { z } from "zod";
import { MAX_BULK_ACTION_ROWS } from "../actions/ai-action.types";
import { TAX_FORM_SEARCH_MAX } from "../../tax-forms/dto/tax-form-query.dto";
import {
  MAX_TAX_FORM_CREATE_LINES,
  TAX_FORM_CODE_MAX,
  TAX_FORM_DESCRIPTION_MAX,
  TAX_FORM_LINE_REF_MAX,
  TAX_FORM_NAME_MAX,
} from "../../tax-forms/tax-form-limits";

/** A line created with a new form. */
export const taxFormLineInputSchema = z.object({
  name: z.string().trim().min(1).max(TAX_FORM_NAME_MAX),
  lineNumber: z.string().max(TAX_FORM_CODE_MAX).optional(),
});

/**
 * One `manage_tax_forms` item: a form by name and, with `line`, one of its
 * lines. Lengths are the REST DTOs' (`CreateTaxFormDto`,
 * `CreateTaxFormLineDto`); `line` may be "number name", so it allows both.
 */
export const manageTaxFormItemSchema = z.object({
  form: z.string().trim().min(1).max(TAX_FORM_NAME_MAX),
  newName: z.string().trim().min(1).max(TAX_FORM_NAME_MAX).optional(),
  description: z.string().max(TAX_FORM_DESCRIPTION_MAX).optional(),
  jurisdiction: z.string().max(TAX_FORM_CODE_MAX).optional(),
  line: z.string().trim().min(1).max(TAX_FORM_LINE_REF_MAX).optional(),
  lineNumber: z.string().max(TAX_FORM_CODE_MAX).optional(),
  lines: z
    .array(taxFormLineInputSchema)
    .max(MAX_TAX_FORM_CREATE_LINES)
    .optional(),
});

type Item = z.infer<typeof manageTaxFormItemSchema>;

/** Why an item does not fit its operation, or null when it does. */
function itemIssue(operation: string, item: Item): string | null {
  const onLine = item.line !== undefined;
  if (operation !== "update" && item.newName !== undefined) {
    return "newName is used only with update.";
  }
  if (item.lines !== undefined && (operation !== "create" || onLine)) {
    return "lines is used only when creating a form.";
  }
  if (
    (item.description ?? item.jurisdiction) !== undefined &&
    (onLine || operation === "delete")
  ) {
    return "description and jurisdiction belong to a form create or update.";
  }
  if (item.lineNumber !== undefined && (!onLine || operation === "delete")) {
    return "lineNumber belongs to a line create or update (give line).";
  }
  if (operation === "update") {
    const changes = onLine
      ? [item.newName, item.lineNumber]
      : [item.newName, item.description, item.jurisdiction];
    if (changes.every((value) => value === undefined)) {
      return onLine
        ? "Provide at least one change (newName or lineNumber)."
        : "Provide at least one change (newName, description or jurisdiction).";
    }
  }
  return null;
}

/**
 * The `manage_tax_forms` input on both surfaces. `list` reads (with an
 * optional `search`); the writes take 1-25 items, every one acting on forms or
 * every one on lines, so a batch is one operation. Name resolution, conflicts
 * and a change that changes nothing are checked by `TaxFormToolPrepService`,
 * the one door both surfaces use.
 */
export const manageTaxFormsSchema = z
  .object({
    operation: z.enum(["list", "create", "update", "delete"]),
    search: z.string().max(TAX_FORM_SEARCH_MAX).optional(),
    items: z
      .array(manageTaxFormItemSchema)
      .min(1)
      .max(MAX_BULK_ACTION_ROWS)
      .optional(),
    approvalMode: z.enum(["bulk", "individual"]).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.operation === "list") {
      if (value.items !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: "list takes no items.",
        });
      }
      return;
    }
    if (value.search !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["search"],
        message: "search is used only with list.",
      });
    }
    if (!value.items) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: `${value.operation} needs 1-${MAX_BULK_ACTION_ROWS} items.`,
      });
      return;
    }
    const onLines = value.items.filter((i) => i.line !== undefined).length;
    if (onLines > 0 && onLines < value.items.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message:
          "Every item of one call acts on forms, or every item on lines (with line); call again for the other.",
      });
    }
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
