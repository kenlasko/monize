/**
 * The sign rule for a balance typed against a liability account (credit card,
 * loan, mortgage, line of credit), where the figure is stored signed like the
 * account balance: owed money is negative.
 *
 * A positive entry is negated. If the user only flipped the sign of the value
 * already there (same absolute value), their choice is kept. Shared by the
 * reconcile page and the statement dialog so both store the same figure.
 */
export function nextLiabilityEntry(
  previous: number | undefined,
  typed: number | undefined,
  isLiability: boolean,
): number | undefined {
  if (typed === undefined || typed === 0 || !isLiability) {
    // A typed "-0" parses to negative zero, and Intl formats -0 with a
    // leading minus -- an entered zero is stored as plain 0 either way.
    return typed === 0 ? 0 : typed;
  }

  const previousAbs = previous !== undefined ? Math.abs(previous) : 0;
  const isJustSignChange = previousAbs === Math.abs(typed) && previousAbs !== 0;
  if (isJustSignChange) return typed;

  return typed > 0 ? -typed : typed;
}
