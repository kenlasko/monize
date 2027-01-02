import { Injectable, Logger } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { hashToken, tokenHashesEqual } from "../auth/crypto.util";
import { todayYMD } from "../common/date-utils";
import { getActiveScopedManager, withScopedDb } from "../common/db/scoped-db";
import { affectedRowCount } from "../common/db/query-result";
import { EncryptionService } from "../common/encryption/encryption.service";
import { bankAccountNeedsPreview } from "./bank-sync-views";
import { unreadWindow, type DateWindow } from "./bank-sync-window";
import {
  supersededReads,
  type ReviewingAccount,
  type StoredReadFacts,
} from "./simplefin-read-retention";

/**
 * How long a SimpleFIN download may answer a preview or its confirmation
 * (issue #3134). Within it the data Monize already paid a request for is
 * reused; past it the next read downloads again.
 */
export const SIMPLEFIN_READ_REUSE_HOURS = 24;

/**
 * How long a download is kept, and answers, while rows of a bank account it
 * covers wait for a decision (issue #3491). The upper limit: past it the
 * download is deleted whatever waits, and the next review downloads again.
 */
export const SIMPLEFIN_REVIEW_KEEP_DAYS = 30;

/**
 * The largest download kept, as serialized JSON. A read is at most a few
 * windows of at most 10 MiB each; one larger than this is used for its own
 * operation and not stored.
 */
export const SIMPLEFIN_STORED_READ_MAX_CHARS = 32 * 1024 * 1024;

/** Which credential a stored read belongs to, and with which access URL it was made. */
export interface SimplefinReadKey {
  userId: string;
  credentialId: string;
  /** `hashToken(accessUrl)`: a replaced access URL never answers from the old one's data. */
  accessUrlHash: string;
}

/**
 * The dates a read covers, and whether it asked for a day more on each side
 * (`simplefinWindowsPadded`): an unpadded read lacks the hours a reader
 * outside UTC counts into the first and last day.
 */
export interface SimplefinReadRange {
  dateFrom: string;
  dateTo: string;
  padded: boolean;
}

/** What a stored read is looked up for (`SimplefinReadStoreService.find`). */
export interface StoredReadLookup {
  /**
   * The bank account has rows waiting for a decision, all of which can be shown
   * from what was stored about them, so a read of these days, the unread ones,
   * will do as well as one of the whole range: one up to
   * `SIMPLEFIN_REVIEW_KEEP_DAYS` old, and one a newer, shorter read overlaps.
   * The whole range still counts, because a review of rows too old to reach
   * from today ends before the unread days, and so does its own download.
   */
  review?: DateWindow;
  /** The confirmation of a preview, which reads what the preview read. */
  confirmation?: boolean;
  /**
   * When the read the confirmed preview showed was fetched (ISO 8601, as the
   * preview said it). That read answers first, and an older one never does.
   */
  shown?: string;
  /** Only reads fetched before this one (ISO 8601), which could not answer. */
  before?: string;
}

/** A complete read: SimpleFIN's raw Account Set responses, one per window, in order. */
export interface SimplefinStoredRead extends DateWindow {
  /** When SimpleFIN sent it (ISO 8601). */
  fetchedAt: string;
  payloads: unknown[];
}

/**
 * A linked SimpleFIN bank account with rows waiting for a decision, whose review
 * can be opened (`a`, and its connection `c`). A user has one SimpleFIN
 * credential, so its reads are the ones the user's accounts are read through.
 */
const REVIEWING_ACCOUNT = `c.user_id = a.user_id
                   AND c.provider = 'simplefin' AND c.status = 'active'
                   AND a.account_id IS NOT NULL AND a.waiting_row_count > 0`;

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown error";
}

interface StoredRow {
  id: string;
  payload_enc: string;
  fetched_at: Date;
  date_from: string;
  date_to: string;
}

/**
 * Keeps SimpleFIN downloads, encrypted, so a preview and its confirmation do
 * not spend another request on data Monize already downloaded (issue #3134,
 * `docs/specs/simplefin-bank-sync.md` "Stored downloads").
 *
 * A read is stored by every SimpleFIN read that went to the network (manual
 * and scheduled syncs, a preview that found nothing to reuse, "Download
 * again") and is looked up only by the operations that may reuse one: a
 * preview and the confirmation of its plan. A stored read answers a request
 * whose dates it covers, for `SIMPLEFIN_READ_REUSE_HOURS` after it was
 * fetched; a read that ran through the day it was fetched also answers a
 * later end date, the rows after its fetch being what a reused download does
 * not have (the preview says when it was downloaded). Its raw responses are
 * mapped again on reuse, so the booking dates follow the time zone of the
 * reader, exactly as a new download's would.
 *
 * While rows of a linked bank account wait for a decision, the read its review
 * needs is kept and answers that account alone past the 24 hours, up to
 * `SIMPLEFIN_REVIEW_KEEP_DAYS` (issue #3491).
 *
 * Every method runs its own short transaction and must be called outside one:
 * the read it stores or answers is HTTP the caller does around it.
 */
