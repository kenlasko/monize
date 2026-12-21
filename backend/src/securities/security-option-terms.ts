import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import type { OptionRight, OptionTaxKind } from "./entities/security.entity";

/**
 * The option terms a security carries (`docs/specs/stock-options.md` section
 * 6.1), and the rules a write is held to before anything is stored.
 *
 * A traded option (`OPTION`) or an employee option grant (`EMPLOYEE_OPTION`)
 * names the stock it is on, call or put, strike, expiry and contract size; a
 * grant also names its grant date and tax kind. Every term is null on any
 * other type, which the CHECKs of migration
 * `20261220193028_security_option_fields.sql` hold at the database; this file
 * refuses the request first, with a message, and clears what a type change
 * leaves behind.
 */

/** The security types that carry option terms. */
export const OPTION_SECURITY_TYPES: readonly string[] = [
  "OPTION",
  "EMPLOYEE_OPTION",
];

export const OPTION_RIGHTS: readonly OptionRight[] = ["CALL", "PUT"];
export const OPTION_TAX_KINDS: readonly OptionTaxKind[] = ["NSO", "ISO"];

/** The largest contract size `chk_securities_contract_size` admits. */
export const MAX_CONTRACT_SIZE = 10000;

/**
 * The largest strike a request may state, inside `strike_price`'s
 * NUMERIC(24,10). The DTO holds it on the REST path; `resolveOptionTerms`
 * holds it for the assistant and MCP, whose schemas carry no maximum.
 */
export const MAX_STRIKE_PRICE = 999_999_999_999;

/** Units per contract when none is given: an exchange contract is 100. */
const DEFAULT_CONTRACT_SIZE: Readonly<Record<string, number>> = {
  OPTION: 100,
  EMPLOYEE_OPTION: 1,
};

/** Every option term, as stored. */
export interface OptionTerms {
  underlyingSecurityId: string | null;
  optionRight: OptionRight | null;
  strikePrice: number | null;
  expirationDate: string | null;
  contractSize: number | null;
  grantDate: string | null;
  optionTaxKind: OptionTaxKind | null;
}

/** The terms a write states, with no empty strings: absent leaves, null clears. */
export type StatedOptionTerms = Partial<OptionTerms>;

/** The terms as a request may state them: absent leaves, null clears. */
export type OptionTermsInput = {
  [K in keyof OptionTerms]?: OptionTerms[K] | "";
};

const TERM_KEYS: readonly (keyof OptionTerms)[] = [
  "underlyingSecurityId",
  "optionRight",
  "strikePrice",
  "expirationDate",
  "contractSize",
  "grantDate",
  "optionTaxKind",
];

/** The terms only an employee option carries. */
const GRANT_TERM_KEYS: readonly (keyof OptionTerms)[] = [
  "grantDate",
  "optionTaxKind",
];

export const NO_OPTION_TERMS: Readonly<OptionTerms> = {
  underlyingSecurityId: null,
  optionRight: null,
  strikePrice: null,
  expirationDate: null,
  contractSize: null,
  grantDate: null,
  optionTaxKind: null,
};

export function isOptionSecurityType(
  securityType: string | null | undefined,
): boolean {
  return !!securityType && OPTION_SECURITY_TYPES.includes(securityType);
}

/** The value a request states for `key`: `undefined` when absent, "" read as null. */
function stated<K extends keyof OptionTerms>(
  input: OptionTermsInput,
  key: K,
): OptionTerms[K] | undefined {
  const value = input[key];
  if (value === undefined) return undefined;
  if (value === "" || value === null) return null;
  return value as OptionTerms[K];
}

/** Two stored values are the same term: numbers by value, the rest exactly. */
function sameTerm(
  key: keyof OptionTerms,
  a: OptionTerms[keyof OptionTerms],
  b: OptionTerms[keyof OptionTerms],
): boolean {
  if (a === null || b === null) return a === b;
  if (key === "strikePrice" || key === "contractSize") {
    return Number(a) === Number(b);
  }
  if (key === "underlyingSecurityId") {
    return String(a).toLowerCase() === String(b).toLowerCase();
  }
  return a === b;
}

/** The result of resolving a write's terms against the row it changes. */
export interface ResolvedOptionTerms {
  terms: OptionTerms;
  /**
   * The underlying the write sets that the stored row did not have: the one
   * the caller must check (owned, not itself an option) before writing.
   * `null` when the underlying is unchanged or cleared.
   */
  newUnderlyingId: string | null;
}

