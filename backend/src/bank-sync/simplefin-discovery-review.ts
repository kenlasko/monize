import { tr } from "../i18n/translate";
import { BANK_SYNC_STORED_MESSAGE_MAX_LENGTH } from "./bank-sync.constants";
import { simplefinReportedFailure } from "./providers/simplefin/simplefin.errors";
import {
  simplefinAccountBlocked,
  simplefinErrorConnectionIds,
  type SimplefinAccount,
  type SimplefinAccountSet,
  type SimplefinError,
} from "./providers/simplefin/simplefin.mapper";

/**
 * What a SimpleFIN account refresh asks a person to review, and why
 * (docs/specs/simplefin-bank-sync.md, "What a refresh asks a person to
 * review"). Pure: the discovery service reads and writes the rows.
 */

type Redact = (value: string | null) => string | null;

export type SimplefinReviewCode = "partial_data" | "identity_review";

/** One thing to review: which institution, and what to do about it. */
export interface SimplefinDiscoveryIssue {
  code: SimplefinReviewCode;
  /** Null when SimpleFIN's report is about no institution Monize knows. */
  connectionId: string | null;
  institution: string | null;
  /** Translated, redacted, and ends in what the person can do. */
  message: string;
}

/** The finding about one institution, before it is given its row's id. */
export interface SimplefinInstitutionReview {
  /** Stored as the connection's `last_error`; null when it is healthy. */
  lastError: string | null;
  issues: Array<Pick<SimplefinDiscoveryIssue, "code" | "message">>;
}

/** The errors of one response, by what they say about each institution. */
export interface SimplefinErrorScope {
  /** About the whole response: every institution is affected. */
  global: SimplefinError[];
  /** Name an account no institution lists, so they may explain any absence. */
  unattributed: SimplefinError[];
  named(connectionId: string): SimplefinError[];
}

/**
 * Sort the errors of a response by institution. An error confined to
 * institutions the person stopped is dropped: nothing reads those, so it asks
 * nothing of anyone.
 */
export function simplefinErrorScope(
  set: Pick<SimplefinAccountSet, "accounts" | "errors">,
  isStopped: (connectionId: string) => boolean,
): SimplefinErrorScope {
  const scoped = set.errors.map((error) => ({
    error,
    ids: simplefinErrorConnectionIds(error, set.accounts),
  }));
  return {
    global: scoped.filter(({ ids }) => ids === null).map((row) => row.error),
    unattributed: scoped
      .filter(({ ids }) => ids?.length === 0)
      .map((row) => row.error),
    named: (connectionId) =>
      isStopped(connectionId)
        ? []
        : scoped
            .filter(({ ids }) => ids?.includes(connectionId))
            .map((row) => row.error),
  };
}

/** What SimpleFIN reported, in its own words where it sent some. */
export function simplefinReportedMessage(
  errors: readonly SimplefinError[],
  redact: Redact,
): string {
  return simplefinReportedFailure(
    errors.map((error) => error.message),
    redact,
  ).message;
}

/**
 * The messages that fit the column whole, in order, so none is stored without
 * the instruction it ends in. One left out is found again by the next refresh.
 */
function stored(messages: readonly string[]): string | null {
  if (messages.length === 0) return null;
  return messages
    .reduce((text, message) => {
      const joined = `${text} ${message}`;
      return joined.length <= BANK_SYNC_STORED_MESSAGE_MAX_LENGTH
        ? joined
        : text;
    })
    .slice(0, BANK_SYNC_STORED_MESSAGE_MAX_LENGTH);
}

const MAX_LISTED_NAMES = 3;
const MAX_NAME_LENGTH = 40;

/** The first few names and how many more, bounded so the instruction fits. */
function nameList(names: readonly string[]): string {
  const shown = names
    .slice(0, MAX_LISTED_NAMES)
    .map((name) =>
      name.length > MAX_NAME_LENGTH
        ? `${name.slice(0, MAX_NAME_LENGTH - 1)}…`
        : name,
    )
    .join(", ");
  const more = names.length - MAX_LISTED_NAMES;
  return more > 0 ? `${shown} (+${more})` : shown;
}

