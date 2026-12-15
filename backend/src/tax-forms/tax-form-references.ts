import { EntityManager } from "typeorm";
import { delegateDeleteUsedByRetirementPlans } from "../retirement-plans/retirement-plan-delegate-deletes";
import {
  taxFormReferencesChanged,
  taxFormRetirementKindsChanged,
} from "./tax-form-errors";

/** The column a form's or a line's references name it by. */
export type TaxFormReferenceColumn = "tax_form_id" | "tax_form_line_id";

/**
 * What deleting a form or line clears: the categories whose
 * `category_tax_lines` name it (counted once however many of their links do,
 * issue #3016) and the retirement plan contribution kinds reporting on it
 * (`retirement_plan_kinds`, docs/specs/retirement-accounts.md section 6.4).
 * A form's count includes those naming one of its lines, since a line's
 * reference carries its form too.
 */
export interface TaxFormReferenceCounts {
  categories: number;
  retirementKinds: number;
}

export const NO_TAX_FORM_REFERENCES: TaxFormReferenceCounts = {
  categories: 0,
  retirementKinds: 0,
};

/** The categories and retirement plan kinds naming one form or line. */
export async function countTaxFormReferences(
  m: EntityManager,
  userId: string,
  column: TaxFormReferenceColumn,
  id: string,
): Promise<TaxFormReferenceCounts> {
  const [row] =
    ((await m.query(
      `SELECT
         (SELECT COUNT(DISTINCT category_id)::int FROM category_tax_lines
           WHERE user_id = $1 AND ${column} = $2) AS categories,
         (SELECT COUNT(*)::int FROM retirement_plan_kinds
           WHERE user_id = $1 AND ${column} = $2) AS kinds`,
      [userId, id],
    )) as { categories: number; kinds: number }[] | undefined) ?? [];
  return {
    categories: Number(row?.categories ?? 0),
    retirementKinds: Number(row?.kinds ?? 0),
  };
}

/**
 * The same counts for every form or line of the user (only those of
 * `formId` when given) that anything names, in one query; a form or line
 * nothing names is absent.
 */
export async function countTaxFormReferencesBy(
  m: EntityManager,
  userId: string,
  column: TaxFormReferenceColumn,
  formId?: string,
): Promise<Map<string, TaxFormReferenceCounts>> {
  const ofForm = formId ? "AND tax_form_id = $2" : "";
  const rows: { id: string; categories: number; kinds: number }[] =
    (await m.query(
      `SELECT id, SUM(categories)::int AS categories, SUM(kinds)::int AS kinds
         FROM (
           SELECT ${column} AS id, COUNT(DISTINCT category_id) AS categories,
                  0 AS kinds
             FROM category_tax_lines
            WHERE user_id = $1 AND ${column} IS NOT NULL ${ofForm}
            GROUP BY ${column}
           UNION ALL
           SELECT ${column} AS id, 0 AS categories, COUNT(*) AS kinds
             FROM retirement_plan_kinds
            WHERE user_id = $1 AND ${column} IS NOT NULL ${ofForm}
            GROUP BY ${column}
         ) counts
        GROUP BY id`,
      formId ? [userId, formId] : [userId],
    )) ?? [];
  return new Map(
    rows.map((r) => [
      r.id,
      { categories: Number(r.categories), retirementKinds: Number(r.kinds) },
    ]),
  );
}

/**
 * The counts a confirmation showed: a deletion that would clear more of
 * either is refused before anything is deleted. Absent means the caller
 * showed none, so only `clearReferences` decides.
 */
export interface TaxFormDeleteExpectation {
  expectedCategories?: number;
  expectedRetirementKinds?: number;
}

/**
 * What a form or line delete cleared. `retirementKindsCleared` is the
 * owner's only: a delegate cannot see retirement plans, and its delete is
 * refused while any kind names the form or line, so its answer omits it.
 */
export interface TaxFormDeleteResult {
  categoriesCleared: number;
  retirementKindsCleared?: number;
}

/**
 * The refusals a form or line delete makes, in order, before it deletes: a
 * delegate's delete of what a retirement plan kind names (403, with no count:
 * plans are owner-only, docs/specs/retirement-accounts.md decision 13), then
 * anything naming it without `clearReferences` (`inUse`), then more
 * categories, then more retirement plan kinds, than the confirmation showed.
 */
export function refuseTaxFormDelete(
  counts: TaxFormReferenceCounts,
  clearReferences: boolean,
  expected: TaxFormDeleteExpectation,
  inUse: (categories: number, retirementKinds: number) => Error,
  byDelegate = false,
): void {
  const { categories, retirementKinds } = counts;
  if (byDelegate && retirementKinds > 0) {
    throw delegateDeleteUsedByRetirementPlans();
  }
  if ((categories > 0 || retirementKinds > 0) && !clearReferences) {
    throw inUse(categories, retirementKinds);
  }
  const { expectedCategories, expectedRetirementKinds } = expected;
  if (expectedCategories !== undefined && categories > expectedCategories) {
    throw taxFormReferencesChanged(categories, expectedCategories);
  }
  if (
    expectedRetirementKinds !== undefined &&
    retirementKinds > expectedRetirementKinds
  ) {
    throw taxFormRetirementKindsChanged(
      retirementKinds,
      expectedRetirementKinds,
    );
  }
}

/** What a delete answers: the kind count is the owner's only. */
export function deleteResult(
  counts: TaxFormReferenceCounts,
  byDelegate: boolean,
): TaxFormDeleteResult {
  return byDelegate
    ? { categoriesCleared: counts.categories }
    : {
        categoriesCleared: counts.categories,
        retirementKindsCleared: counts.retirementKinds,
      };
}
