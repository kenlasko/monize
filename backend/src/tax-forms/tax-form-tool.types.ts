import type {
  AiActionPreviewRow,
  BatchTaxFormRow,
  TaxFormActionType,
} from "../ai/actions/ai-action.types";

/** A line given with a new form (`manage_tax_forms` create, `lines`). */
export interface ManageTaxFormLineInput {
  name: string;
  lineNumber?: string;
}

/**
 * One `manage_tax_forms` item. It acts on a line of `form` when `line` is
 * given, else on the form itself.
 */
export interface ManageTaxFormRow {
  /** A form create: the new form's name. Otherwise the form's current name. */
  form: string;
  /** update: rename the form, or the line when `line` is given. */
  newName?: string;
  /** A form create or update; an empty string clears it. */
  description?: string;
  /** A form create or update; an empty string clears it. */
  jurisdiction?: string;
  /** A line create: the new line's name. A line update or delete: its name, number or "number name". */
  line?: string;
  /** A line create: its number. A line update: the new number; an empty string clears it. */
  lineNumber?: string;
  /** A form create: lines created with it. */
  lines?: ManageTaxFormLineInput[];
}

export type ManageTaxFormOperation = "create" | "update" | "delete";

export interface CreateTaxFormPreview {
  type: "create_tax_form";
  name: string;
  description: string | null;
  jurisdiction: string | null;
  lines: { name: string; lineNumber: string | null }[];
}

/** A form edit: only the fields it changes are present. */
export interface UpdateTaxFormPreview {
  type: "update_tax_form";
  taxFormId: string;
  /** The form's name now. */
  currentName: string;
  name?: string;
  description?: string | null;
  jurisdiction?: string | null;
}

export interface DeleteTaxFormPreview {
  type: "delete_tax_form";
  taxFormId: string;
  name: string;
  /** Lines deleted with the form. */
  lineCount: number;
  /** Categories naming the form, which lose it and its line. */
  categoryCount: number;
  /**
   * Retirement plan contribution kinds reporting on the form, which lose it
   * and its line and keep their treatment (reported in Unassigned).
   */
  retirementKindCount: number;
}

export interface CreateTaxFormLinePreview {
  type: "create_tax_form_line";
  taxFormId: string;
  formName: string;
  name: string;
  lineNumber: string | null;
}

/** A line edit: only the fields it changes are present. */
export interface UpdateTaxFormLinePreview {
  type: "update_tax_form_line";
  taxFormId: string;
  formName: string;
  lineId: string;
  currentName: string;
  currentLineNumber: string | null;
  name?: string;
  lineNumber?: string | null;
}

export interface DeleteTaxFormLinePreview {
  type: "delete_tax_form_line";
  taxFormId: string;
  formName: string;
  lineId: string;
  name: string;
  lineNumber: string | null;
  /** Categories naming the line, which lose the line and keep the form. */
  categoryCount: number;
  /** Retirement plan contribution kinds on the line, which lose it and keep the form. */
  retirementKindCount: number;
}

export type TaxFormPreview =
  | CreateTaxFormPreview
  | UpdateTaxFormPreview
  | DeleteTaxFormPreview
  | CreateTaxFormLinePreview
  | UpdateTaxFormLinePreview
  | DeleteTaxFormLinePreview;

/** A line as a person reads it: "10400 Charitable donations", or the name alone. */
export function taxLineLabel(lineNumber: string | null, name: string): string {
  return lineNumber ? `${lineNumber} ${name}` : name;
}

/**
 * What a card commits for a preview, without the envelope: the single card's
 * descriptor is this plus `type`, and a `batch_actions` row is this as it is.
 * A deletion signs the categories and retirement plan contribution kinds the
 * preview counted, so one that more of either name by confirm is refused
 * rather than clearing them unseen.
 */
export function taxFormCommitRow(preview: TaxFormPreview): BatchTaxFormRow {
  switch (preview.type) {
    case "create_tax_form":
      return {
        name: preview.name,
        description: preview.description,
        jurisdiction: preview.jurisdiction,
        lines: preview.lines,
      };
    case "update_tax_form":
      return {
        taxFormId: preview.taxFormId,
        ...(preview.name !== undefined ? { name: preview.name } : {}),
        ...(preview.description !== undefined
          ? { description: preview.description }
          : {}),
        ...(preview.jurisdiction !== undefined
          ? { jurisdiction: preview.jurisdiction }
          : {}),
      };
    case "delete_tax_form":
      return {
        taxFormId: preview.taxFormId,
        expectedCategoryCount: preview.categoryCount,
        expectedRetirementKindCount: preview.retirementKindCount,
      };
    case "create_tax_form_line":
      return {
        taxFormId: preview.taxFormId,
        name: preview.name,
        lineNumber: preview.lineNumber,
      };
    case "update_tax_form_line":
      return {
        taxFormId: preview.taxFormId,
        lineId: preview.lineId,
        ...(preview.name !== undefined ? { name: preview.name } : {}),
        ...(preview.lineNumber !== undefined
          ? { lineNumber: preview.lineNumber }
          : {}),
      };
    case "delete_tax_form_line":
      return {
        taxFormId: preview.taxFormId,
        lineId: preview.lineId,
        expectedCategoryCount: preview.categoryCount,
        expectedRetirementKindCount: preview.retirementKindCount,
      };
  }
}

/** The card row for a tax form action (single card fields and bulk rows alike). */
export function taxFormPreviewRow(preview: TaxFormPreview): AiActionPreviewRow {
  switch (preview.type) {
    case "create_tax_form":
      return {
        status: "ok",
        name: preview.name,
        taxFormDescription: preview.description,
        taxFormJurisdiction: preview.jurisdiction,
        taxFormLines: preview.lines.map((l) =>
          taxLineLabel(l.lineNumber, l.name),
        ),
      };
    case "update_tax_form":
      return {
        status: "ok",
        name: preview.name ?? preview.currentName,
        ...(preview.name !== undefined
          ? { previousName: preview.currentName }
          : {}),
        ...(preview.description !== undefined
          ? { taxFormDescription: preview.description }
          : {}),
        ...(preview.jurisdiction !== undefined
          ? { taxFormJurisdiction: preview.jurisdiction }
          : {}),
      };
    case "delete_tax_form":
      return {
        status: "ok",
        name: preview.name,
        taxFormLineCount: preview.lineCount,
        taxFormCategoryCount: preview.categoryCount,
        taxFormRetirementKindCount: preview.retirementKindCount,
      };
    case "create_tax_form_line":
      return {
        status: "ok",
        name: preview.name,
        taxFormName: preview.formName,
        taxLineNumber: preview.lineNumber,
      };
    case "update_tax_form_line":
      return {
        status: "ok",
        name: preview.name ?? preview.currentName,
        taxFormName: preview.formName,
        ...(preview.name !== undefined
          ? { previousName: preview.currentName }
          : {}),
        ...(preview.lineNumber !== undefined
          ? {
              taxLineNumber: preview.lineNumber,
              previousTaxLineNumber: preview.currentLineNumber,
            }
          : {}),
      };
    case "delete_tax_form_line":
      return {
        status: "ok",
        name: preview.name,
        taxFormName: preview.formName,
        taxLineNumber: preview.lineNumber,
        taxFormCategoryCount: preview.categoryCount,
        taxFormRetirementKindCount: preview.retirementKindCount,
      };
  }
}

/** The action type an operation on a form or on one of its lines proposes. */
export function taxFormActionType(
  operation: ManageTaxFormOperation,
  onLine: boolean,
): TaxFormActionType {
  return onLine ? `${operation}_tax_form_line` : `${operation}_tax_form`;
}
