import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import {
  ASSET_CLASS_LABELS,
  isGicSecurityType,
} from "../securities/security-enums";
import {
  TermDeposit,
  TermDepositPaymentFrequency,
} from "./entities/term-deposit.entity";

/**
 * The rules a write of contract terms is held to before anything is stored
 * (`docs/specs/term-deposits.md` section 4). Nothing here reads the database;
 * the checks that need another row are in `TermDepositsService`.
 */

/** The terms a deposit held as a security carries. */
export type SecurityTermDepositTerms = Pick<
  TermDeposit,
  | "previousId"
  | "contractNumber"
  | "annualRate"
  | "issueDate"
  | "maturityDate"
  | "paymentFrequency"
  | "paymentDay"
  | "compounding"
  | "dayCount"
>;

/** The terms as a request states them: absent leaves, null or blank clears. */
export type TermDepositInput = {
  [K in keyof SecurityTermDepositTerms]?: SecurityTermDepositTerms[K] | "";
};

export const NO_TERM_DEPOSIT_TERMS: Readonly<SecurityTermDepositTerms> = {
  previousId: null,
  contractNumber: null,
  annualRate: null,
  issueDate: null,
  maturityDate: null,
  paymentFrequency: null,
  paymentDay: null,
  compounding: null,
  dayCount: null,
};

export const TERM_DEPOSIT_TERM_KEYS = Object.keys(
  NO_TERM_DEPOSIT_TERMS,
) as readonly (keyof SecurityTermDepositTerms)[];

/** Only the terms of a row, a snapshot or a request already resolved. */
export function termDepositTermsOf(
  row: Readonly<Partial<SecurityTermDepositTerms>>,
): SecurityTermDepositTerms {
  return Object.fromEntries(
    TERM_DEPOSIT_TERM_KEYS.map((key) => [key, row[key] ?? null]),
  ) as unknown as SecurityTermDepositTerms;
}

export function sameTermDepositTerms(
  a: Readonly<SecurityTermDepositTerms>,
  b: Readonly<SecurityTermDepositTerms>,
): boolean {
  return TERM_DEPOSIT_TERM_KEYS.every(
    (key) => (a[key] ?? null) === (b[key] ?? null),
  );
}

export function hasTermDepositTerms(
  terms: Readonly<SecurityTermDepositTerms>,
): boolean {
  return !sameTermDepositTerms(terms, NO_TERM_DEPOSIT_TERMS);
}

/** One spelling per value, so a term resent as it was is not a change. */
function normalized(
  key: keyof SecurityTermDepositTerms,
  value: unknown,
): unknown {
  if (typeof value !== "string") return value ?? null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return key === "previousId" ? trimmed.toLowerCase() : trimmed;
}

/** `stored` with the terms the request states written over it. */
export function mergeTermDepositTerms(
  input: Readonly<TermDepositInput>,
  stored: Readonly<SecurityTermDepositTerms> = NO_TERM_DEPOSIT_TERMS,
): SecurityTermDepositTerms {
  return Object.fromEntries(
    TERM_DEPOSIT_TERM_KEYS.map((key) => [
      key,
      input[key] === undefined ? stored[key] : normalized(key, input[key]),
    ]),
  ) as unknown as SecurityTermDepositTerms;
}

/**
 * Refuse terms on a security that is not a GIC. A form resends every field, so
 * a term equal to the stored one is not a new decision: a type change away from
 * GIC that resends the terms goes through, and the terms go with the type.
 */
export function assertTypeTakesTermDeposit(
  securityType: string | null | undefined,
  input: Readonly<TermDepositInput> | null | undefined,
  stored: Readonly<SecurityTermDepositTerms> = NO_TERM_DEPOSIT_TERMS,
): void {
  if (!input || isGicSecurityType(securityType)) return;
  const next = mergeTermDepositTerms(input, stored);
  const added = TERM_DEPOSIT_TERM_KEYS.some(
    (key) => next[key] !== null && next[key] !== stored[key],
  );
  if (!added) return;
  throw new BadRequestException(
    tr(
      "errors.termDeposits.needsGicType",
      "GIC terms can only be set on a security of type GIC.",
    ),
  );
}

/**
 * Refuse terms that contradict each other, judged on the terms as they will be
 * stored, so a request naming one date is held against the stored other one.
 * A missing term contradicts nothing. Compounding beside a periodic payment is
 * a real contract and is stored as stated; it only yields no figures.
 */
export function assertTermDepositTerms(
  terms: Readonly<SecurityTermDepositTerms>,
): void {
  const { issueDate, maturityDate, paymentFrequency, paymentDay } = terms;
  if (issueDate && maturityDate && maturityDate <= issueDate) {
    throw new BadRequestException(
      tr(
        "errors.termDeposits.maturityNotAfterIssue",
        "The maturity date must be after the issue date.",
      ),
    );
  }
  if (
    paymentDay &&
    paymentFrequency === TermDepositPaymentFrequency.AT_MATURITY
  ) {
    throw new BadRequestException(
      tr(
        "errors.termDeposits.paymentDayAtMaturity",
        "A payment day applies only when interest is paid during the term. Clear the payment day, or choose how often interest is paid.",
      ),
    );
  }
}

/**
 * The asset class a new GIC starts with, or null while either date is unknown:
 * Cash for a term of one year or less, Fixed Income beyond.
 */
export function defaultTermDepositAllocation(
  terms: Readonly<SecurityTermDepositTerms>,
): { name: string; weight: number }[] | null {
  const { issueDate, maturityDate } = terms;
  if (!issueDate || !maturityDate) return null;
  // Compared as text: after February 29 the anniversary reads "02-29" in a year
  // without one, which sorts after February 28 and before March 1, as wanted.
  const anniversary = `${String(Number(issueDate.slice(0, 4)) + 1).padStart(4, "0")}${issueDate.slice(4)}`;
  const assetClass = maturityDate <= anniversary ? "cash" : "fixedIncome";
  return [{ name: ASSET_CLASS_LABELS[assetClass], weight: 1 }];
}
