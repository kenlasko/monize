import {
  NotificationSeverity,
  NotificationType,
} from "../notification-center/entities/notification.entity";
import { TARGET_MAX_LENGTH } from "../notification-center/notification-bounds";
import type { CreateNotificationInput } from "../notification-center/notification.service";
import type { BankSyncNotifySuccessMode } from "./bank-sync.constants";

/**
 * The notifications bank sync raises, as pure functions of the facts they
 * report (docs/specs/bank-sync-notifications.md). Nothing here reads a clock or
 * a database: the reminder service and the daily sync read the facts and pass
 * them in, so the threshold choice, the dedupe keys and the success-mode truth
 * table are testable without either.
 *
 * `data` holds facts (a calendar date, the threshold, counts, codes), never
 * "in 3 days" text: a row outlives the day it was written, so the client
 * renders it in the reader's language and the email composes it at delivery.
 * `title` and `message` are the English fallbacks for a reader with no client.
 *
 * A row's `target` is written inline in its builder: the import notice opens
 * the Transactions page on the accounts it is about, every other row opens
 * `/settings/bank-sync`, where its repair is, and the held-duplicates and
 * failed-sync rows name the accounts they are about in its query. The frontend's
 * `notification-target.contract.test.ts` reads a producer's target out of the
 * source and checks that it is a real page, and a target held in a constant is
 * one it cannot verify.
 */

/**
 * The days-left marks a consent reminder fires at (spec section 4). `0` is the
 * last day; a consent that has ended is the expired notification, not a mark.
 */
export const CONSENT_REMINDER_THRESHOLDS = [30, 14, 7, 3, 2, 1, 0] as const;
export type ConsentReminderThreshold =
  (typeof CONSENT_REMINDER_THRESHOLDS)[number];

/**
 * The reminder a consent with `daysLeft` whole days remaining is owed: the
 * smallest threshold `t` with `daysLeft <= t`. 5 days left is the 7-day
 * reminder, 2 is the 2-day one, and 31 or more is none. A missed run only moves
 * a later one to a smaller threshold, so the skipped marks are never fired as a
 * burst. `null` for a consent that has ended (`daysLeft < 0`), for one more than
 * 30 days away, and for a count that is not a whole number: unknown is not a
 * reminder.
 */
export function consentReminderThreshold(
  daysLeft: number,
): ConsentReminderThreshold | null {
  if (!Number.isInteger(daysLeft) || daysLeft < 0) return null;
  const ascending = [...CONSENT_REMINDER_THRESHOLDS].reverse();
  return ascending.find((threshold) => daysLeft <= threshold) ?? null;
}

/** Spec section 2: info at 30 and 14 days, warning from 7 to 1, critical on the last day. */
export function consentReminderSeverity(
  threshold: ConsentReminderThreshold,
): NotificationSeverity {
  if (threshold === 0) return NotificationSeverity.CRITICAL;
  return threshold >= 14
    ? NotificationSeverity.INFO
    : NotificationSeverity.WARNING;
}

/**
 * Whole calendar days from `from` to `to`, both `YYYY-MM-DD`. UTC arithmetic on
 * purpose: neither string carries a zone, so a local-time difference would be
 * off by one either side of a DST change.
 */
export function daysBetweenYMD(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000,
  );
}

/**
 * The UTC calendar date of a consent's end, the part of a dedupe key that names
 * the consent period. UTC and not the reader's zone, so a user who changes
 * timezone mid-period does not mint new keys and hear every reminder again; a
 * renewal changes `valid_until`, which is what starts the next period. `none`
 * for a connection whose provider reported no end.
 */
export function consentPeriodKey(validUntil: Date | null): string {
  return validUntil === null ? "none" : validUntil.toISOString().slice(0, 10);
}

/** The dedupe key of one consent reminder (spec section 4). */
export function consentExpiringDedupeKey(
  connectionId: string,
  validUntil: Date,
  threshold: ConsentReminderThreshold,
): string {
  return `bsc:exp:${connectionId}:${consentPeriodKey(validUntil)}:${threshold}`;
}