@Injectable()
export class SimplefinReadStoreService {
  private readonly logger = new Logger(SimplefinReadStoreService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly encryption: EncryptionService,
  ) {}

  /**
   * The newest read of this credential and access URL that covers the range and
   * may still answer, or null. Without `lookup.review` that is one of the last
   * 24 hours, and it does not answer a preview when a newer read that runs up to
   * the present covers part of the range: a daily sync reads a few days and a
   * review many more, and the older, wider read lacks what the sync found since.
   * A review needs the unread days alone, so the newest one that has them, or the
   * whole range, is the one. A read that cannot be looked up or decrypted is null too: the
   * caller downloads instead.
   */
  async find(
    key: SimplefinReadKey,
    range: SimplefinReadRange,
    lookup: StoredReadLookup = {},
  ): Promise<SimplefinStoredRead | null> {
    this.assertOutsideTransaction();
    let rows: StoredRow[];
    const { review } = lookup;
    const today = todayYMD();
    // `present`: the days run up to today. The day a read was fetched is only
    // half read (`reachesEnd`).
    const covers = (from: string, to: string, present: string) =>
      `(r.date_from <= ${from}::date
                  AND CASE WHEN ${present}::boolean
                           THEN r.reaches_present OR r.date_to >= ${to}::date
                           ELSE r.date_to > ${to}::date
                             OR (r.date_to = ${to}::date AND NOT r.reaches_present) END)`;
    // The preview names its read to the millisecond, as the API carries it.
    const fetched = "date_trunc('milliseconds', r.fetched_at)";
    try {
      rows = await withScopedDb(
        this.dataSource,
        (m) =>
          m.query(
            `SELECT r.id, r.payload_enc, r.fetched_at,
                    TO_CHAR(r.date_from, 'YYYY-MM-DD') AS date_from,
                    TO_CHAR(r.date_to, 'YYYY-MM-DD') AS date_to
               FROM bank_sync_simplefin_reads r
              WHERE r.user_id = $1 AND r.credential_id = $2 AND r.access_url_hash = $3
                AND r.fetched_at > clock_timestamp() - make_interval(hours => $6)
                AND (${covers("$4", "$5", "$9")} OR ${covers("$12", "$13", "$14")})
                AND (r.padded OR NOT $7::boolean)
                AND ($10::timestamptz IS NULL OR ${fetched} >= $10::timestamptz)
                AND ($11::timestamptz IS NULL OR ${fetched} < $11::timestamptz)
                AND ($8::boolean OR NOT EXISTS (
                  SELECT 1 FROM bank_sync_simplefin_reads n
                   WHERE n.user_id = r.user_id
                     AND n.credential_id = r.credential_id
                     AND n.access_url_hash = r.access_url_hash
                     AND n.fetched_at > r.fetched_at
                     AND (n.padded OR NOT $7::boolean)
                     AND n.reaches_present
                     AND n.date_from <= $5::date))
              ORDER BY (${fetched} = $10::timestamptz) DESC, r.fetched_at DESC
              LIMIT 1`,
            [
              key.userId,
              key.credentialId,
              key.accessUrlHash,
              range.dateFrom,
              range.dateTo,
              review
                ? SIMPLEFIN_REVIEW_KEEP_DAYS * 24
                : SIMPLEFIN_READ_REUSE_HOURS,
              range.padded,
              review !== undefined || lookup.confirmation === true,
              range.dateTo >= today,
              lookup.shown ?? null,
              lookup.before ?? null,
              // No unread days are asked for: null covers nothing.
              review?.dateFrom ?? null,
              review?.dateTo ?? null,
              review !== undefined && review.dateTo >= today,
            ],
          ) as Promise<StoredRow[]>,
      );
    } catch (error) {
      this.logger.warn(
        `Could not look up a stored SimpleFIN read; downloading again: ${errorName(error)}`,
      );
      return null;
    }
    if (rows.length === 0) return null;
    const [row] = rows;
    try {
      const payloads: unknown = JSON.parse(
        this.encryption.decrypt(row.payload_enc),
      );
      if (!Array.isArray(payloads) || payloads.length === 0) return null;
      return {
        fetchedAt: row.fetched_at.toISOString(),
        dateFrom: row.date_from,
        dateTo: row.date_to,
        payloads,
      };
    } catch {
      // Stored under another ENCRYPTION_KEY, or damaged: download again; the
      // next stored read of the credential replaces it.
      this.logger.warn(
        `Stored SimpleFIN read ${row.id} could not be read; downloading again`,
      );
      return null;
    }
  }

