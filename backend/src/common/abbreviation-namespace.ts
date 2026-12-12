import { ConflictException } from "@nestjs/common";
import { EntityManager, QueryFailedError } from "typeorm";
import { sanitizeHtmlString } from "./decorators/sanitize-html.decorator";
import { tr } from "../i18n/translate";
import { returnedRows } from "./db/query-result";

/**
 * Payee and category abbreviations share one namespace per user
 * (PAYEE-ABBR-1, `docs/specs/payee-abbreviations.md`): a code names at most
 * one payee or one category. The database holds it with the
 * `enforce_abbreviation_namespace` trigger; the pre-check here only gives the
 * refusal a better message, and the write maps the trigger's violation to the
 * same 409.
 */
export const ABBREVIATION_NAMESPACE_CONSTRAINT = "abbreviation_namespace";

/** The most abbreviations one payee holds (`ck_payees_abbreviations_count`). */
export const PAYEE_ABBREVIATIONS_MAX = 10;

/** The longest abbreviation, the same as a category's. */
export const ABBREVIATION_MAX_LENGTH = 20;

/** The stable code sent with a payee save refused for a taken abbreviation. */
export const PAYEE_ABBREVIATION_TAKEN = "PAYEE_ABBREVIATION_TAKEN";

/**
 * Each value split on commas, each part trimmed with HTML angle brackets
 * stripped, blanks dropped, and a
 * repeat of an earlier value (ignoring case) dropped, keeping the first
 * spelling. `null` means none, as `[]` does: `@IsOptional()` would otherwise
 * let it past the validators to a service that reads it as a list. Any other
 * non-array, or an array holding a non-string, is returned as it came for the
 * validator to refuse.
 */
export function normalizePayeeAbbreviations(value: unknown): unknown {
  if (value === null) return [];
  if (!Array.isArray(value)) return value;
  if (value.some((item) => typeof item !== "string")) return value;
  const seen = new Set<string>();
  const kept: string[] = [];
  // A comma separates codes, as the payee form's field reads it: a stored
  // "h,d" would come back from the form as two codes on an unrelated save.
  const parts = (value as string[]).flatMap((raw) => raw.split(","));
  for (const raw of parts) {
    const trimmed = sanitizeHtmlString(raw).trim();
    const key = trimmed.toLowerCase();
    if (trimmed === "" || seen.has(key)) continue;
    seen.add(key);
    kept.push(trimmed);
  }
  return kept;
}

/** Who already holds an abbreviation. */
export interface AbbreviationHolder {
  readonly kind: "payee" | "category";
  readonly name: string;
  /** The code as the holder spells it. */
  readonly abbreviation: string;
}

/**
 * The first payee or category of `userId` holding any of `codes`, compared
 * ignoring case, leaving out the row being saved. Read on the write's
 * manager; the trigger still decides a race.
 */
export async function findAbbreviationHolder(
  m: EntityManager,
  userId: string,
  codes: readonly string[],
  exclude: { payeeId?: string; categoryId?: string } = {},
): Promise<AbbreviationHolder | null> {
  if (codes.length === 0) return null;
  // Folded in SQL on both sides, as the trigger and the category index fold:
  // JavaScript's toLowerCase differs from PostgreSQL's lower() on a few
  // letters (a Greek final sigma), and the pre-check must find what they find.
  const payees = returnedRows<{ name: string; abbreviation: string }>(
    await m.query(
      `SELECT p.name, a AS abbreviation
         FROM payees p, unnest(p.abbreviations) AS a
        WHERE p.user_id = $1
          AND ($3::uuid IS NULL OR p.id <> $3::uuid)
          AND lower(a) IN (SELECT lower(c) FROM unnest($2::text[]) AS c)
        LIMIT 1`,
      [userId, codes, exclude.payeeId ?? null],
    ),
  );
  if (payees.length > 0) return { kind: "payee", ...payees[0] };
  const categories = returnedRows<{ name: string; abbreviation: string }>(
    await m.query(
      `SELECT name, abbreviation
         FROM categories
        WHERE user_id = $1
          AND ($3::uuid IS NULL OR id <> $3::uuid)
          AND lower(abbreviation) IN (SELECT lower(c) FROM unnest($2::text[]) AS c)
        LIMIT 1`,
      [userId, codes, exclude.categoryId ?? null],
    ),
  );
  if (categories.length > 0) return { kind: "category", ...categories[0] };
  return null;
}

/** Whether `error` is the namespace trigger's refusal. */
export function isAbbreviationNamespaceViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as
    { code?: string; constraint?: string } | undefined;
  return (
    driver?.code === "23505" &&
    driver.constraint === ABBREVIATION_NAMESPACE_CONSTRAINT
  );
}

/**
 * The 409 for an abbreviation someone else holds, naming the holder when it
 * is known. `errorCode` is stable across locales so a form can put the
 * refusal on its abbreviation field.
 */
export function abbreviationTaken(
  errorCode: string,
  abbreviation: string | null,
  holder: AbbreviationHolder | null,
): ConflictException {
  let message: string;
  if (holder?.kind === "payee") {
    message = tr(
      "errors.abbreviations.takenByPayee",
      `The abbreviation "${holder.abbreviation}" is already used by the payee ${holder.name}`,
      { abbreviation: holder.abbreviation, name: holder.name },
    );
  } else if (holder?.kind === "category") {
    message = tr(
      "errors.abbreviations.takenByCategory",
      `The abbreviation "${holder.abbreviation}" is already used by the category ${holder.name}`,
      { abbreviation: holder.abbreviation, name: holder.name },
    );
  } else if (abbreviation !== null) {
    message = tr(
      "errors.abbreviations.taken",
      `The abbreviation "${abbreviation}" is already used by another payee or category`,
      { abbreviation },
    );
  } else {
    message = tr(
      "errors.abbreviations.takenAny",
      "One of these abbreviations is already used by another payee or category",
    );
  }
  return new ConflictException({ message, errorCode });
}
