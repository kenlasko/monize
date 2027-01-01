import { getRequestTimezone } from "../common/request-context";
import { addDaysYMD, todayInTimezone } from "../common/date-utils";
import {
  DEFAULT_CUTOFF_LOOKBACK_DAYS,
  SYNC_OVERLAP_DAYS,
} from "./bank-sync.constants";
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

/** What one sync, preview or confirmation asks the bank for. */
export interface BankRead {
  /**
   * The ranges to ask for, widest first. A later one is asked for only when the
   * bank says it does not serve the one before (`period_unavailable`).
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
   * The booking date of the oldest row that waits, for a preview or a write
   * that carries the person's decisions; null for a sync that decides nothing,
   * and when no row waits.
   */
  reviewFrom: string | null;
  today: string;
}

/**
 * The range a read covers (docs/specs/bank-sync.md section 7).
 *
 * A sync nobody decided anything in reads from a week before the last success,
 * however long a row has waited: the waiting row is known by its key
 * (INV-BANKSYNC-005), so it need not be read to be left alone. A preview, and
 * the write that confirms it, reach back to the oldest waiting row (with the
 * same week of overlap, since a bank can move a row's date), so a row that left
 * the sync's window can still be decided.
 */
export function bankReadFor(input: BankReadInput): BankRead {
  const { provider, link, blocked, hasRowsToReview, reviewFrom, today } = input;
  const sync = syncWindow(link, today);
  let dateFrom = sync.dateFrom;
  if (reviewFrom !== null) {
    const cutoff = link.syncFromDate ?? today;
    const overlapStart = addDaysYMD(reviewFrom, -SYNC_OVERLAP_DAYS);
    const reviewStart = overlapStart > cutoff ? overlapStart : cutoff;
    if (reviewStart < dateFrom) dateFrom = reviewStart;
  }
  const reachesBack = dateFrom < sync.dateFrom;

  if (provider === "simplefin") {
    const whole = boundedWindow(dateFrom, SIMPLEFIN_REVIEW_DAYS, today);
    // The history of a new link is confirmed batch by batch, and an account
    // that fell far behind resumes the same way. One with rows to review is
    // read whole while it can be: a batch that ended before today would block
    // it again.
    if (blocked || !hasRowsToReview || (!reachesBack && whole.dateTo !== today))
      return {
        windows: [simplefinBatchWindow(link, today)],
        historyBatch: true,
      };
    // Waiting rows older than this covers up to today are decided first, and
    // the next preview goes on from there.
    return { windows: [whole], historyBatch: false };
  }

  if (!reachesBack) return { windows: [sync], historyBatch: false };
  // Many banks serve about 90 days once a consent is an hour old. What such a
  // bank refuses is asked for again in a range it serves, so an old waiting row
  // cannot keep the newer ones from being reviewed.
  const served = addDaysYMD(today, -DEFAULT_CUTOFF_LOOKBACK_DAYS);
  return {
    windows: [
      { dateFrom, dateTo: today },
      ...(served > dateFrom && served < sync.dateFrom
        ? [{ dateFrom: served, dateTo: today }]
        : []),
      sync,
    ],
    historyBatch: false,
  };
}
