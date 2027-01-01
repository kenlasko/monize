import { Injectable, Logger } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { getActiveScopedManager, withScopedDb } from "../common/db/scoped-db";
import { affectedRowCount } from "../common/db/query-result";
import { EncryptionService } from "../common/encryption/encryption.service";

/**
 * How long a SimpleFIN download may answer a preview or its confirmation
 * (issue #3134). Within it the data Monize already paid a request for is
 * reused; past it the next read downloads again.
 */
export const SIMPLEFIN_READ_REUSE_HOURS = 24;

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
export type StoredReadUse = "preview" | "confirmation";

/** A complete read: SimpleFIN's raw Account Set responses, one per window, in order. */
export interface SimplefinStoredRead {
  /** When SimpleFIN sent it (ISO 8601). */
  fetchedAt: string;
  payloads: unknown[];
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown error";
}

interface StoredRow {
  id: string;
  payload_enc: string;
  fetched_at: Date;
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
   * The newest unexpired read of this credential and access URL covering the
   * range, or null. It does not answer a preview when a newer read that runs up
   * to the present covers part of the range: a daily sync reads a few days and a
   * review many more, and the older, wider read lacks what the sync found since.
   * A confirmation reads what its preview read, so it takes that one. A read that cannot be looked up or decrypted is null too:
   * the caller downloads instead.
   */
  async find(
    key: SimplefinReadKey,
    range: SimplefinReadRange,
    use: StoredReadUse = "preview",
  ): Promise<SimplefinStoredRead | null> {
    this.assertOutsideTransaction();
    let rows: StoredRow[];
    try {
      rows = await withScopedDb(
        this.dataSource,
        (m) =>
          m.query(
            `SELECT r.id, r.payload_enc, r.fetched_at
               FROM bank_sync_simplefin_reads r
              WHERE r.user_id = $1 AND r.credential_id = $2 AND r.access_url_hash = $3
                AND r.fetched_at > clock_timestamp() - make_interval(hours => $6)
                AND r.date_from <= $4::date
                AND (r.date_to >= $5::date OR r.reaches_present)
                AND (r.padded OR NOT $7::boolean)
                AND ($8::boolean OR NOT EXISTS (
                  SELECT 1 FROM bank_sync_simplefin_reads n
                   WHERE n.user_id = r.user_id
                     AND n.credential_id = r.credential_id
                     AND n.access_url_hash = r.access_url_hash
                     AND n.fetched_at > r.fetched_at
                     AND (n.padded OR NOT $7::boolean)
                     AND n.reaches_present
                     AND n.date_from <= $5::date))
              ORDER BY r.fetched_at DESC
              LIMIT 1`,
            [
              key.userId,
              key.credentialId,
              key.accessUrlHash,
              range.dateFrom,
              range.dateTo,
              SIMPLEFIN_READ_REUSE_HOURS,
              range.padded,
              use === "confirmation",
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
      return { fetchedAt: row.fetched_at.toISOString(), payloads };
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
   * itself). Answers when it was stored, or null when it was not (too large,
   * or the store failed: the read it was handed is still good for the
   * operation that made it, so a failure here is logged, never thrown).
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
  ): Promise<string | null> {
    this.assertOutsideTransaction();
    try {
      const serialized = JSON.stringify(payloads);
      const ciphertext =
        serialized.length > SIMPLEFIN_STORED_READ_MAX_CHARS
          ? null
          : this.encryption.encrypt(serialized);
      return await withScopedDb(this.dataSource, async (m) => {
        if (!(await this.lockOwner(m, key))) return null;
        await this.dropSuperseded(m, key, range, reachesPresent);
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
          if (await this.lockOwner(m, key))
            await this.dropSuperseded(m, key, range, reachesPresent);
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
   * Delete every expired read, of every user. The caller seeds a system
   * context (the hourly purge in `BankSyncCronService`); the delete's only
   * predicate is the age, so a second replica finds nothing left.
   */
  async purgeExpired(): Promise<number> {
    const deleted: unknown = await withScopedDb(this.dataSource, (m) =>
      m.query(
        `DELETE FROM bank_sync_simplefin_reads
          WHERE fetched_at <= clock_timestamp() - make_interval(hours => $1)`,
        [SIMPLEFIN_READ_REUSE_HOURS],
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
   * when the credential is gone: there is nothing to store a read for.
   */
  private async lockOwner(
    m: EntityManager,
    key: SimplefinReadKey,
  ): Promise<boolean> {
    await m.query("SELECT id FROM users WHERE id = $1 FOR KEY SHARE", [
      key.userId,
    ]);
    const held: { id: string }[] = await m.query(
      "SELECT id FROM bank_sync_credentials WHERE id = $1 AND user_id = $2 FOR KEY SHARE",
      [key.credentialId, key.userId],
    );
    return held.length > 0;
  }

  private async dropSuperseded(
    m: EntityManager,
    key: SimplefinReadKey,
    range: SimplefinReadRange,
    reachesPresent: boolean,
  ): Promise<void> {
    await m.query(
      `DELETE FROM bank_sync_simplefin_reads
        WHERE user_id = $1 AND credential_id = $2
          AND (access_url_hash <> $3
            OR fetched_at <= clock_timestamp() - make_interval(hours => $7)
            OR (date_from >= $4::date AND (date_to <= $5::date OR $6::boolean)
              AND ($8::boolean OR NOT padded)))`,
      [
        key.userId,
        key.credentialId,
        key.accessUrlHash,
        range.dateFrom,
        range.dateTo,
        reachesPresent,
        SIMPLEFIN_READ_REUSE_HOURS,
        range.padded,
      ],
    );
  }

  private assertOutsideTransaction(): void {
    if (getActiveScopedManager())
      throw new Error(
        "Use stored SimpleFIN reads outside an active database transaction",
      );
  }
}
