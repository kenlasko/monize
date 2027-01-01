import { getRequestTimezone } from "../common/request-context";
import { addDaysYMD, todayInTimezone } from "../common/date-utils";
import { SYNC_OVERLAP_DAYS } from "./bank-sync.constants";
import type { BankSyncAccount } from "./entities/bank-sync-account.entity";

export function syncWindow(
  link: Pick<BankSyncAccount, "syncFromDate" | "lastSuccessAt">,
  today: string,
): { dateFrom: string; dateTo: string } {
  let dateFrom = link.syncFromDate ?? today;
  if (link.lastSuccessAt) {
    const overlapStart = addDaysYMD(
      todayInTimezone(
        getRequestTimezone() ??
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        link.lastSuccessAt,
      ) ?? link.lastSuccessAt.toISOString().slice(0, 10),
      -SYNC_OVERLAP_DAYS,
    );
    if (overlapStart > dateFrom) dateFrom = overlapStart;
  }
  if (dateFrom > today) dateFrom = today;
  return { dateFrom, dateTo: today };
}

/**
 * How old a bank row may be for a read to go back to it. Banks commonly serve
 * about 90 days of history and refuse a longer period outright, which would
 * fail every later read of the account.
 */
const MAX_REREAD_AGE_DAYS = 89;

/** The oldest date a read goes back to for a row that waits for a decision. */
export function oldestRereadDate(today: string): string {
  return addDaysYMD(today, -MAX_REREAD_AGE_DAYS);
}

/**
 * A read's window, widened to the oldest row that still waits for a decision
 * (`null` when none does): the last success may be past it, after an undo
 * released it, and only a read that includes it can offer it again. It then
 * starts a day before the row, which has another date for a reader in another
 * time zone, but never before the cut-off or further back than banks serve. A
 * row inside the window changes nothing, so a preview that stores the rows it
 * found is confirmed over the dates it read.
 */
export function windowIncluding(
  window: { dateFrom: string; dateTo: string },
  waitingFrom: string | null,
  cutoff: string,
  today: string,
): { dateFrom: string; dateTo: string } {
  if (waitingFrom === null || waitingFrom >= window.dateFrom) return window;
  const dateFrom = [
    addDaysYMD(waitingFrom, -1),
    cutoff,
    oldestRereadDate(today),
  ].reduce((latest, date) => (date > latest ? date : latest));
  return dateFrom < window.dateFrom ? { ...window, dateFrom } : window;
}

/** Each historical batch is separately reviewed; its cursor advances with the ledger. */
export function simplefinBatchWindow(
  link: Pick<
    BankSyncAccount,
    "syncFromDate" | "lastSuccessAt" | "backfillThrough"
  >,
  today: string,
) {
  const window = syncWindow(link, today);
  if (link.backfillThrough)
    window.dateFrom = addDaysYMD(link.backfillThrough, 1);
  const end = addDaysYMD(window.dateFrom, 44);
  return { dateFrom: window.dateFrom, dateTo: end < today ? end : today };
}