/**
 * The dedupe key of the one expiry notice of a consent period. The reminder
 * service and the daily sync (a `session_expired` failure) both write it, so
 * whichever path sees the end first, the user hears it once.
 */
export function consentExpiredDedupeKey(
  connectionId: string,
  validUntil: Date | null,
): string {
  return `bsc:expd:${connectionId}:${consentPeriodKey(validUntil)}`;
}

/** The facts of the connection a notification is about. */
export interface BankConnectionFacts {
  connectionId: string;
  institutionName: string;
}

export function buildConsentExpiringNotification(
  connection: BankConnectionFacts & { validUntil: Date },
  threshold: ConsentReminderThreshold,
  /** The end of the consent as a calendar date in the reader's timezone. */
  localValidUntil: string,
  /** Today in the reader's timezone. */
  localToday: string,
): CreateNotificationInput {
  const { institutionName } = connection;
  const within =
    threshold === 0
      ? "today"
      : threshold === 1
        ? "within 1 day"
        : `within ${threshold} days`;
  return {
    type: NotificationType.BANK_SYNC_CONSENT_EXPIRING,
    severity: consentReminderSeverity(threshold),
    title: `${institutionName}: bank access ends ${within}`,
    message:
      `Your consent for Monize to read ${institutionName} ends on ` +
      `${localValidUntil}. Renew the connection in Monize to keep syncing.`,
    data: {
      connectionId: connection.connectionId,
      institutionName,
      validUntil: localValidUntil,
      threshold,
    },
    target: "/settings/bank-sync",
    periodStart: localToday,
    dedupeKey: consentExpiringDedupeKey(
      connection.connectionId,
      connection.validUntil,
      threshold,
    ),
  };
}

export function buildConsentExpiredNotification(
  connection: BankConnectionFacts & { validUntil: Date | null },
  periodStart: string,
): CreateNotificationInput {
  const { institutionName } = connection;
  return {
    type: NotificationType.BANK_SYNC_CONSENT_EXPIRED,
    severity: NotificationSeverity.CRITICAL,
    title: `${institutionName}: bank access has ended`,
    message:
      `Your consent for Monize to read ${institutionName} has ended. ` +
      "Renew the connection in Monize to resume syncing.",
    data: {
      connectionId: connection.connectionId,
      institutionName,
      // The UTC date that names the consent period (its dedupe key's date), or
      // null when the provider reported none. Whichever path writes this first,
      // the daily sync or the reminder service, the row says the same.
      validUntil:
        connection.validUntil === null
          ? null
          : consentPeriodKey(connection.validUntil),
    },
    target: "/settings/bank-sync",
    periodStart,
    dedupeKey: consentExpiredDedupeKey(
      connection.connectionId,
      connection.validUntil,
    ),
  };
}

/**
 * Spec section 3's truth table: whether a daily sync that imported `imported`
 * rows is reported as a success. `always` reports even a run that found
 * nothing, `when_imported` only a run that imported, `never` nothing.
 */
export function shouldNotifyImported(
  mode: BankSyncNotifySuccessMode,
  imported: number,
): boolean {
  switch (mode) {
    case "always":
      return true;
    case "when_imported":
      return imported > 0;
    case "never":
      return false;
  }
}

/** What the daily sync of one connection's accounts read and wrote, added up. */
export interface BankSyncImportedFacts extends BankConnectionFacts {
  imported: number;
  skipped: number;
  /** How many bank accounts of the connection synced. */
  accounts: number;
  /**
   * The Monize accounts the notice opens the Transactions page on: the ones the
   * sync imported into, else every one it synced (`importedAccountIds`).
   */
  accountIds: readonly string[];
}

/**
 * The Monize accounts an import notice is about: those a synced bank account
 * imported into, else, when nothing was imported, every one that synced. Each
 * once, in the order the sync reached them.
 */
export function importedAccountIds(
  synced: readonly { accountId: string; imported: number }[],
): string[] {
  const into = synced.filter((result) => result.imported > 0);
  return [
    ...new Set((into.length > 0 ? into : synced).map((r) => r.accountId)),
  ];
}

/**
 * The import notice's target up to its query. The builder writes the target as
 * a literal for the frontend's route contract test, so the spec checks that
 * the built target starts with this.
 */
