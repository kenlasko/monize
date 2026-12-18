import { I18nContext } from "nestjs-i18n";
import { getRequestTimezone } from "../../../common/request-context";
import { tr } from "../../../i18n/translate";
import { SIMPLEFIN_DAILY_REQUEST_LIMIT } from "../../simplefin-request-budget.service";
import type { SimplefinReservation } from "../../simplefin-request-budget.service";
import { BankSyncProviderError } from "../bank-sync-provider.errors";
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

/** SimpleFIN's own words, quoted and bounded, or nothing. */
function saidSentence(detail: string | null, redact: Redact): string {
  const safe = redact(detail);
  if (!safe) return "";
  const quoted =
    safe.length > QUOTED_DETAIL_MAX_LENGTH
      ? `${safe.slice(0, QUOTED_DETAIL_MAX_LENGTH - 1)}…`
      : safe;
  return (
    " " +
    tr("errors.bankSync.simplefinSaid", `SimpleFIN said: "${quoted}"`, {
      detail: quoted,
    })
  );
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
    tr(
      "errors.bankSync.simplefinDailyLimitReached",
      `Nothing was downloaded: this read needs ${needed} SimpleFIN requests and only ${reservation.remaining} of the ${SIMPLEFIN_DAILY_REQUEST_LIMIT} that Monize allows itself in any 24 hours are left. SimpleFIN disables access for apps that ask more often.`,
      {
        needed: String(needed),
        remaining: String(reservation.remaining),
        limit: String(SIMPLEFIN_DAILY_REQUEST_LIMIT),
      },
    ) + nextRequestSentence(retryAt),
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
  const said = saidSentence(transport?.detail ?? null, redact);
  if (status === 429) {
    const retryAt = transport?.retryAt ?? null;
    return new BankSyncProviderError(
      "rate_limited",
      tr(
        "errors.bankSync.simplefinThrottled",
        "SimpleFIN Bridge refused the request because too many were made. Nothing was imported.",
      ) +
        said +
        nextRequestSentence(retryAt),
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
  return new BankSyncProviderError(
    kind,
    base + said,
    status ?? null,
    status === undefined ? null : `simplefin.http_${status}`,
    // Without SimpleFIN's words the kind's own sentence says it as well.
    { shownToUser: said !== "" },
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
  const said = saidSentence(detail || null, redact);
  return new BankSyncProviderError(
    "invalid_response",
    tr(
      "errors.bankSync.simplefinReadFailed",
      "SimpleFIN could not provide complete account data. Review the connection in SimpleFIN Bridge.",
    ) + said,
    null,
    "simplefin.errlist",
    { shownToUser: said !== "" },
  );
}
