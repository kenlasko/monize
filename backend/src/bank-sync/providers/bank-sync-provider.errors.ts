/**
 * Why a bank-sync provider call failed, in the terms a caller acts on.
 *
 * - `unauthorized`: the provider refused the application's own credentials (a
 *   bad JWT, a wrong application id or key). The user's connection is fine; the
 *   credentials are what to fix.
 * - `session_expired`: the provider says the bank consent (the session) is gone
 *   or no longer allows this read. The connection is to be marked `expired` and
 *   the user re-authorizes.
 * - `ip_not_allowed`: the provider refused the address this server calls from.
 *   Neither the credentials nor the consent is the problem; the address the
 *   application accepts is.
 * - `no_accounts_linked`: the application may read no account, or the
 *   authorization returned none (a production application in restricted mode
 *   reads only the accounts linked to it). The user links accounts to the
 *   application at the provider.
 * - `period_unavailable`: the bank does not provide transactions for the window
 *   asked for. Repeating it unchanged fails the same way; a later cut-off date
 *   is the repair.
 * - `rate_limited`: the provider or the bank throttled the call; try later.
 * - `bad_request`: the provider rejected this request as malformed or not
 *   allowed; repeating it unchanged will fail the same way.
 * - `unavailable`: the provider or the bank did not answer (transport failure,
 *   timeout, 5xx, a bank-side error, the circuit breaker refusing the call).
 *   Never "no new transactions".
 * - `invalid_response`: the provider answered with a shape this build does not
 *   understand.
 */
export type BankSyncProviderErrorKind =
  | "unauthorized"
  | "session_expired"
  | "ip_not_allowed"
  | "no_accounts_linked"
  | "period_unavailable"
  | "rate_limited"
  | "bad_request"
  | "unavailable"
  | "invalid_response";

/** Longest message carried; it is stored on a row and rendered in the UI. */
export const MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH = 300;

/** What a provider knows about a failure beyond its kind and message. */
export interface BankSyncProviderErrorDetail {
  /**
   * When the next request can be made (ISO 8601), when the provider or
   * Monize's own request budget says so; null when nobody knows.
   */
  retryAt?: string | null;
  /**
   * The message is the one to show the person, already translated and
   * sanitized (it names the limit that was hit, or quotes the provider's own
   * sanitized error text), so the HTTP mapping answers with it instead of the
   * kind's generic sentence.
   */
  shownToUser?: boolean;
}

/**
 * A failed provider call. The message is safe to store and to show: it is
 * bounded and built from the HTTP status and a bounded provider error code and
 * description, never from a credential, a token, a request header or a response
 * body beyond those two fields.
 */
export class BankSyncProviderError extends Error {
  /** When the next request can be made (ISO 8601); null when unknown. */
  readonly retryAt: string | null;
  /** Whether the HTTP mapping answers with this message (see `BankSyncProviderErrorDetail`). */
  readonly shownToUser: boolean;

  constructor(
    readonly kind: BankSyncProviderErrorKind,
    message: string,
    /** The HTTP status, when the provider answered at all. */
    readonly status: number | null = null,
    /** The provider's own error code, bounded, when it sent one. */
    readonly providerCode: string | null = null,
    detail: BankSyncProviderErrorDetail = {},
  ) {
    super(message.slice(0, MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH));
    this.name = "BankSyncProviderError";
    this.retryAt = detail.retryAt ?? null;
    this.shownToUser = detail.shownToUser ?? false;
  }
}

/** Narrowing helper, so a call site does not import the class to test it. */
export function isBankSyncProviderError(
  error: unknown,
): error is BankSyncProviderError {
  return error instanceof BankSyncProviderError;
}
