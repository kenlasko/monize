/**
 * The bounds of a retirement plan write (docs/specs/retirement-accounts.md
 * section 6), declared once for the DTOs and the service. The text lengths
 * are the columns' in `database/schema.sql`; the list caps are far above any
 * real plan (a plan holds an account pair or two, one or two limits and a
 * handful of kinds) and only stop a request from turning per-element work into
 * a lever.
 */

/** A plan's, a limit's or a kind's name, and the holder's name. */
export const RETIREMENT_PLAN_NAME_MAX = 255;

/** A kind's tax form copy, such as "2" (`tax_form_copy VARCHAR(50)`). */
export const RETIREMENT_PLAN_TAX_FORM_COPY_MAX = 50;

/** Most account rows one plan write names, before a pair is expanded. */
export const MAX_RETIREMENT_PLAN_ACCOUNTS = 50;

/** Most limits one plan holds. */
export const MAX_RETIREMENT_PLAN_LIMITS = 10;

/** Most contribution kinds one plan holds. */
export const MAX_RETIREMENT_PLAN_KINDS = 30;

/** Most limit figures one year write names: one per limit at most. */
export const MAX_RETIREMENT_PLAN_YEAR_LIMITS = MAX_RETIREMENT_PLAN_LIMITS;

/** The tax years a plan year may name (the `tax_year` CHECKs). */
export const RETIREMENT_PLAN_MIN_TAX_YEAR = 1900;
export const RETIREMENT_PLAN_MAX_TAX_YEAR = 2100;

/**
 * The largest yearly limit figure accepted. `NUMERIC(24,8)` holds far more;
 * this only keeps a typo of several extra digits out.
 */
export const RETIREMENT_PLAN_AMOUNT_MAX = 1_000_000_000_000;

/**
 * The limit a plan is created with when the request names none (spec 6.3).
 * The stored name is data the user may rename, so it is not translated.
 */
export const DEFAULT_RETIREMENT_PLAN_LIMIT_NAME = "Contribution limit";
