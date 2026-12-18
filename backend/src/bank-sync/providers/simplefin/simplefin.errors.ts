import { I18nContext } from "nestjs-i18n";
import { getRequestTimezone } from "../../../common/request-context";
import { tr } from "../../../i18n/translate";
import { SIMPLEFIN_DAILY_REQUEST_LIMIT } from "../../simplefin-request-budget.service";
import type { SimplefinReservation } from "../../simplefin-request-budget.service";
import {
  BankSyncProviderError,
  MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH,
} from "../bank-sync-provider.errors";
import { SimplefinTransportError } from "./simplefin.transport";

/**
 * The failures of a SimpleFIN read, worded for the person who reads them: which
 * limit was hit and when the next request can be made, and SimpleFIN's own
 * error text where it sent one (redacted and bounded). Each message is built
 * from translated sentences, so the HTTP mapping answers with it as it is
 * (`shownToUser`).
 */

/** How much of SimpleFIN's own text a message quotes; the rest of it is Monize's. */
const QUOTED_DETAIL_MAX_LENGTH = 160;

type Redact = (value: string | null) => string | null;

/**
 * An instant as the person reads it: the request's language and time zone,
 * UTC (named) when the request has none, so a background run is never wrong
 * about the hour.
 */
export function simplefinRetryTime(iso: string): string {
  const at = new Date(iso);
  const timeZone = getRequestTimezone();
  const lang = I18nContext.current()?.lang;
  for (const locale of [lang, "en"]) {
    if (!locale) continue;
    try {
      return new Intl.DateTimeFormat(locale, {
        // Fields rather than dateStyle/timeStyle: those refuse timeZoneName.
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: timeZone ?? "UTC",
        ...(timeZone ? {} : { timeZoneName: "short" as const }),
      }).format(at);
    } catch {
      // An unknown locale or time zone: try the next, then ISO.
    }
  }
  return iso;
}

function nextRequestAt(time: string): string {
  return tr(
    "errors.bankSync.simplefinNextRequestAt",
    `The next request can be made at ${time}.`,
    { time },
  );
}

/** The "next request at" sentence, or nothing when the time is unknown. */
function nextRequestSentence(retryAt: string | null): string {
  return retryAt === null
    ? ""
    : " " + nextRequestAt(simplefinRetryTime(retryAt));
}

/**
 * The fewest characters of SimpleFIN's text worth quoting; with less room
 * than this the quote is left out rather than reduced to a stub.
 */
const QUOTED_DETAIL_MIN_LENGTH = 20;

/**
 * SimpleFIN's own words, quoted and bounded to `room` characters of message
 * (the leading space included), or nothing.
 */
function saidSentence(
  detail: string | null,
  redact: Redact,
  room: number,
): string {
  const safe = redact(detail);
  if (!safe) return "";
  const wrapper = tr("errors.bankSync.simplefinSaid", 'SimpleFIN said: ""', {
    detail: "",
  });
  const limit = Math.min(QUOTED_DETAIL_MAX_LENGTH, room - 1 - wrapper.length);
  if (limit < QUOTED_DETAIL_MIN_LENGTH) return "";
  const quoted = safe.length > limit ? `${safe.slice(0, limit - 1)}…` : safe;
  return (
    " " +
    tr("errors.bankSync.simplefinSaid", `SimpleFIN said: "${quoted}"`, {
      detail: quoted,
    })
  );
}

/**
 * A message whose `required` part is never cut (what happened, and when the
 * next request can be made, which the person cannot learn anywhere else),
 * followed by what fits of the rest under the carried length
 * (`MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH`): an optional explanation, then
 * SimpleFIN's own words, shortened to the room left.
 */
function fitted(
  required: string,
  rest: { explanation?: string; detail?: string | null; redact?: Redact },
): string {
  let message = required;
  const explanation = rest.explanation ? " " + rest.explanation : "";
  if (
    explanation &&
    message.length + explanation.length <= MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH
  )
    message += explanation;
  if (rest.redact)
    message += saidSentence(
      rest.detail ?? null,
      rest.redact,
      MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH - message.length,
    );
  return message;
}

/**
 * Monize's own rolling budget refused the read before anything was sent: name
 * the limit, why it exists, and when enough requests free up.
 */
