import { EntityManager } from "typeorm";
import {
  PAYEE_ABBREVIATIONS_MAX,
  PAYEE_ABBREVIATION_TAKEN,
  normalizePayeeAbbreviations,
  abbreviationTaken,
  findAbbreviationHolder,
  isAbbreviationNamespaceViolation,
} from "../common/abbreviation-namespace";

/**
 * Refuses, before any write, a payee abbreviation another payee or a
 * category of `userId` already holds (PAYEE-ABBR-1). Run on the write's
 * manager; the namespace trigger still decides a race, and
 * {@link mapPayeeAbbreviationViolation} answers it with the same 409.
 */
export async function assertPayeeAbbreviationsFree(
  m: EntityManager,
  userId: string,
  abbreviations: readonly string[],
  payeeId?: string,
): Promise<void> {
  const holder = await findAbbreviationHolder(m, userId, abbreviations, {
    payeeId,
  });
  if (holder) throw abbreviationTaken(PAYEE_ABBREVIATION_TAKEN, null, holder);
}

/**
 * Runs a payee write, answering the namespace trigger's refusal (a
 * concurrent writer took the code between the pre-check and the write) with
 * the pre-check's 409.
 */
export async function mapPayeeAbbreviationViolation<T>(
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isAbbreviationNamespaceViolation(error)) {
      throw abbreviationTaken(PAYEE_ABBREVIATION_TAKEN, null, null);
    }
    throw error;
  }
}

/**
 * Whether a resent list differs from the stored one. Spelling and order
 * count: a form resends the list on every save, and a re-cased code is an
 * edit the person made.
 */
export function abbreviationsChanged(
  before: readonly string[] | null | undefined,
  after: readonly string[],
): boolean {
  const stored = before ?? [];
  return (
    stored.length !== after.length ||
    stored.some((code, i) => code !== after[i])
  );
}

/**
 * An undo snapshot of a payee with the abbreviations someone else has taken
 * since dropped, so replaying it does not fail on the namespace trigger
 * (the category undo drops a taken abbreviation the same way).
 */
export async function withLivePayeeAbbreviations<
  T extends Record<string, unknown> | null | undefined,
>(
  m: EntityManager,
  userId: string,
  payeeId: string | null,
  snapshot: T,
): Promise<T> {
  const codes = snapshot?.abbreviations;
  if (!snapshot || !Array.isArray(codes) || codes.length === 0) return snapshot;
  const kept: string[] = [];
  for (const code of codes) {
    if (typeof code !== "string") continue;
    const holder = await findAbbreviationHolder(m, userId, [code], {
      payeeId: payeeId ?? undefined,
    });
    if (!holder) kept.push(code);
  }
  return { ...snapshot, abbreviations: kept };
}

/**
 * `own` followed by the codes of `incoming` it does not already hold
 * (ignoring case), cut at {@link PAYEE_ABBREVIATIONS_MAX}: a merge keeps the
 * target's own codes first.
 */
export function mergeAbbreviationLists(
  own: readonly string[],
  incoming: readonly string[],
): string[] {
  const merged = normalizePayeeAbbreviations([...own, ...incoming]) as string[];
  return merged.slice(0, PAYEE_ABBREVIATIONS_MAX);
}
