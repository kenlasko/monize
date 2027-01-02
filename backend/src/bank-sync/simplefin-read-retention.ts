import type { DateWindow } from "./bank-sync-window";

/**
 * Which stored SimpleFIN downloads a new one makes pointless
 * (docs/specs/simplefin-bank-sync.md "Stored downloads").
 *
 * One download covers every bank account of a credential, and the review of rows
 * that wait for a decision is answered from it for longer than the 24 hours any
 * other preview may use. So a download is dropped only when no such review needs
 * it any more: a newer one that answers for the account and holds its unread days
 * is there instead.
 */

/** The days a download covers. */
interface ReadCoverage extends DateWindow {
  /** It ran through the day it was fetched. */
  reachesPresent: boolean;
  /** It asked for a day more on each side (`simplefinWindowsPadded`). */
  padded: boolean;
}

/** A stored download, without its data. */
export interface StoredReadFacts extends ReadCoverage {
  id: string;
  /** Made with the access URL the credential holds now. */
  currentUrl: boolean;
  fetchedAt: Date;
  /** Past the time any preview may use it (`SIMPLEFIN_READ_REUSE_HOURS`). */
  expired: boolean;
  /** Past the time a review may use it (`SIMPLEFIN_REVIEW_KEEP_DAYS`). */
  pastLimit: boolean;
}

/** A bank account with rows waiting for a decision. */
export interface ReviewingAccount {
  externalAccountId: string;
  /**
   * When a download last surely answered for the account: its last complete sync,
   * or for a first import the newest row a preview left waiting.
   */
  answeredAt: Date | null;
  /** The days a download has to hold to answer its review (`unreadWindow`). */
  unread: DateWindow;
}

export interface SupersededReadsInput {
  /** The new download. */
  next: ReadCoverage;
  /** The bank accounts it can answer for; empty when it could not be kept. */
  answersFor: ReadonlySet<string>;
  reviewing: readonly ReviewingAccount[];
  reads: readonly StoredReadFacts[];
  today: string;
}

/**
 * Whether a download that ended on `dateTo` holds every day up to `end`. The day
 * it was fetched is only half read, so it stands in for the present and never for
 * the end of a history batch that is over by now: the next batch starts after
 * that day, and its later rows would be read by neither. The one condition
 * `SimplefinReadStoreService.find` asks in SQL.
 */
export function reachesEnd(
  read: Pick<ReadCoverage, "dateTo" | "reachesPresent">,
  end: string,
  today: string,
): boolean {
  if (end >= today) return read.reachesPresent || read.dateTo >= end;
  return read.dateTo > end || (read.dateTo === end && !read.reachesPresent);
}

/** Whether a download holds these days, for the reader `next` was made for. */
function holds(
  read: ReadCoverage,
  days: DateWindow,
  next: ReadCoverage,
  today: string,
): boolean {
  return (
    read.dateFrom <= days.dateFrom &&
    reachesEnd(read, days.dateTo, today) &&
    (read.padded || !next.padded)
  );
}

/**
 * The downloads one account's review still needs beside the new one: none when
 * the new one answers for it. Otherwise (its bank failed at SimpleFIN, or the
 * download left its unread days out) the newest that holds them, and one that
 * surely answers, because nothing says whether the newest does: the newest from
 * up to `answeredAt`, or when none is left the oldest, which replaced it by
 * answering.
 */
function neededBy(
  account: ReviewingAccount,
  { next, answersFor, reads, today }: SupersededReadsInput,
): StoredReadFacts[] {
  if (
    answersFor.has(account.externalAccountId) &&
    holds(next, account.unread, next, today)
  )
    return [];
  const candidates = reads
    .filter(
      (read) =>
        read.currentUrl &&
        !read.pastLimit &&
        holds(read, account.unread, next, today),
    )
    .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  if (candidates.length === 0) return [];
  const { answeredAt } = account;
  const answering =
    answeredAt === null
      ? undefined
      : candidates.find((read) => read.fetchedAt <= answeredAt);
  return [candidates[0], answering ?? candidates[candidates.length - 1]];
}

/** The ids of the stored downloads to delete when `next` is stored. */
export function supersededReads(input: SupersededReadsInput): string[] {
  const { next, reviewing, reads } = input;
  const needed = new Set(
    reviewing.flatMap((account) => neededBy(account, input)),
  );
  return reads
    .filter((read) => {
      if (!read.currentUrl || read.pastLimit) return true;
      if (needed.has(read)) return false;
      const covered =
        read.dateFrom >= next.dateFrom &&
        (read.dateTo <= next.dateTo || next.reachesPresent) &&
        (next.padded || !read.padded);
      return read.expired || covered;
    })
    .map((read) => read.id);
}