export function simplefinBudgetRefusal(
  reservation: SimplefinReservation,
  needed: number,
): BankSyncProviderError {
  const retryAt = reservation.availableAt ?? reservation.nextEligibleAt ?? null;
  return new BankSyncProviderError(
    "rate_limited",
    fitted(
      tr(
        "errors.bankSync.simplefinDailyLimitReached",
        `Nothing was downloaded: this read needs ${needed} SimpleFIN requests and only ${reservation.remaining} of the ${SIMPLEFIN_DAILY_REQUEST_LIMIT} that Monize allows itself in any 24 hours are left.`,
        {
          needed: String(needed),
          remaining: String(reservation.remaining),
          limit: String(SIMPLEFIN_DAILY_REQUEST_LIMIT),
        },
      ) + nextRequestSentence(retryAt),
      {
        explanation: tr(
          "errors.bankSync.simplefinLimitReason",
          "SimpleFIN disables access for apps that ask more often.",
        ),
      },
    ),
    null,
    "simplefin.daily_limit",
    { retryAt, shownToUser: true },
  );
}

/** A read that needs more requests than the whole budget: it can never fit. */
export function simplefinReadTooLarge(needed: number): BankSyncProviderError {
  return new BankSyncProviderError(
    "rate_limited",
    tr(
      "errors.bankSync.simplefinReadTooLarge",
      `Nothing was downloaded: this read needs ${needed} SimpleFIN requests, more than the ${SIMPLEFIN_DAILY_REQUEST_LIMIT} that Monize allows itself in any 24 hours. Set a later cut-off date for this bank account.`,
      {
        needed: String(needed),
        limit: String(SIMPLEFIN_DAILY_REQUEST_LIMIT),
      },
    ),
    null,
    "simplefin.daily_limit",
    { shownToUser: true },
  );
}

/** A failed `/accounts` request, with SimpleFIN's own error text when it sent one. */
export function simplefinRequestFailure(
  error: unknown,
  redact: Redact,
): BankSyncProviderError {
  const transport = error instanceof SimplefinTransportError ? error : null;
  const status = transport?.status;
  const detail = transport?.detail ?? null;
  if (status === 429) {
    const retryAt = transport?.retryAt ?? null;
    return new BankSyncProviderError(
      "rate_limited",
      fitted(
        tr(
          "errors.bankSync.simplefinThrottled",
          "SimpleFIN Bridge refused the request because too many were made. Nothing was imported.",
        ) + nextRequestSentence(retryAt),
        { detail, redact },
      ),
      status,
      "simplefin.http_429",
      { retryAt, shownToUser: true },
    );
  }
  const kind =
    status === 401 || status === 403 || status === 402
      ? "bad_request"
      : transport !== null &&
          transport.kind !== "transport" &&
          (status ?? 0) < 500
        ? "invalid_response"
        : "unavailable";
  const base =
    status === 401 || status === 403
      ? tr(
          "errors.bankSync.simplefinCredentialsUnreadable",
          "The stored SimpleFIN credentials cannot be read. Reconnect using a new setup token from SimpleFIN Bridge.",
        )
      : status === 402
        ? tr(
            "errors.bankSync.simplefinSubscriptionRequired",
            "SimpleFIN Bridge requires an active subscription. Review billing in SimpleFIN Bridge.",
          )
        : tr(
            "errors.bankSync.simplefinReadFailed",
            "SimpleFIN could not provide complete account data. Review the connection in SimpleFIN Bridge.",
          );
  const message = fitted(base, { detail, redact });
  return new BankSyncProviderError(
    kind,
    message,
    status ?? null,
    status === undefined ? null : `simplefin.http_${status}`,
    // Without SimpleFIN's words the kind's own sentence says it as well.
    { shownToUser: message !== base },
  );
}

/**
 * SimpleFIN answered, but reported errors that block the read (an unscoped
 * one for the whole batch, or one naming this account): quote them.
 */
export function simplefinReportedFailure(
  messages: readonly string[],
  redact: Redact,
): BankSyncProviderError {
  const detail = [...new Set(messages)].join(" ");
  const base = tr(
    "errors.bankSync.simplefinReadFailed",
    "SimpleFIN could not provide complete account data. Review the connection in SimpleFIN Bridge.",
  );
  const message = fitted(base, { detail: detail || null, redact });
  return new BankSyncProviderError(
    "invalid_response",
    message,
    null,
    "simplefin.errlist",
    { shownToUser: message !== base },
  );
}