/** An institution the response lists, against the rows Monize has for it. */
export function reviewListedInstitution(input: {
  connectionId: string;
  accounts: readonly SimplefinAccount[];
  scope: SimplefinErrorScope;
  /** Names of LINKED accounts the response no longer lists. */
  missing: readonly string[];
  /** Names of linked accounts now reported in another currency. */
  currencyChanged: readonly string[];
  redact: Redact;
}): SimplefinInstitutionReview {
  const { scope, accounts, missing, currencyChanged, redact } = input;
  const named = scope.named(input.connectionId);
  const unexplained = [...scope.global, ...scope.unattributed];
  const relevant = [...named, ...unexplained];
  // An error about an account that IS listed says nothing about a missing one.
  const explaining = relevant.filter(
    (error) =>
      !(
        error.code.split(".")[0] === "act" &&
        accounts.some((account) => account.remoteAccountId === error.accountId)
      ),
  );
  const issues: SimplefinInstitutionReview["issues"] = [];

  const blocked =
    accounts.length === 0
      ? relevant.length > 0
      : accounts.some((account) =>
          simplefinAccountBlocked(
            relevant,
            input.connectionId,
            account.remoteAccountId,
          ),
        );
  // An account missing beside an error that can explain it is incomplete data,
  // not an account taken away.
  const reported =
    blocked || (missing.length > 0 && explaining.length > 0)
      ? [simplefinReportedMessage(relevant, redact)]
      : [];
  // Reported even when it blocks no listed account: the person is told which
  // institution SimpleFIN means. The unnamed errors are reported once, not here.
  if (named.length > 0)
    issues.push({
      code: "partial_data",
      message: simplefinReportedMessage(named, redact),
    });

  const identity: string[] = [];
  if (currencyChanged.length > 0) {
    const names = nameList(currencyChanged);
    identity.push(
      tr(
        "errors.bankSync.simplefinCurrencyChanged",
        `The currency of these linked accounts changed at the bank: ${names}. Set them to Not linked, refresh accounts, then link them again.`,
        { accounts: names },
      ),
    );
  }
  if (missing.length > 0 && explaining.length === 0) {
    const names = nameList(missing);
    identity.push(
      tr(
        "errors.bankSync.simplefinAccountsMissing",
        `SimpleFIN Bridge no longer lists these linked accounts: ${names}. Restore them in SimpleFIN Bridge or set them to Not linked, then refresh accounts. Transactions already imported are kept.`,
        { accounts: names },
      ),
    );
  }
  for (const message of identity)
    issues.push({ code: "identity_review", message });
  return { lastError: stored([...identity, ...reported]), issues };
}

/**
 * An institution Monize knows and the response does not list. Only a response
 * with no error that could explain the absence says it was taken away.
 */
export function reviewUnlistedInstitution(
  connectionId: string | null,
  scope: SimplefinErrorScope,
  redact: Redact,
): SimplefinInstitutionReview {
  const named = connectionId === null ? [] : scope.named(connectionId);
  const relevant = [...named, ...scope.global, ...scope.unattributed];
  if (relevant.length > 0)
    return {
      lastError: stored([simplefinReportedMessage(relevant, redact)]),
      issues:
        named.length > 0
          ? [
              {
                code: "partial_data",
                message: simplefinReportedMessage(named, redact),
              },
            ]
          : [],
    };
  const message = tr(
    "errors.bankSync.simplefinInstitutionRemoved",
    "SimpleFIN Bridge no longer lists this institution. If you removed it there, choose Stop syncing here. Otherwise reconnect it in SimpleFIN Bridge, then refresh accounts. Its transactions and account links are kept.",
  );
  return {
    lastError: stored([message]),
    issues: [{ code: "identity_review", message }],
  };
}
