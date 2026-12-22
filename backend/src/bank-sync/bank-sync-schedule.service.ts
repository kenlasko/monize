import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager, IsNull, Not } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  JobClaimService,
  JobClaimType,
} from "../common/jobs/job-claim.service";
import { getEffectiveTimezoneOfUser } from "../common/users-by-timezone.util";
import type { BankSyncScheduleView } from "./bank-sync.types";
import { bankAccountNeedsPreview } from "./bank-sync-views";
import {
  dailySyncLocalTime,
  lastDailySyncOccurrence,
  missedOccurrence,
} from "./daily-sync-schedule";
import type { DailySyncOccurrence } from "./daily-sync-schedule";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";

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
   * at once. Not when the old schedule still owes a sync, though: that one must
   * not be lost to the change, so the past occurrence is left for the next look
   * to run. Saving the time already stored changes nothing.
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
      // Winning the old occurrence says no replica has run it.
      const owed =
        (await this.claim(userId, old.key)) &&
        (await this.hasAccountBehind(m, userId, old));
      if (!owed) {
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

  /** Whether the daily sync owes any account of the user this occurrence. */
  private async hasAccountBehind(
    m: EntityManager,
    userId: string,
    occurrence: DailySyncOccurrence,
  ): Promise<boolean> {
    const accounts = await m.getRepository(BankSyncAccount).find({
      where: {
        userId,
        accountId: Not(IsNull()),
        connection: { status: "active", autoSync: true },
      },
    });
    return accounts.some(
      (account) =>
        !bankAccountNeedsPreview(account) &&
        missedOccurrence(account.lastSuccessAt, occurrence),
    );
  }
}