export const TRANSACTIONS_TARGET_PREFIX = "/transactions?";

/**
 * The query that opens the Transactions page on every account. A target with
 * no query would restore the reader's saved filters, which can hide the rows
 * just imported; any query makes the page read its filters from the URL, and
 * `accountStatus=all` is the one that shows closed accounts too.
 */
export const EVERY_ACCOUNT_QUERY = "accountStatus=all";

/**
 * The query of the import notice's target. One account is the singular
 * `accountId` deep link, which the Transactions page also applies when it is
 * already open; several are its `accountIds` filter, which the page reads only
 * when it loads (a page already open keeps its filters). Every account
 * (`EVERY_ACCOUNT_QUERY`) when there is none, or when the ids would not fit in
 * a stored target, which `boundedTarget` would otherwise drop whole.
 */
export function transactionsAccountQuery(
  accountIds: readonly string[],
): string {
  if (accountIds.length === 0) return EVERY_ACCOUNT_QUERY;
  const query =
    accountIds.length === 1
      ? `accountId=${accountIds[0]}`
      : `accountIds=${accountIds.join(",")}`;
  return TRANSACTIONS_TARGET_PREFIX.length + query.length <= TARGET_MAX_LENGTH
    ? query
    : EVERY_ACCOUNT_QUERY;
}

/**
 * What the daily sync of one connection did. `day` is the calendar date of the
 * run; `runKey` names the run in the dedupe key of this and the two builders
 * below (`DailySyncOccurrence.key`), which is that date unless the user chose
 * their own sync time.
 */
export function buildSyncImportedNotification(
  facts: BankSyncImportedFacts,
  day: string,
  runKey: string = day,
): CreateNotificationInput {
  const { institutionName, imported } = facts;
  const accountQuery = transactionsAccountQuery(facts.accountIds);
  return {
    type: NotificationType.BANK_SYNC_IMPORTED,
    severity: NotificationSeverity.SUCCESS,
    title:
      imported > 0
        ? `${institutionName}: new transactions imported`
        : `${institutionName}: no new transactions`,
    message:
      imported > 0
        ? `The daily sync imported ${imported} transaction${imported === 1 ? "" : "s"} from ${institutionName}.`
        : `The daily sync of ${institutionName} found no new transactions.`,
    data: {
      connectionId: facts.connectionId,
      institutionName,
      imported,
      skipped: facts.skipped,
      accounts: facts.accounts,
    },
    target: `/transactions?${accountQuery}`,
    periodStart: day,
    dedupeKey: `bsc:imp:${facts.connectionId}:${runKey}`,
  };
}

/**
 * The query parameters the Bank Sync page reads a notification's link from, and
 * what each asks of it (`docs/specs/bank-sync-notifications.md` section 5).
 * Mirrored by the frontend's `BANK_SYNC_LINK_PARAMS`.
 *
 * - `review=<bank account id>`: open that account's review.
 * - `reviewConnection=<connection id>`: list that connection's accounts to review.
 * - `account=<bank account id>`: bring that account into view.
 * - `failedConnection=<connection id>`: list that connection's failed accounts.
 */
export const BANK_SYNC_LINK_PARAMS = [
  "review",
  "reviewConnection",
  "account",
  "failedConnection",
] as const;
export type BankSyncLinkParam = (typeof BANK_SYNC_LINK_PARAMS)[number];

/**
 * The query of a notification about some of one connection's bank accounts. One
 * account is named by its own id. Several are named by their connection, whose
 * accounts the page then lists from what it reads: their ids would not all fit
 * in a stored target (`TARGET_MAX_LENGTH`), which is dropped whole when too long.
 */
function bankSyncLinkQuery(
  one: BankSyncLinkParam,
  several: BankSyncLinkParam,
  connectionId: string,
  bankAccountIds: readonly string[],
): string {
  return bankAccountIds.length === 1
    ? `${one}=${bankAccountIds[0]}`
    : `${several}=${connectionId}`;
}

/** What the daily sync of one connection held back for the person to decide. */
export interface BankSyncDuplicatesHeldFacts extends BankConnectionFacts {
  /** Possible duplicates newly held, over every account of the connection. */
  held: number;
  /** The bank accounts that newly held at least one. */
  bankAccountIds: readonly string[];
}

