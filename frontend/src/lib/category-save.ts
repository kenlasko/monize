import { getErrorCode } from '@/lib/errors';

/** The stable code the backend sends with the unique-abbreviation refusal. */
export const CATEGORY_ABBREVIATION_TAKEN = 'CATEGORY_ABBREVIATION_TAKEN';

/**
 * Whether a failed category save was the unique-abbreviation refusal (CT-5),
 * matched on its error code rather than the translated message. The form
 * shows this refusal on its Abbreviation field, so a page must not also
 * toast it.
 */
export function isAbbreviationConflict(error: unknown): boolean {
  return getErrorCode(error) === CATEGORY_ABBREVIATION_TAKEN;
}

/** What a category update reports beyond the saved row. */
export interface CategorySaveResult {
  clearedValues?: { categoryId: string; name: string; field: 'budgetMark' | 'taxTreatment' | 'taxLineTreatment'; previous: string }[];
  taxAppliedToDescendants?: { changed: number; skippedCategoryIds: string[] };
}
