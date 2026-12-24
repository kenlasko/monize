/**
 * ISIN (ISO 6166) checks for the security form. The server is the authority
 * (`backend/src/common/isin.util.ts`); both assert the same truth table, so the
 * form neither blocks a code the API would store nor submits one it refuses.
 */
const ISIN_SHAPE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

/** The one spelling an ISIN is stored and compared in: upper case, no spaces. */
export function normalizeIsin(value: string | null | undefined): string {
  return value?.replace(/\s+/g, '').toUpperCase() ?? '';
}

/** Whether a normalized value is an ISIN whose check digit is right (Luhn). */
export function isValidIsin(value: string): boolean {
  if (!ISIN_SHAPE.test(value)) return false;
  const digits = [...value].map((c) => parseInt(c, 36).toString()).join('');
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const n = Number(digit) * (index % 2 === 1 ? 2 : 1);
    return total + (n > 9 ? n - 9 : n);
  }, 0);
  return sum % 10 === 0;
}