/**
 * The notice that the daily sync held possible duplicates back
 * (docs/specs/import-duplicate-review.md section 4). It asks for a decision, so
 * it is in the `BANK_SYNC` category and written whatever the success mode; it
 * opens the review of the account that held, or the list of them.
 */
export function buildDuplicatesHeldNotification(
  facts: BankSyncDuplicatesHeldFacts,
  day: string,
  runKey: string = day,
): CreateNotificationInput {
  const { institutionName, held, bankAccountIds } = facts;
  const linkQuery = bankSyncLinkQuery(
    "review",
    "reviewConnection",
    facts.connectionId,
    bankAccountIds,
  );
  return {
    type: NotificationType.BANK_SYNC_DUPLICATES_HELD,
    severity: NotificationSeverity.WARNING,
    title: `${institutionName}: possible duplicates to review`,
    message: `The daily sync of ${institutionName} held back transactions that look like ones already in your accounts: ${held}. Open bank sync settings to decide what to do with them.`,
    data: {
      connectionId: facts.connectionId,
      institutionName,
      held,
      accounts: bankAccountIds.length,
      bankAccountIds,
    },
    target: `/settings/bank-sync?${linkQuery}`,
    periodStart: day,
    dedupeKey: `bsc:dup:${facts.connectionId}:${runKey}`,
  };
}

/**
 * One bank account the daily sync could not read. `label` is the bank's name
 * for the account, else its masked identifier, never a full number; null when
 * the bank gave neither.
 */
export interface BankSyncFailureFact {
  bankAccountId: string;
  label: string | null;
  code: string;
}

/**
 * Eight or more digits, with spaces or dashes between them: the shape of an
 * account number, which a notification must never carry in full.
 */
const ACCOUNT_NUMBER_SHAPE = /\d(?:[\s-]?\d){7,}/;

/**
 * What a failed bank account is called in a notification: the bank's own label
 * for it, else its masked identifier, else nothing (the copy then says "an
 * account"). A label that looks like an account number (some banks put the IBAN
 * in the account's details) is not used, so the number never reaches a row, an
 * email or a push.
 */
export function notificationAccountLabel(
  displayName: string | null,
  identifierMasked: string | null,
): string | null {
  const name = displayName?.trim() ?? "";
  if (name !== "" && !ACCOUNT_NUMBER_SHAPE.test(name)) return name;
  const masked = identifierMasked?.trim() ?? "";
  return masked === "" ? null : masked;
}

/**
 * The failure code a notification carries. A provider that rejects the
 * application credentials (`unauthorized`) and credentials Monize cannot read
 * (`credentials`) are one repair for the reader, so they are one code.
 */
export function notificationFailureCode(code: string): string {
  return code === "unauthorized" ? "credentials" : code;
}

export function buildSyncFailedNotification(
  connection: BankConnectionFacts,
  failures: readonly BankSyncFailureFact[],
  day: string,
  runKey: string = day,
): CreateNotificationInput {
  const { institutionName } = connection;
  const labels = failures
    .map((failure) => failure.label)
    .filter((label): label is string => label !== null);
  const linkQuery = bankSyncLinkQuery(
    "account",
    "failedConnection",
    connection.connectionId,
    failures.map((failure) => failure.bankAccountId),
  );
  return {
    type: NotificationType.BANK_SYNC_FAILED,
    severity: NotificationSeverity.WARNING,
    title: `${institutionName}: sync failed`,
    message:
      `The daily sync of ${institutionName} failed` +
      (labels.length > 0 ? ` for: ${labels.join(", ")}.` : ".") +
      " Open bank sync settings to see why.",
    data: {
      connectionId: connection.connectionId,
      institutionName,
      failures: failures.map((failure) => ({
        bankAccountId: failure.bankAccountId,
        label: failure.label,
        code: notificationFailureCode(failure.code),
      })),
    },
    target: `/settings/bank-sync?${linkQuery}`,
    periodStart: day,
    dedupeKey: `bsc:fail:${connection.connectionId}:${runKey}`,
  };
}
