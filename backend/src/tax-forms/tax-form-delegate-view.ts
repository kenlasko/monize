import type {
  TaxFormLineWithCount,
  TaxFormWithLines,
} from "./tax-forms.service";

/** A line as an acting delegate's list answers it: no retirement kind count. */
export type DelegateTaxFormLine = Omit<
  TaxFormLineWithCount,
  "retirementKindCount"
>;

/** A form as an acting delegate's list answers it: no retirement kind counts. */
export type DelegateTaxFormWithLines = Omit<
  TaxFormWithLines,
  "retirementKindCount" | "lines"
> & { lines: DelegateTaxFormLine[] };

/**
 * A line without its retirement plan kind count. Plans are owner-only
 * (docs/specs/retirement-accounts.md decision 13), so a delegate does not
 * learn how many of the owner's kinds report on a line; the client reads the
 * absent count as unknown, never as 0.
 */
export function lineForDelegate(
  line: TaxFormLineWithCount,
): DelegateTaxFormLine {
  const { retirementKindCount: _hidden, ...rest } = line;
  return rest;
}

/** A form, and each of its lines, without the retirement plan kind counts. */
export function formForDelegate(
  form: TaxFormWithLines,
): DelegateTaxFormWithLines {
  const { retirementKindCount: _hidden, lines, ...rest } = form;
  return { ...rest, lines: lines.map(lineForDelegate) };
}
