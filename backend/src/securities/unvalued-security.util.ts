/**
 * The security types whose positions are in no valuation total
 * (`docs/specs/stock-options.md` section 3 decision 3 and SO-4,
 * INV-OPTION-005). An employee option grant (`EMPLOYEE_OPTION`) is tracked
 * by its own summary (`GET /securities/employee-options`) and never valued
 * into net worth, the portfolio, an allocation, an account's market value, a
 * report or an assistant's summary.
 *
 * Its rows (the four `OPTION_*` actions) move no shares, so a replay holds no
 * position in it; this is the second half of the rule, for a share-moving row
 * a file or an older release wrote on one. Every surface that values a
 * position skips it here, the way it skips a residue below the quantity
 * threshold: not counted, and not reported as unpriced either (the total is
 * complete without it).
 */
export const UNVALUED_SECURITY_TYPES: ReadonlySet<string> = new Set([
  "EMPLOYEE_OPTION",
]);

/** Whether a position in `security` stays out of every valuation total. */
export function isUnvaluedSecurity(
  security: { readonly securityType?: string | null } | null | undefined,
): boolean {
  return (
    !!security?.securityType &&
    UNVALUED_SECURITY_TYPES.has(security.securityType)
  );
}
