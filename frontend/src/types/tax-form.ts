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
  /** Categories naming this form. */
  categoryCount: number;
  lines: TaxFormLine[];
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
