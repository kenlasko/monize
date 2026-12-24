import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { isValidIsin, normalizeIsin } from '@/lib/isin';

/** The truth table the backend asserts too (`isin.util.spec.ts`). */
const cases = JSON.parse(
  readFileSync(
    join(__dirname, '..', '..', '..', 'backend', 'src', 'common', 'isin-cases.json'),
    'utf8',
  ),
) as { valid: string[]; invalid: string[] };

describe('ISIN rules, shared with the backend', () => {
  it.each(cases.valid)('accepts %s', (isin) => {
    expect(isValidIsin(isin)).toBe(true);
  });

  it.each(cases.invalid)('rejects %s', (isin) => {
    expect(isValidIsin(isin)).toBe(false);
  });

  it('compares in one spelling', () => {
    expect(normalizeIsin(' us03 7833 1005 ')).toBe('US0378331005');
    expect(normalizeIsin(null)).toBe('');
  });
});
