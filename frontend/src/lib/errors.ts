import { AxiosError } from 'axios';
import toast from 'react-hot-toast';

/**
 * Whether the request was given up by this client's own timeout, before the
 * server answered. The server may still be working on it, and may yet commit
 * it, so it is told apart from a failure: `showErrorToast` stays silent on it
 * (it has no response), and the backend-down banner does not cover it either.
 */
export function isRequestTimeout(error: unknown): boolean {
  return error instanceof AxiosError && !error.response && error.code === 'ECONNABORTED';
}

/**
 * Shows an error toast unless the error is a 502 / network error (handled by BackendDownBanner).
 */
export function showErrorToast(error: unknown, fallback: string): void {
  if (error instanceof AxiosError && (error.response?.status === 502 || !error.response)) {
    return;
  }
  toast.error(getErrorMessage(error, fallback));
}

/**
 * Extracts the machine-readable `errorCode` the backend attaches to some
 * failures (e.g. "CURRENCY_INACTIVE"), so callers can branch on the specific
 * case without parsing the localized message. Returns undefined when absent.
 */
export function getErrorCode(error: unknown): string | undefined {
  if (error instanceof AxiosError) {
    const code = error.response?.data?.errorCode;
    return typeof code === 'string' ? code : undefined;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    typeof (error as Record<string, unknown>).response === 'object'
  ) {
    const response = (error as { response: { data?: { errorCode?: unknown } } }).response;
    const code = response?.data?.errorCode;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * Whether the server refused the request because the address this page was
 * opened at is not one it allows (its `PUBLIC_APP_URL` / `CORS_ORIGIN`). Only
 * the server's settings fix it, so a sign-in page says that instead of blaming
 * what was typed; it says nothing about whether an account exists.
 */
export function isOriginNotAllowed(error: unknown): boolean {
  return getErrorCode(error) === 'ORIGIN_NOT_ALLOWED';
}

/**
 * A response body's `message` as one string. A DTO refusal (the validation
 * pipe) answers it as a list of sentences, so a list is joined; anything else
 * that is not a non-empty string is the fallback.
 */
function responseMessage(message: unknown, fallback: string): string {
  if (typeof message === 'string') return message || fallback;
  if (Array.isArray(message)) {
    const sentences = message.filter((item): item is string => typeof item === 'string' && item !== '');
    return sentences.length > 0 ? sentences.join('. ') : fallback;
  }
  return fallback;
}

/**
 * Extracts a user-friendly error message from an error caught in a try/catch block.
 * Handles Axios errors (with server response messages) and generic Error objects.
 * Always a string, even for a DTO refusal whose `message` is a list.
 */
export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof AxiosError) {
    return responseMessage(error.response?.data?.message, fallback);
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    typeof (error as Record<string, unknown>).response === 'object'
  ) {
    const response = (error as { response: { data?: { message?: unknown } } }).response;
    return responseMessage(response?.data?.message, fallback);
  }
  if (error instanceof Error) {
    return error.message || fallback;
  }
  return fallback;
}

/** One kind of row still using a record, from a 409 `RECORD_IN_USE` refusal. */
export interface RecordInUseEntry {
  kind: string;
  count: number;
  ids?: string[];
}

/** The `errors` list of a `RECORD_IN_USE` refusal, or null for any other failure. */
export function getRecordInUseEntries(error: unknown): RecordInUseEntry[] | null {
  if (getErrorCode(error) !== 'RECORD_IN_USE') return null;
  const data = (error as { response?: { data?: { errors?: unknown } } }).response?.data;
  return Array.isArray(data?.errors) ? (data.errors as RecordInUseEntry[]) : null;
}

/** The `errorCode` of a write refused because the trade's cash side is split. */
export const INVESTMENT_CASH_LEG_SPLIT = 'INVESTMENT_CASH_LEG_SPLIT';

/**
 * Every split cash transaction an INVESTMENT_CASH_LEG_SPLIT refusal names (a
 * write touching two cash sides names both), so the surface can offer to
 * un-split them together; empty for any other failure. A refusal naming only
 * `cashTransactionId` (an older server) gives that one.
 */
export function getSplitCashLegIds(error: unknown): string[] {
  if (getErrorCode(error) !== INVESTMENT_CASH_LEG_SPLIT) return [];
  const data = (
    error as { response?: { data?: { cashTransactionId?: unknown; cashTransactionIds?: unknown } } }
  ).response?.data;
  const isId = (id: unknown): id is string => typeof id === 'string' && id !== '';
  const ids = Array.isArray(data?.cashTransactionIds) ? data.cashTransactionIds.filter(isId) : [];
  if (ids.length > 0) return [...new Set(ids)];
  return isId(data?.cashTransactionId) ? [data.cashTransactionId] : [];
}
