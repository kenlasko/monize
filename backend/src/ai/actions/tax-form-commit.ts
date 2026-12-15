import type { TaxFormsService } from "../../tax-forms/tax-forms.service";
import type { TaxFormLinesService } from "../../tax-forms/tax-form-lines.service";
import { CreateTaxFormDto } from "../../tax-forms/dto/create-tax-form.dto";
import { UpdateTaxFormDto } from "../../tax-forms/dto/update-tax-form.dto";
import { CreateTaxFormLineDto } from "../../tax-forms/dto/create-tax-form-line.dto";
import { UpdateTaxFormLineDto } from "../../tax-forms/dto/update-tax-form-line.dto";
import type { TaxFormDeleteExpectation } from "../../tax-forms/tax-form-references";
import type {
  BatchTaxFormRow,
  CreateTaxFormDescriptor,
  CreateTaxFormLineDescriptor,
  DeleteTaxFormDescriptor,
  DeleteTaxFormLineDescriptor,
  TaxFormActionType,
  UpdateTaxFormDescriptor,
  UpdateTaxFormLineDescriptor,
} from "./ai-action.types";

/** The confirm path's REST DTO validation (`AiActionsService.toValidatedDto`). */
export type ValidateDto = <T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) => Promise<T>;

export interface TaxFormCommitDeps {
  taxForms: TaxFormsService;
  taxFormLines: TaxFormLinesService;
  validate: ValidateDto;
}

/**
 * The counts a deletion card signed. A card signed before retirement plan
 * kinds were counted carries none and showed none, so it expects 0: a kind
 * naming the form by confirm refuses it rather than being cleared unseen.
 */
function deleteExpectation(
  r: Pick<
    DeleteTaxFormDescriptor | DeleteTaxFormLineDescriptor,
    "expectedCategoryCount" | "expectedRetirementKindCount"
  >,
): Required<TaxFormDeleteExpectation> {
  return {
    expectedCategories: r.expectedCategoryCount,
    expectedRetirementKinds: r.expectedRetirementKindCount ?? 0,
  };
}

/** A card that showed anything losing the form or line confirmed clearing it. */
function clearsReferences(e: Required<TaxFormDeleteExpectation>): boolean {
  return e.expectedCategories > 0 || e.expectedRetirementKinds > 0;
}

/**
 * Commit one signed tax form or line write, a single card or a batch row,
 * through `TaxFormsService` / `TaxFormLinesService` with the REST DTOs'
 * validation. Those services check ownership, a taken name or line, and a
 * deletion's references inside their own transaction, so a card gone stale is
 * refused before anything is written. Returns the form's or line's id.
 */
export async function commitTaxFormRow(
  deps: TaxFormCommitDeps,
  userId: string,
  type: TaxFormActionType,
  row: BatchTaxFormRow,
): Promise<string> {
  const { taxForms, taxFormLines, validate } = deps;
  switch (type) {
    case "create_tax_form": {
      const r = row as BatchTaxFormRow<CreateTaxFormDescriptor>;
      const dto = await validate(CreateTaxFormDto, {
        name: r.name,
        description: r.description,
        jurisdiction: r.jurisdiction,
      });
      const lines: CreateTaxFormLineDto[] = [];
      for (const line of r.lines) {
        lines.push(
          await validate(CreateTaxFormLineDto, {
            name: line.name,
            lineNumber: line.lineNumber,
          }),
        );
      }
      return (await taxForms.create(userId, dto, lines)).id;
    }
    case "update_tax_form": {
      const r = row as BatchTaxFormRow<UpdateTaxFormDescriptor>;
      const dto = await validate(UpdateTaxFormDto, {
        ...(r.name !== undefined ? { name: r.name } : {}),
        // null clears a description or a jurisdiction.
        ...(r.description !== undefined ? { description: r.description } : {}),
        ...(r.jurisdiction !== undefined
          ? { jurisdiction: r.jurisdiction }
          : {}),
      });
      return (await taxForms.update(userId, r.taxFormId, dto)).id;
    }
    case "delete_tax_form": {
      const r = row as BatchTaxFormRow<DeleteTaxFormDescriptor>;
      const expected = deleteExpectation(r);
      await taxForms.remove(
        userId,
        r.taxFormId,
        clearsReferences(expected),
        expected,
      );
      return r.taxFormId;
    }
    case "create_tax_form_line": {
      const r = row as BatchTaxFormRow<CreateTaxFormLineDescriptor>;
      const dto = await validate(CreateTaxFormLineDto, {
        name: r.name,
        lineNumber: r.lineNumber,
      });
      return (await taxFormLines.create(userId, r.taxFormId, dto)).id;
    }
    case "update_tax_form_line": {
      const r = row as BatchTaxFormRow<UpdateTaxFormLineDescriptor>;
      const dto = await validate(UpdateTaxFormLineDto, {
        ...(r.name !== undefined ? { name: r.name } : {}),
        ...(r.lineNumber !== undefined ? { lineNumber: r.lineNumber } : {}),
      });
      return (await taxFormLines.update(userId, r.taxFormId, r.lineId, dto)).id;
    }
    case "delete_tax_form_line": {
      const r = row as BatchTaxFormRow<DeleteTaxFormLineDescriptor>;
      const expected = deleteExpectation(r);
      await taxFormLines.remove(
        userId,
        r.taxFormId,
        r.lineId,
        clearsReferences(expected),
        expected,
      );
      return r.lineId;
    }
  }
}

/**
 * How many rows one tax form write creates or changes, for the daily AI and
 * MCP write caps: a form created with its lines writes the form and each line,
 * every other tax form write one row.
 */
export function taxFormRowWrites(
  type: TaxFormActionType,
  row: BatchTaxFormRow,
): number {
  return type === "create_tax_form"
    ? 1 + (row as BatchTaxFormRow<CreateTaxFormDescriptor>).lines.length
    : 1;
}

/** The rows of a set of tax form writes (one type), summed. */
export function taxFormWrites(
  type: TaxFormActionType,
  rows: readonly BatchTaxFormRow[],
): number {
  return rows.reduce((sum, row) => sum + taxFormRowWrites(type, row), 0);
}