  /**
   * Keep a complete read, and drop what it makes pointless: this credential's
   * expired reads, its reads made with another access URL, and its reads this
   * one can stand in for (a range it covers, padded unless it is padded
   * itself), except a read the review of waiting rows still needs
   * (`supersededReads`). `answersFor` names the bank accounts the read can answer
   * for. Answers when it was stored, or null when it was not (too large, the
   * access URL replaced meanwhile, or the store failed: the read it was handed is
   * still good for the operation that made it, so a failure here is logged, never
   * thrown).
   *
   * The superseded reads are dropped even when this one is not kept: a
   * confirmation must never reuse a download older than the one its preview
   * showed.
   */
  async save(
    key: SimplefinReadKey,
    range: SimplefinReadRange,
    reachesPresent: boolean,
    payloads: readonly unknown[],
    answersFor: ReadonlySet<string> = new Set(),
  ): Promise<string | null> {
    this.assertOutsideTransaction();
    const supersede = (m: EntityManager, kept: boolean) =>
      this.dropSuperseded(
        m,
        key,
        { ...range, reachesPresent },
        kept ? answersFor : new Set(),
      );
    try {
      const serialized = JSON.stringify(payloads);
      const ciphertext =
        serialized.length > SIMPLEFIN_STORED_READ_MAX_CHARS
          ? null
          : this.encryption.encrypt(serialized);
      return await withScopedDb(this.dataSource, async (m) => {
        if (!(await this.lockOwner(m, key))) return null;
        await supersede(m, ciphertext !== null);
        if (ciphertext === null) return null;
        const inserted: { fetched_at: Date }[] = await m.query(
          `INSERT INTO bank_sync_simplefin_reads
             (user_id, credential_id, access_url_hash, date_from, date_to, reaches_present, padded, payload_enc)
           VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8)
           RETURNING fetched_at`,
          [
            key.userId,
            key.credentialId,
            key.accessUrlHash,
            range.dateFrom,
            range.dateTo,
            reachesPresent,
            range.padded,
            ciphertext,
          ],
        );
        return inserted[0].fetched_at.toISOString();
      });
    } catch (error) {
      this.logger.warn(
        `Could not store a SimpleFIN read for reuse: ${errorName(error)}`,
      );
      // The insert rolled the delete back with it; drop the superseded reads
      // on their own so the next reuse downloads rather than answering older.
      try {
        await withScopedDb(this.dataSource, async (m) => {
          if (await this.lockOwner(m, key)) await supersede(m, false);
        });
      } catch (retryError) {
        this.logger.warn(
          `Could not drop superseded SimpleFIN reads: ${errorName(retryError)}`,
        );
      }
      return null;
    }
  }

  /**
   * Delete every expired read, of every user: one past its 24 hours, unless rows
   * of a bank account read through its credential wait for a decision, and one
   * past `SIMPLEFIN_REVIEW_KEEP_DAYS` whatever waits. The caller seeds a system
   * context (the hourly purge in `BankSyncCronService`); a second replica finds
   * nothing left.
   */
  async purgeExpired(): Promise<number> {
    const deleted: unknown = await withScopedDb(this.dataSource, (m) =>
      m.query(
        `DELETE FROM bank_sync_simplefin_reads r
          WHERE r.fetched_at <= clock_timestamp() - make_interval(hours => $1)
            AND (r.fetched_at <= clock_timestamp() - make_interval(days => $2)
              OR NOT EXISTS (
                SELECT 1
                  FROM bank_sync_accounts a
                  JOIN bank_sync_connections c ON c.id = a.connection_id
                 WHERE ${REVIEWING_ACCOUNT}
                   AND a.user_id = r.user_id))`,
        [SIMPLEFIN_READ_REUSE_HOURS, SIMPLEFIN_REVIEW_KEEP_DAYS],
      ),
    );
    return affectedRowCount(deleted);
  }