/**
 * The option terms a security will hold after a write, or a refusal.
 *
 * `stored` is the row before the write (`NO_OPTION_TERMS` on a create) and
 * `storedType` its type (null on a create). A change is a value difference: a
 * term the request resends unchanged is not a new decision, so a form that
 * resends every field can still change the type away from an option, and the
 * terms it resends are cleared with the rest. A term that differs from the
 * stored value is refused on a type that cannot carry it.
 *
 * Defaults (spec 6.1): on a create, or on an update whose type becomes an
 * option type, an absent contract size is 100 for `OPTION` and 1 for
 * `EMPLOYEE_OPTION`, and an absent tax kind on an `EMPLOYEE_OPTION` is NSO.
 */
export function resolveOptionTerms(
  securityType: string | null | undefined,
  input: OptionTermsInput,
  stored: Readonly<OptionTerms> = NO_OPTION_TERMS,
  storedType: string | null = null,
): ResolvedOptionTerms {
  const type = securityType ?? null;
  const isOption = isOptionSecurityType(type);
  const isEmployee = type === "EMPLOYEE_OPTION";

  const next: OptionTerms = { ...stored };
  for (const key of TERM_KEYS) {
    const value = stated(input, key);
    if (value === undefined) continue;
    const changed = !sameTerm(key, value, stored[key]);
    if (changed && value !== null) {
      if (!isOption) refuseOnType(key, type);
      if (!isEmployee && GRANT_TERM_KEYS.includes(key)) refuseOnType(key, type);
      if (key === "strikePrice") refuseStrikeOutOfRange(Number(value));
    }
    (next as unknown as Record<string, unknown>)[key] =
      key === "underlyingSecurityId" && typeof value === "string"
        ? value.toLowerCase()
        : value;
  }

  if (!isOption) {
    return { terms: { ...NO_OPTION_TERMS }, newUnderlyingId: null };
  }
  if (!isEmployee) {
    next.grantDate = null;
    next.optionTaxKind = null;
  }

  const becameOption = storedType !== type;
  if (becameOption && next.contractSize === null) {
    next.contractSize = DEFAULT_CONTRACT_SIZE[type as string];
  }
  if (becameOption && isEmployee && next.optionTaxKind === null) {
    next.optionTaxKind = "NSO";
  }

  const newUnderlyingId =
    next.underlyingSecurityId !== null &&
    !sameTerm(
      "underlyingSecurityId",
      next.underlyingSecurityId,
      stored.underlyingSecurityId,
    )
      ? next.underlyingSecurityId
      : null;
  return { terms: next, newUnderlyingId };
}

function refuseOnType(key: keyof OptionTerms, type: string | null): never {
  if (GRANT_TERM_KEYS.includes(key)) {
    throw new BadRequestException(
      tr(
        "errors.securities.grantTermNeedsEmployeeOption",
        `${key} can only be set on an employee stock option (security type EMPLOYEE_OPTION).`,
        { field: key },
      ),
    );
  }
  throw new BadRequestException(
    tr(
      "errors.securities.optionTermNeedsOptionType",
      `${key} can only be set on an option (security type OPTION or EMPLOYEE_OPTION), not on ${type ?? "a security with no type"}.`,
      { field: key, securityType: type ?? "-" },
    ),
  );
}

function refuseStrikeOutOfRange(strike: number): void {
  if (Number.isFinite(strike) && strike > 0 && strike <= MAX_STRIKE_PRICE) {
    return;
  }
  throw new BadRequestException(
    tr(
      "errors.securities.strikePriceOutOfRange",
      `The strike price must be above 0 and at most ${MAX_STRIKE_PRICE}.`,
      { max: MAX_STRIKE_PRICE },
    ),
  );
}

/**
 * The stored option terms of an entity-shaped row; a NUMERIC read raw (a
 * string) is a number here.
 */
export function optionTermsOf(row: {
  [K in keyof OptionTerms]?: OptionTerms[K] | string;
}): OptionTerms {
  return {
    underlyingSecurityId: (row.underlyingSecurityId as string | null) ?? null,
    optionRight: (row.optionRight as OptionRight | null) ?? null,
    strikePrice:
      (row.strikePrice ?? null) === null ? null : Number(row.strikePrice),
    expirationDate: (row.expirationDate as string | null) ?? null,
    contractSize:
      (row.contractSize ?? null) === null ? null : Number(row.contractSize),
    grantDate: (row.grantDate as string | null) ?? null,
    optionTaxKind: (row.optionTaxKind as OptionTaxKind | null) ?? null,
  };
}

/**
 * Refuse an underlying the option cannot name, inside the write's own
 * transaction and before it: one of the caller's securities (the composite
 * foreign key `fk_securities_underlying_owner` holds the same at the
 * database), not the option itself, and not itself an option. `optionId` is
 * null on a create.
 */
