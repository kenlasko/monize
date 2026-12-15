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

/**
 * A form delete without `clearReferences` while categories or retirement plan
 * contribution kinds name the form or one of its lines. The kinds are named
 * only when there are some, so the categories-only message is unchanged.
 */
export function taxFormInUse(
  count: number,
  retirementKinds = 0,
): ConflictException {
  if (retirementKinds === 0) {
    return new ConflictException(
      tr(
        "errors.taxForms.inUse",
        `${count} categories use this tax form; delete with clearReferences=true to clear them`,
        { count },
      ),
    );
  }
  return new ConflictException(
    tr(
      "errors.taxForms.inUseWithRetirementKinds",
      `${count} categories and ${retirementKinds} retirement plan contribution kinds use this tax form; delete with clearReferences=true to clear them`,
      { count, kinds: retirementKinds },
    ),
  );
}

/**
 * A deletion confirmed from a card (`manage_tax_forms`) that counted fewer
 * categories than use the form or line now: the person approved clearing
 * `expected`, not `count`.
 */
export function taxFormReferencesChanged(
  count: number,
  expected: number,
): ConflictException {
  return new ConflictException(
    tr(
      "errors.taxForms.referencesChanged",
      `${count} categories use this now, not the ${expected} the confirmation showed; nothing was deleted. Ask again to see the current count.`,
      { count, expected },
    ),
  );
}

/** A line delete without `clearReferences` while something names the line. */
export function taxFormLineInUse(
  count: number,
  retirementKinds = 0,
): ConflictException {
  if (retirementKinds === 0) {
    return new ConflictException(
      tr(
        "errors.taxForms.lineInUse",
        `${count} categories use this tax form line; delete with clearReferences=true to clear them`,
        { count },
      ),
    );
  }
  return new ConflictException(
    tr(
      "errors.taxForms.lineInUseWithRetirementKinds",
      `${count} categories and ${retirementKinds} retirement plan contribution kinds use this tax form line; delete with clearReferences=true to clear them`,
      { count, kinds: retirementKinds },
    ),
  );
}

/**
 * A deletion confirmed with a count of retirement plan contribution kinds
 * (`expectedRetirementKinds`) lower than the kinds naming the form or line
 * now: the person approved clearing `expected`, not `count`.
 */
export function taxFormRetirementKindsChanged(
  count: number,
  expected: number,
): ConflictException {
  return new ConflictException(
    tr(
      "errors.taxForms.retirementKindsChanged",
      `${count} retirement plan contribution kinds use this now, not the ${expected} the confirmation showed; nothing was deleted. Ask again to see the current count.`,
      { count, expected },
    ),
  );
}
