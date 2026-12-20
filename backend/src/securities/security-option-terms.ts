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