export async function assertUnderlyingSecurity(
  m: EntityManager,
  userId: string,
  optionId: string | null,
  underlyingId: string,
): Promise<void> {
  if (optionId !== null && underlyingId === optionId.toLowerCase()) {
    throw new BadRequestException(
      tr(
        "errors.securities.underlyingIsSelf",
        "An option cannot be its own underlying security.",
      ),
    );
  }
  const rows: Array<{ security_type: string | null; symbol: string }> =
    await m.query(
      `SELECT security_type, symbol FROM securities
        WHERE id = $1 AND user_id = $2`,
      [underlyingId, userId],
    );
  if (rows.length === 0) {
    throw new BadRequestException(
      tr(
        "errors.securities.underlyingNotFound",
        `Underlying security ${underlyingId} not found`,
        { securityId: underlyingId },
      ),
    );
  }
  if (isOptionSecurityType(rows[0].security_type)) {
    throw new BadRequestException(
      tr(
        "errors.securities.underlyingIsOption",
        `${rows[0].symbol} is an option itself, so it cannot be an option's underlying security.`,
        { symbol: rows[0].symbol },
      ),
    );
  }
}

/**
 * Refuse a type change that makes a security an option while other options
 * name it as their underlying: an underlying is never itself an option.
 */
export async function assertNotAnUnderlying(
  m: EntityManager,
  userId: string,
  securityId: string,
): Promise<void> {
  const rows: Array<{ symbol: string }> = await m.query(
    `SELECT symbol FROM securities
      WHERE underlying_security_id = $1 AND user_id = $2
      ORDER BY symbol
      LIMIT 1`,
    [securityId, userId],
  );
  if (rows.length > 0) {
    throw new BadRequestException(
      tr(
        "errors.securities.underlyingCannotBecomeOption",
        `This security is the underlying of the option ${rows[0].symbol}, so it cannot become an option itself.`,
        { symbol: rows[0].symbol },
      ),
    );
  }
}

/** What an exercised option's stock legs were written from. */
export interface ExercisedOptionShape {
  securityType: string | null;
  currencyCode: string;
  underlyingSecurityId: string | null;
  optionRight: OptionRight | null;
  strikePrice: number | null;
  optionTaxKind: OptionTaxKind | null;
}

/**
 * Per option type, the terms its exercises were written from, and the rows
 * that hold them: a traded option's EXERCISE and ASSIGNMENT (VOID included:
 * its legs are re-derived with the rest and count again once un-voided), and
 * an employee option's exercise groups (an OPTION_EXERCISE with a BUY, SELL
 * or MISC_EXPENSE leg linked to it; a record-only exercise wrote no stock).
 */
const EXERCISED_TERMS: Readonly<
  Record<
    string,
    { fields: readonly (keyof ExercisedOptionShape)[]; exercisesSql: string }
  >
> = {
  OPTION: {
    fields: [
      "securityType",
      "currencyCode",
      "underlyingSecurityId",
      "optionRight",
      "strikePrice",
    ],
    // includes VOID: what a row is does not depend on its status.
    exercisesSql: `SELECT 1 AS n FROM investment_transactions
      WHERE security_id = $1 AND user_id = $2
        AND action IN ('EXERCISE', 'ASSIGNMENT')
      LIMIT 1`,
  },
  EMPLOYEE_OPTION: {
    fields: [
      "securityType",
      "currencyCode",
      "underlyingSecurityId",
      "strikePrice",
      "optionTaxKind",
    ],
    // includes VOID: what a row is does not depend on its status.
    exercisesSql: `SELECT 1 AS n FROM investment_transactions ex
      WHERE ex.security_id = $1 AND ex.user_id = $2
        AND ex.action = 'OPTION_EXERCISE'
        AND EXISTS (
          SELECT 1 FROM investment_transactions leg
           WHERE leg.linked_transaction_id = ex.id AND leg.user_id = $2
             AND leg.action IN ('BUY', 'SELL', 'MISC_EXPENSE'))
      LIMIT 1`,
  },
};

/**
 * Refuse a change to what an option's exercises were written from while any
 * of them stands. A traded option's stock legs carry the strike and sit on
 * the underlying, and every holdings rebuild re-derives their
 * `basis_adjustment` from the option's type, right and currency (SO-6,
 * INV-OPTION-004). An employee exercise's BUY stores the spread its grant's
 * tax kind decided, at the strike, on the company stock, and nothing
 * re-derives it. Either way a changed term would leave the shares' cost
 * basis disagreeing with the option, or blank it. Runs inside the update's
 * transaction, under the security's row lock, before the write.
 */
