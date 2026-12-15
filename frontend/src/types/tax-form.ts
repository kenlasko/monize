/** A line of a tax form, as `GET /tax-forms` and `GET /tax-forms/:id/lines` answer it. */
export interface TaxFormLine {
  id: string;
  taxFormId: string;
  /** The form's own numbering, such as "10400" or "1a". */
  lineNumber: string | null;
  name: string;
  externalRef: string | null;
  createdAt: string;
  /** Categories naming this line. */
  categoryCount: number;
  /**
   * Retirement plan contribution kinds reporting on this line. Absent for an
   * acting delegate (plans are owner-only): unknown, never 0.
   */
  retirementKindCount?: number;
}

/** A tax form with its lines, as `GET /tax-forms` answers it. */
export interface TaxForm {
  id: string;
  name: string;
  description: string | null;
  /** Free text such as "CA", "US" or "DE". */
  jurisdiction: string | null;
  externalRef: string | null;
  createdAt: string;
  /** Categories naming this form or one of its lines. */
  categoryCount: number;
  /**
   * Retirement plan contribution kinds reporting on this form or one of its
   * lines. Absent for an acting delegate (plans are owner-only): unknown, never 0.
   */
  retirementKindCount?: number;
  lines: TaxFormLine[];
}

/**
 * What a form or line delete clears, as its confirmation showed it: the
 * categories and the retirement plan contribution kinds that lose it.
 * `retirementKinds` is absent when the list carried no count (an acting
 * delegate): unknown, so the delete expects none and the server refuses it if
 * any kind uses the form or line.
 */
export interface TaxFormDeleteCounts {
  categories: number;
  retirementKinds?: number;
}

/** What a form or line delete cleared; a delegate's answer has no kind count. */
export interface TaxFormDeleteResult {
  categoriesCleared: number;
  retirementKindsCleared?: number;
}

export interface TaxFormInput {
  name: string;
  description?: string | null;
  jurisdiction?: string | null;
  externalRef?: string | null;
}

export interface TaxFormLineInput {
  name: string;
  lineNumber?: string | null;
  externalRef?: string | null;
}
