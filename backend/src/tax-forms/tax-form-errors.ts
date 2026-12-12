import { ConflictException, NotFoundException } from "@nestjs/common";
import { tr } from "../i18n/translate";

/** The case-insensitive unique index on a form's name. */
export const TAX_FORM_NAME_UNIQUE_INDEX = "uq_tax_forms_user_name";

/** The unique index on a form's line number and name, ignoring case. */
export const TAX_FORM_LINE_UNIQUE_INDEX = "uq_tax_form_lines_form_number_name";

export function taxFormNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr("errors.taxForms.notFound", `Tax form ${id} not found`, { id }),
  );
}

export function taxFormLineNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr("errors.taxForms.lineNotFound", `Tax form line ${id} not found`, {
      id,
    }),
  );
}

export function taxFormNameConflict(name: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.taxForms.nameConflict",
      `A tax form named "${name}" already exists`,
      { name },
    ),
  );
}

export function taxFormLineConflict(
  name: string,
  lineNumber: string | null,
): ConflictException {
  return new ConflictException(
    tr(
      "errors.taxForms.lineConflict",
      `This form already has a line "${name}" with line number "${lineNumber ?? ""}"`,
      { name, lineNumber: lineNumber ?? "" },
    ),
  );
}

export function taxFormInUse(count: number): ConflictException {
  return new ConflictException(
    tr(
      "errors.taxForms.inUse",
      `${count} categories use this tax form; delete with clearReferences=true to clear them`,
      { count },
    ),
  );
}

export function taxFormLineInUse(count: number): ConflictException {
  return new ConflictException(
    tr(
      "errors.taxForms.lineInUse",
      `${count} categories use this tax form line; delete with clearReferences=true to clear them`,
      { count },
    ),
  );
}
