/**
 * Orders two known sort values: numbers by size, anything else as text,
 * case-insensitively and with embedded numbers compared by value ("Bill 2"
 * before "Bill 10"). An unknown value is the caller's to place; this never
 * sees one.
 */
export function compareKnown(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
}
