import { Injectable, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";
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

/** A complete read: SimpleFIN's raw Account Set responses, one per window, in order. */
export interface SimplefinStoredRead {
  /** When SimpleFIN sent it (ISO 8601). */
  fetchedAt: string;
  payloads: unknown[];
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

  /** The newest unexpired read of this credential and access URL covering the range, or null. */
  async find(
    key: SimplefinReadKey,
    range: { dateFrom: string; dateTo: string },
  ): Promise<SimplefinStoredRead | null> {
    this.assertOutsideTransaction();
    const rows = await withScopedDb(
      this.dataSource,
      (m) =>
        m.query(
          `SELECT id, payload_enc, fetched_at
             FROM bank_sync_simplefin_reads
            WHERE user_id = $1 AND credential_id = $2 AND access_url_hash = $3
              AND fetched_at > clock_timestamp() - make_interval(hours => $6)
              AND date_from <= $4::date
              AND (date_to >= $5::date OR reaches_present)
            ORDER BY fetched_at DESC
            LIMIT 1`,
          [
            key.userId,
            key.credentialId,
            key.accessUrlHash,
            range.dateFrom,
            range.dateTo,
            SIMPLEFIN_READ_REUSE_HOURS,
          ],
        ) as Promise<StoredRow[]>,
    );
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
   * expired reads, its reads made with another access URL, and its reads whose
   * range this one covers. Answers when it was stored, or null when it was not
   * (too large, or the store failed: the read it was handed is still good for
   * the operation that made it, so a failure here is logged, never thrown).
   */
  async save(
    key: SimplefinReadKey,
    range: { dateFrom: string; dateTo: string },
    reachesPresent: boolean,
    payloads: readonly unknown[],
  ): Promise<string | null> {
    this.assertOutsideTransaction();
    try {
      const serialized = JSON.stringify(payloads);
      if (serialized.length > SIMPLEFIN_STORED_READ_MAX_CHARS) return null;
      const ciphertext = this.encryption.encrypt(serialized);
      return await withScopedDb(this.dataSource, async (m) => {
        await m.query(
          `DELETE FROM bank_sync_simplefin_reads
            WHERE user_id = $1 AND credential_id = $2
              AND (access_url_hash <> $3
                OR fetched_at <= clock_timestamp() - make_interval(hours => $7)
                OR (date_from >= $4::date AND (date_to <= $5::date OR $6::boolean)))`,
          [
            key.userId,
            key.credentialId,
            key.accessUrlHash,
            range.dateFrom,
            range.dateTo,
            reachesPresent,
            SIMPLEFIN_READ_REUSE_HOURS,
          ],
        );
        const inserted: { fetched_at: Date }[] = await m.query(
          `INSERT INTO bank_sync_simplefin_reads
             (user_id, credential_id, access_url_hash, date_from, date_to, reaches_present, payload_enc)
           VALUES ($1, $2, $3, $4::date, $5::date, $6, $7)
           RETURNING fetched_at`,
          [
            key.userId,
            key.credentialId,
            key.accessUrlHash,
            range.dateFrom,
            range.dateTo,
            reachesPresent,
            ciphertext,
          ],
        );
        return inserted[0].fetched_at.toISOString();
      });
    } catch (error) {
      this.logger.warn(
        `Could not store a SimpleFIN read for reuse: ${error instanceof Error ? error.name : "unknown error"}`,
      );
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

  private assertOutsideTransaction(): void {
    if (getActiveScopedManager())
      throw new Error(
        "Use stored SimpleFIN reads outside an active database transaction",
      );
  }
}