export async function assertExercisedTermsUnchanged(
  m: EntityManager,
  userId: string,
  securityId: string,
  before: ExercisedOptionShape,
  after: ExercisedOptionShape,
): Promise<void> {
  const rule = before.securityType
    ? EXERCISED_TERMS[before.securityType]
    : undefined;
  if (!rule) return;
  const changed = rule.fields.find(
    (key) => (before[key] ?? null) !== (after[key] ?? null),
  );
  if (!changed) return;
  const rows: Array<{ n: number }> = await m.query(rule.exercisesSql, [
    securityId,
    userId,
  ]);
  if (rows.length === 0) return;
  throw new BadRequestException(
    tr(
      "errors.securities.exercisedOptionTermsFixed",
      `${changed} cannot change on an option that has been exercised or assigned, because its stock trades were written from it. Delete the exercises and assignments, change the option, and record them again.`,
      { field: changed },
    ),
  );
}

/**
 * Refuse a currency change on a stock that holds the stock leg of an
 * EXERCISE or ASSIGNMENT (a BUY or SELL linked to one, VOID included). Every
 * holdings rebuild re-derives that leg's `basis_adjustment` from its option
 * in the option's currency (SO-6, INV-OPTION-004), and stores unknown when
 * the two currencies differ, so a changed stock currency would blank the
 * shares' cost basis. Runs inside the update's transaction, under the
 * security's row lock, before the write.
 */
export async function assertExerciseStockCurrencyUnchanged(
  m: EntityManager,
  userId: string,
  securityId: string,
  beforeCurrency: string,
  afterCurrency: string,
): Promise<void> {
  if (beforeCurrency === afterCurrency) return;
  // includes VOID: what a row is does not depend on its status.
  const rows: Array<{ n: number }> = await m.query(
    `SELECT 1 AS n FROM investment_transactions leg
       JOIN investment_transactions ex
         ON ex.id = leg.linked_transaction_id AND ex.user_id = leg.user_id
      WHERE leg.security_id = $1 AND leg.user_id = $2
        AND leg.action IN ('BUY', 'SELL')
        AND ex.action IN ('EXERCISE', 'ASSIGNMENT')
      LIMIT 1`,
    [securityId, userId],
  );
  if (rows.length === 0) return;
  throw new BadRequestException(
    tr(
      "errors.securities.exerciseStockCurrencyFixed",
      "The currency of this security cannot change while it holds the stock trade of an option exercise or assignment, because that trade's cost basis is carried over from the option in its currency. Delete the exercises and assignments, change the currency, and record them again.",
    ),
  );
}

/**
 * Refuse a type change away from `OPTION` while the security has an
 * `EXPIRATION` row (VOID included: what a row is does not depend on its
 * status), as `assertRetypeKeepsOptionEvents` refuses the employee option's
 * retype: only an `OPTION` takes an expiry (spec 6.2, section 7.1), so the
 * row would be left on a security that cannot carry it. Runs inside the
 * update's transaction, under the security's row lock, before the write.
 */
export async function assertRetypeKeepsExpirations(
  m: EntityManager,
  userId: string,
  security: { readonly id: string; readonly symbol: string },
  fromType: string | null,
  toType: string | null,
): Promise<void> {
  if (fromType !== "OPTION" || toType === "OPTION") return;
  // includes VOID: what a row is does not depend on its status.
  const rows: Array<{ n: number }> = await m.query(
    `SELECT 1 AS n FROM investment_transactions
      WHERE security_id = $1 AND user_id = $2
        AND action = 'EXPIRATION'
      LIMIT 1`,
    [security.id, userId],
  );
  if (rows.length === 0) return;
  throw new BadRequestException(
    tr(
      "errors.securities.expiredOptionTypeFixed",
      `${security.symbol} has an expiry recorded, and only an option expires. Delete the expiry before changing the security's type.`,
      { symbol: security.symbol },
    ),
  );
}

/**
 * Option terms as the AI assistant's and MCP's `manage_securities` state
 * them: the underlying by ticker or name, the rest as the API takes them.
 */
export interface OptionToolTerms {
  underlying?: string | null;
  optionRight?: OptionRight | null;
  strikePrice?: number | null;
  expirationDate?: string | null;
  contractSize?: number | null;
  grantDate?: string | null;
  optionTaxKind?: OptionTaxKind | null;
}

/**
 * The terms a tool row states, without the ones it leaves out, so a signed
 * card carries only what the person is asked to confirm; `undefined` when it
 * states none.
 */
export function statedOptionTerms(
  input: OptionToolTerms,
): Omit<OptionToolTerms, "underlying"> | undefined {
  const out: Record<string, unknown> = {};
  for (const key of [
    "optionRight",
    "strikePrice",
    "expirationDate",
    "contractSize",
    "grantDate",
    "optionTaxKind",
  ] as const) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  if (Object.keys(out).length === 0 && input.underlying === undefined) {
    return undefined;
  }
  return out as Omit<OptionToolTerms, "underlying">;
}
