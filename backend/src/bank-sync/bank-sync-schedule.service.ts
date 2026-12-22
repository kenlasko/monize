import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  JobClaimService,
  JobClaimType,
} from "../common/jobs/job-claim.service";
import { getEffectiveTimezoneOfUser } from "../common/users-by-timezone.util";
import type { BankSyncScheduleView } from "./bank-sync.types";
import {
  dailySyncLocalTime,
  lastDailySyncOccurrence,
} from "./daily-sync-schedule";

/**
 * The time of day a user's daily bank sync runs (docs/specs/bank-sync.md
 * section 8): read for the settings page, and changed from it. The zone is the
 * stored one the cron schedules by, never this request's, so what is shown is
 * what runs.
 */
@Injectable()
export class BankSyncScheduleService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly jobClaims: JobClaimService,
  ) {}

  async get(userId: string): Promise<BankSyncScheduleView> {
    return withScopedDb(this.dataSource, async (m) => {
      const rows: { bank_sync_time: string | null }[] = await m.query(
        `SELECT bank_sync_time FROM user_preferences WHERE user_id = $1`,
        [userId],
      );
      const timezone = await getEffectiveTimezoneOfUser(m, userId);
      return {
        time: dailySyncLocalTime(
          rows[0]?.bank_sync_time ?? null,
          timezone,
          new Date(),
        ),
        timezone,
      };
    });
  }

  /**
   * Choose the time. The new schedule starts with its next occurrence: the one
   * already past is claimed in the same transaction, or the catch-up of a
   * missed sync would take moving the time to earlier today for a miss and sync
   * at once. Not when the old schedule's own occurrence never ran, though: a
   * sync it may still owe must not be lost to the change, so nothing past is
   * left claimed and the next look decides, account by account. That holds
   * through any number of changes in a row, back to the first time included.
   * Saving the time already stored changes nothing.
   */
  async setTime(userId: string, time: string): Promise<BankSyncScheduleView> {
    return withScopedDb(this.dataSource, async (m) => {
      const stored: { bank_sync_time: string | null }[] = await m.query(
        `SELECT bank_sync_time FROM user_preferences WHERE user_id = $1 FOR UPDATE`,
        [userId],
      );
      const previous = stored[0]?.bank_sync_time ?? null;
      const timezone = await getEffectiveTimezoneOfUser(m, userId);
      if (previous === time) return { time, timezone };

      await m.query(
        `INSERT INTO user_preferences (user_id, bank_sync_time)
         VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE
            SET bank_sync_time = EXCLUDED.bank_sync_time,
                updated_at = CURRENT_TIMESTAMP`,
        [userId, time],
      );
      const now = new Date();
      const old = lastDailySyncOccurrence(previous, timezone, now);
      // Winning the old occurrence says no replica has run it. It was only
      // asked, so it is handed back: the time may be changed back to it.
      if (await this.claim(userId, old.key)) {
        await this.jobClaims.releasePermanentClaim(
          JobClaimType.BankSyncDaily,
          userId,
          old.key,
        );
      } else {
        await this.claim(
          userId,
          lastDailySyncOccurrence(time, timezone, now).key,
        );
      }
      return { time, timezone };
    });
  }

  private claim(userId: string, key: string): Promise<boolean> {
    return this.jobClaims.claimOnce(JobClaimType.BankSyncDaily, userId, key);
  }
}
