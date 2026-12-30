import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TERM_DEPOSIT_COMPOUNDINGS,
  TERM_DEPOSIT_DAY_COUNTS,
  TERM_DEPOSIT_PAYMENT_DAYS,
  TERM_DEPOSIT_PAYMENT_FREQUENCIES,
  isGicSecurityType,
} from './term-deposit';

const ENTITY = readFileSync(
  resolve(process.cwd(), '../backend/src/term-deposits/entities/term-deposit.entity.ts'),
  'utf8',
);

/** The string values of one exported enum in the backend entity. */
function backendEnum(name: string): string[] {
  const body = ENTITY.match(new RegExp(`export enum ${name} \\{([^}]*)\\}`))?.[1] ?? '';
  return [...body.matchAll(/=\s*"([^"]+)"/g)].map((match) => match[1]);
}

describe('term deposit choices', () => {
  it.each([
    ['TermDepositPaymentFrequency', TERM_DEPOSIT_PAYMENT_FREQUENCIES],
    ['TermDepositPaymentDay', TERM_DEPOSIT_PAYMENT_DAYS],
    ['TermDepositCompounding', TERM_DEPOSIT_COMPOUNDINGS],
    ['TermDepositDayCount', TERM_DEPOSIT_DAY_COUNTS],
  ])('%s offers exactly what the server stores', (name, values) => {
    expect([...values]).toEqual(backendEnum(name));
    expect(values.length).toBeGreaterThan(0);
  });

  it('only a GIC carries terms', () => {
    expect(isGicSecurityType('GIC')).toBe(true);
    expect(['BOND', 'OTHER', '', null, undefined].some(isGicSecurityType)).toBe(false);
  });
});
