import { getErrorCode } from '@/lib/errors';

/** The most abbreviations one payee holds, as the backend caps it. */
export const PAYEE_ABBREVIATIONS_MAX = 10;

/** The longest abbreviation, the same as a category's. */
export const ABBREVIATION_MAX_LENGTH = 20;

/** The stable code the backend sends when a payee's abbreviation is taken. */
export const PAYEE_ABBREVIATION_TAKEN = 'PAYEE_ABBREVIATION_TAKEN';

/**
 * Whether a failed payee save was refused for an abbreviation another payee
 * or a category holds, matched on its error code rather than the translated
 * message. The payee form shows it on its Abbreviations field, so a page must
 * not also toast it.
 */
export function isPayeeAbbreviationTaken(error: unknown): boolean {
  return getErrorCode(error) === PAYEE_ABBREVIATION_TAKEN;
}

/** The server's message for a refusal, when it sent one. */
export function refusalMessage(error: unknown): string | undefined {
  const message = (error as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
  return typeof message === 'string' ? message : undefined;
}

/**
 * The payee form's comma-separated abbreviations as the list the API takes:
 * each trimmed, blanks dropped, and a repeat of an earlier one (ignoring
 * case) dropped, keeping the first spelling. The server applies the same
 * rule, so what the form shows after a save is what it sent.
 */
export function parseAbbreviationList(text: string | undefined): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of (text ?? '').split(',')) {
    const trimmed = part.trim();
    const key = trimmed.toLowerCase();
    if (trimmed === '' || seen.has(key)) continue;
    seen.add(key);
    kept.push(trimmed);
  }
  return kept;
}

/** A stored list as the form's field shows it. */
export function formatAbbreviationList(list: readonly string[] | null | undefined): string {
  return (list ?? []).join(', ');
}
