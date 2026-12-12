/**
 * The one order tax form lines are listed in, wherever they are listed: the
 * Tax Forms page, a form's lines, a joint account's reference data and the
 * Tax Summary's sections. Numbers sort as numbers ("2" before "10" before
 * "104"), case is ignored, and a line with no number goes last.
 */
const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

/** Text ascending, numbers in order ("2" before "10"). */
export function compareNumericText(a: string, b: string): number {
  return collator.compare(a, b);
}

/** Names ascending, numbers in order ("2" before "10"), `null` last. */
export function compareNullsLast(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return collator.compare(a, b);
}

/** Copies ascending with the default copy (`null`) first. */
export function compareNullsFirst(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return collator.compare(a, b);
}

/** Lines by number (numerically, a line with none last), then by name. */
export function compareTaxFormLines(
  a: { lineNumber: string | null; name: string },
  b: { lineNumber: string | null; name: string },
): number {
  return (
    compareNullsLast(a.lineNumber, b.lineNumber) ||
    collator.compare(a.name, b.name)
  );
}
