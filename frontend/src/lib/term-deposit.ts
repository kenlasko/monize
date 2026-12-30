/**
 * The choices a GIC or term deposit's contract terms are made of
 * (docs/specs/term-deposits.md, section 4). The backend's enums in
 * `backend/src/term-deposits/entities/term-deposit.entity.ts` are the source;
 * `term-deposit.test.ts` holds the two equal.
 */
export const TERM_DEPOSIT_PAYMENT_FREQUENCIES = [
  'MONTHLY',
  'QUARTERLY',
  'SEMI_ANNUAL',
  'ANNUAL',
  'AT_MATURITY',
] as const;

export const TERM_DEPOSIT_PAYMENT_DAYS = ['ISSUE_DAY', 'MONTH_END'] as const;

export const TERM_DEPOSIT_COMPOUNDINGS = [
  'NONE',
  'MONTHLY',
  'QUARTERLY',
  'SEMI_ANNUAL',
  'ANNUAL',
] as const;

export const TERM_DEPOSIT_DAY_COUNTS = [
  'ACTUAL_365_366',
  'ACTUAL_365',
  'ACTUAL_360',
  'THIRTY_360',
] as const;

export type TermDepositPaymentFrequency = (typeof TERM_DEPOSIT_PAYMENT_FREQUENCIES)[number];
export type TermDepositPaymentDay = (typeof TERM_DEPOSIT_PAYMENT_DAYS)[number];
export type TermDepositCompounding = (typeof TERM_DEPOSIT_COMPOUNDINGS)[number];
export type TermDepositDayCount = (typeof TERM_DEPOSIT_DAY_COUNTS)[number];

/**
 * The method assumed where a term's day count is null (docs/specs/term-deposits.md,
 * section 5.2). Shown as an assumption, never saved for the person.
 */
export const ASSUMED_TERM_DEPOSIT_DAY_COUNT: TermDepositDayCount = 'ACTUAL_365_366';

/** The security type that carries contract terms. */
export function isGicSecurityType(type: string | null | undefined): boolean {
  return type === 'GIC';
}
