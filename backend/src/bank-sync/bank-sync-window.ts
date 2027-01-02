import { getRequestTimezone } from "../common/request-context";
import { addDaysYMD, todayInTimezone } from "../common/date-utils";
import { SYNC_OVERLAP_DAYS } from "./bank-sync.constants";
import type { BankSyncProviderName } from "./bank-sync.constants";
import type { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { SIMPLEFIN_MAX_WINDOW_DAYS } from "./providers/simplefin/simplefin.windows";

/** Inclusive calendar days, `YYYY-MM-DD`. */
export interface DateWindow {
  dateFrom: string;
  dateTo: string;
}

/**
 * The longest read of a SimpleFIN account with rows to review: two of the
 * 45-day requests SimpleFIN serves, less the day a reader outside UTC adds at
 * each end (`simplefinWindows`), so a review never costs more than two of the
 * 24 requests a day.
 */
export const SIMPLEFIN_REVIEW_DAYS = 2 * SIMPLEFIN_MAX_WINDOW_DAYS - 2;

/** An instant as the reader's calendar day. */
export function readerDay(at: Date): string {
  return (
    todayInTimezone(
      getRequestTimezone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      at,
    ) ?? at.toISOString().slice(0, 10)
  );
}

export function syncWindow(
  link: Pick<BankSyncAccount, "syncFromDate" | "lastSuccessAt">,
  today: string,
): DateWindow {
  let dateFrom = link.syncFromDate ?? today;
  if (link.lastSuccessAt) {
    const overlapStart = addDaysYMD(
      readerDay(link.lastSuccessAt),
      -SYNC_OVERLAP_DAYS,
    );
    if (overlapStart > dateFrom) dateFrom = overlapStart;
  }
  if (dateFrom > today) dateFrom = today;
  return { dateFrom, dateTo: today };
}

/** `days` days from `dateFrom`, or up to today when that is sooner. */
function boundedWindow(
  dateFrom: string,
  days: number,
  today: string,
): DateWindow {
  const end = addDaysYMD(dateFrom, days - 1);
  return { dateFrom, dateTo: end < today ? end : today };
}

/** Each historical batch is separately reviewed; its cursor advances with the ledger. */
export function simplefinBatchWindow(
  link: Pick<
    BankSyncAccount,
    "syncFromDate" | "lastSuccessAt" | "backfillThrough"
  >,
  today: string,
): DateWindow {
  const dateFrom = link.backfillThrough
    ? addDaysYMD(link.backfillThrough, 1)
    : syncWindow(link, today).dateFrom;
  return boundedWindow(dateFrom, SIMPLEFIN_MAX_WINDOW_DAYS, today);
}

/** Whether a SimpleFIN account goes on batch by batch, rather than up to today. */
function readsHistoryBatch(
  link: Pick<BankSyncAccount, "syncFromDate" | "lastSuccessAt">,
  blocked: boolean,
  today: string,
): boolean {
  return (
    blocked ||
    syncWindow(link, today).dateFrom <
      addDaysYMD(today, 1 - SIMPLEFIN_REVIEW_DAYS)
  );
}

/**
 * The days of a SimpleFIN account no complete sync has read yet, which a stored
 * download has to hold itself to answer a review. A waiting row from before them
 * is known from what was stored about it (`bank-sync-stored-review.ts`).
 */
export function unreadWindow(
  link: Pick<
    BankSyncAccount,
    "syncFromDate" | "lastSuccessAt" | "backfillThrough"
  >,
  blocked: boolean,
  today: string,
): DateWindow {
  return readsHistoryBatch(link, blocked, today)
    ? simplefinBatchWindow(link, today)
    : syncWindow(link, today);
}

/** What one sync, preview or confirmation asks the bank for. */
export interface BankRead {
  /**
   * The ranges that would do, widest first. A narrower one is asked for only
   * when the bank says it does not serve a wider one (`period_unavailable`).
   */
  windows: readonly [DateWindow, ...DateWindow[]];
  /**
   * True for a batch of a SimpleFIN history: when it ends before today, the
   * write moves the cursor (`backfill_through`) and the account is blocked until
   * the next batch is confirmed.
   */
  historyBatch: boolean;
}

export interface BankReadInput {
  provider: BankSyncProviderName;
  link: Pick<
    BankSyncAccount,
    "syncFromDate" | "lastSuccessAt" | "backfillThrough"
  >;
  /** Whether the account is blocked (`bankAccountNeedsPreview`). */
  blocked: boolean;
  /** Whether any row of it waits (`bankAccountRowsToReview`). */
  hasRowsToReview: boolean;
  /**
   * The booking dates of the rows that wait, oldest first, for a preview or a
   * write that carries the person's decisions; empty for a sync that decides
   * nothing.
   */
  waitingDates: readonly string[];
  today: string;
}

const later = (a: string, b: string): string => (a > b ? a : b);

/**
 * The range a read covers (docs/specs/bank-sync.md sections 7 and 7b).
 *
 * A sync nobody decided anything in reads from a week before the last success,
 * however long a row has waited: the waiting row is known by its key
 * (INV-BANKSYNC-005), so it need not be read to be left alone. A preview, and
 * the write that confirms it, reach back to the waiting rows older than that
 * (with the same week of overlap, since a bank can move a row's date), so a row
 * that left the sync's window can still be decided.
 */
export function bankReadFor(input: BankReadInput): BankRead {
  return input.provider === "simplefin"
    ? simplefinRead(input)
    : enableBankingRead(input);
}

/** Where a read starts that reaches back to a row of this date. */
function reachBackTo(
  bookingDate: string,
  link: Pick<BankSyncAccount, "syncFromDate">,
  today: string,
): string {
  return later(
    link.syncFromDate ?? today,
    addDaysYMD(bookingDate, -SYNC_OVERLAP_DAYS),
  );
}

/**
 * Many banks serve about 90 days once a consent is an hour old, and refuse an
 * older start. Each waiting row's own date is then a start to try: a row older
 * than the range the bank answers for is one it refuses to list, so the person
 * cannot decide it, and no row it would list is passed over.
 */
function enableBankingRead({
  link,
  waitingDates,
  today,
}: BankReadInput): BankRead {
  const sync = syncWindow(link, today);
  const older = waitingDates.filter((date) => date < sync.dateFrom);
  if (older.length === 0) return { windows: [sync], historyBatch: false };
  const widest = reachBackTo(older[0], link, today);
  return {
    windows: [
      { dateFrom: widest, dateTo: today },
      ...older
        .filter((date) => date > widest)
        .map((dateFrom) => ({ dateFrom, dateTo: today })),
      sync,
    ],
    historyBatch: false,
  };
}

/**
 * The history of a new link is confirmed batch by batch, and an account that
 * fell far behind resumes the same way. One with rows to review is read up to
 * today while that fits a review (`SIMPLEFIN_REVIEW_DAYS`): a batch that ended
 * before today would block it again.
 *
 * The newest waiting rows come first. What a daily sync just held is therefore
 * always in the next review, however old a row is that was skipped before it;
 * the older rows follow once none is left in the review's reach of today.
 */
function simplefinRead({
  link,
  blocked,
  hasRowsToReview,
  waitingDates,
  today,
}: BankReadInput): BankRead {
  const sync = syncWindow(link, today);
  const reachFrom = (dateTo: string) =>
    addDaysYMD(dateTo, 1 - SIMPLEFIN_REVIEW_DAYS);
  if (!hasRowsToReview || readsHistoryBatch(link, blocked, today))
    return {
      windows: [simplefinBatchWindow(link, today)],
      historyBatch: true,
    };
  const newest = waitingDates[waitingDates.length - 1];
  const dateTo =
    newest !== undefined && newest < reachFrom(today)
      ? addDaysYMD(newest, SYNC_OVERLAP_DAYS)
      : today;
  const reach = reachFrom(dateTo);
  const oldest = waitingDates.find((date) => date >= reach);
  const dateFrom =
    oldest === undefined || oldest >= sync.dateFrom
      ? sync.dateFrom
      : later(reachBackTo(oldest, link, today), reach);
  return { windows: [{ dateFrom, dateTo }], historyBatch: false };
}

/**
 * The days of `window` that `days` holds too: all of them when it is unknown,
 * null when they have none in common.
 */
export function withinDays(
  window: DateWindow,
  days?: DateWindow,
): DateWindow | null {
  if (days === undefined) return window;
  const dateFrom = later(window.dateFrom, days.dateFrom);
  const dateTo = days.dateTo < window.dateTo ? days.dateTo : window.dateTo;
  return dateFrom > dateTo ? null : { dateFrom, dateTo };
}
