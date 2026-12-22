import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { returnedRows } from "../common/db/query-result";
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
   * at once. Saving the time already stored changes nothing, so it cannot claim
   * an occurrence that is due and about to run.
   */
  async setTime(userId: string, time: string): Promise<BankSyncScheduleView> {
    return withScopedDb(this.dataSource, async (m) => {
      const changed = returnedRows<{ user_id: string }>(
        await m.query(
          `INSERT INTO user_preferences (user_id, bank_sync_time)
           VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE
              SET bank_sync_time = EXCLUDED.bank_sync_time,
                  updated_at = CURRENT_TIMESTAMP
            WHERE user_preferences.bank_sync_time
                  IS DISTINCT FROM EXCLUDED.bank_sync_time
           RETURNING user_id`,
          [userId, time],
        ),
      );
      const timezone = await getEffectiveTimezoneOfUser(m, userId);
      if (changed.length > 0) {
        await this.jobClaims.claimOnce(
          JobClaimType.BankSyncDaily,
          userId,
          lastDailySyncOccurrence(time, timezone, new Date()).key,
        );
      }
      return { time, timezone };
    });
  }
}
