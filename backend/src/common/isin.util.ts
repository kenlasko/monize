/**
 * ISIN (ISO 6166) helpers: two country letters, nine alphanumerics and a check
 * digit. Written once per layer; the frontend's twin is `lib/isin.ts`, and both
 * assert the same truth table (`common/isin-cases.json`).
 */
const ISIN_SHAPE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

/**
 * The one spelling an ISIN is stored and compared in: upper case, without the
 * spaces a statement prints it with. `null` for a blank, which clears the field.
 */
export function normalizeIsin(value: string | null | undefined): string | null {
  return value?.replace(/\s+/g, "").toUpperCase() || null;
}

/** Whether a normalized value has the shape of an ISIN, whatever its check digit. */
export function isIsinShaped(value: string): boolean {
  return ISIN_SHAPE.test(value);
}

/**
 * Whether a normalized value is an ISIN with a correct check digit: each letter
 * is written as its number (A = 10 ... Z = 35) and the resulting digits pass the
 * Luhn test, so a mistyped or transposed character is caught.
 */
export function isValidIsin(value: string): boolean {
  if (!isIsinShaped(value)) return false;
  const digits = [...value].map((c) => parseInt(c, 36).toString()).join("");
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const n = Number(digit) * (index % 2 === 1 ? 2 : 1);
    return total + (n > 9 ? n - 9 : n);
  }, 0);
  return sum % 10 === 0;
}

/**
 * The ISIN a provider reported, or `null` when what it sent is not one. A wrong
 * code from outside is worth less than none: it would be stored as a fact.
 */
export function providerIsin(value: string | null | undefined): string | null {
  const isin = normalizeIsin(value);
  return isin && isValidIsin(isin) ? isin : null;
}