  /**
   * The owner row, then the credential, FOR KEY SHARE, before any read row is
   * touched: the order the other SimpleFIN writers take
   * (`SimplefinRequestBudgetService.reserve`). Reached only through the
   * INSERT's foreign keys, after the DELETE had locked read rows, the
   * credential's lock closed a cycle with a removal of the credential that
   * held it and cascaded into those rows (40P01, the removal failing). False
   * when the credential is gone, or holds another access URL by now: a
   * replacement deletes the old one's reads under the same lock
   * (`SimplefinCredentialsService.storeClaimedAccessUrl`), and a download still
   * in flight must not bring one back.
   */
  private async lockOwner(
    m: EntityManager,
    key: SimplefinReadKey,
  ): Promise<boolean> {
    await m.query("SELECT id FROM users WHERE id = $1 FOR KEY SHARE", [
      key.userId,
    ]);
    const [held]: { access_url_enc: string | null }[] = await m.query(
      "SELECT access_url_enc FROM bank_sync_credentials WHERE id = $1 AND user_id = $2 FOR KEY SHARE",
      [key.credentialId, key.userId],
    );
    return (
      !!held?.access_url_enc &&
      tokenHashesEqual(
        hashToken(this.encryption.decrypt(held.access_url_enc)),
        key.accessUrlHash,
      )
    );
  }

  /** Delete what `supersededReads` names, for a read not inserted yet. */
  private async dropSuperseded(
    m: EntityManager,
    key: SimplefinReadKey,
    next: SimplefinReadRange & { reachesPresent: boolean },
    answersFor: ReadonlySet<string>,
  ): Promise<void> {
    const reads: {
      id: string;
      current_url: boolean;
      date_from: string;
      date_to: string;
      reaches_present: boolean;
      padded: boolean;
      fetched_at: Date;
      expired: boolean;
      past_limit: boolean;
    }[] = await m.query(
      `SELECT id, access_url_hash = $3 AS current_url,
              TO_CHAR(date_from, 'YYYY-MM-DD') AS date_from,
              TO_CHAR(date_to, 'YYYY-MM-DD') AS date_to,
              reaches_present, padded, fetched_at,
              fetched_at <= clock_timestamp() - make_interval(hours => $4) AS expired,
              fetched_at <= clock_timestamp() - make_interval(days => $5) AS past_limit
         FROM bank_sync_simplefin_reads
        WHERE user_id = $1 AND credential_id = $2`,
      [
        key.userId,
        key.credentialId,
        key.accessUrlHash,
        SIMPLEFIN_READ_REUSE_HOURS,
        SIMPLEFIN_REVIEW_KEEP_DAYS,
      ],
    );
    if (reads.length === 0) return;
    const today = todayYMD();
    const dropped = supersededReads({
      next,
      answersFor,
      today,
      reviewing: await this.reviewingAccounts(m, key.userId, today),
      reads: reads.map((row): StoredReadFacts => ({
        id: row.id,
        currentUrl: row.current_url,
        dateFrom: row.date_from,
        dateTo: row.date_to,
        reachesPresent: row.reaches_present,
        padded: row.padded,
        fetchedAt: row.fetched_at,
        expired: row.expired,
        pastLimit: row.past_limit,
      })),
    });
    if (dropped.length === 0) return;
    await m.query(
      `DELETE FROM bank_sync_simplefin_reads
        WHERE user_id = $1 AND credential_id = $2 AND id = ANY($3::uuid[])`,
      [key.userId, key.credentialId, dropped],
    );
  }

  /** The bank accounts read through SimpleFIN whose rows wait, and the days each review needs. */
  private async reviewingAccounts(
    m: EntityManager,
    userId: string,
    today: string,
  ): Promise<ReviewingAccount[]> {
    const rows: {
      external_account_id: string;
      account_id: string;
      sync_from_date: string | null;
      last_success_at: Date | null;
      backfill_through: string | null;
      newest_wait: Date | null;
    }[] = await m.query(
      `SELECT a.external_account_id, a.account_id, a.last_success_at,
              (SELECT MAX(w.created_at) FROM bank_sync_waiting_rows w
                WHERE w.bank_account_id = a.id AND w.user_id = a.user_id
                  AND w.unlisted_at IS NULL) AS newest_wait,
              TO_CHAR(a.sync_from_date, 'YYYY-MM-DD') AS sync_from_date,
              TO_CHAR(a.backfill_through, 'YYYY-MM-DD') AS backfill_through
         FROM bank_sync_accounts a
         JOIN bank_sync_connections c ON c.id = a.connection_id
        WHERE ${REVIEWING_ACCOUNT}
          AND a.user_id = $1`,
      [userId],
    );
    return rows.map((row) => {
      const link = {
        accountId: row.account_id,
        syncFromDate: row.sync_from_date,
        lastSuccessAt: row.last_success_at,
        backfillThrough: row.backfill_through,
      };
      const blocked = bankAccountNeedsPreview(link);
      return {
        externalAccountId: row.external_account_id,
        answeredAt: blocked ? row.newest_wait : row.last_success_at,
        unread: unreadWindow(link, blocked, today),
      };
    });
  }

  private assertOutsideTransaction(): void {
    if (getActiveScopedManager())
      throw new Error(
        "Use stored SimpleFIN reads outside an active database transaction",
      );
  }
}
