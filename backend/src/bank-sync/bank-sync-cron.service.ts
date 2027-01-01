import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from "@nestjs/common";
import { I18nService } from "nestjs-i18n";
import { withTranslationLocale } from "../i18n/translate";
import {
  getEffectiveTimezoneOfUser,
  resolveStoredTimezone,
} from "../common/users-by-timezone.util";
import {
  requestContextStorage,
  getRequestContext,
} from "../common/request-context";
import { UserPreference } from "../users/entities/user-preference.entity";
import { resolveUserEmailLocale } from "../i18n/resolve-user-email-locale";
import { Cron } from "@nestjs/schedule";
import { DataSource } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";
import {
  withRequestSource,
  withSystemContext,
  withUserContext,
} from "../common/db/with-context";
import {
  JobClaimService,
  JobClaimType,
} from "../common/jobs/job-claim.service";
import {
  WakeSettleService,
  afterWakeSettles,
} from "../common/jobs/wake-settle.service";
import type { BankSyncNotifySuccessMode } from "./bank-sync.constants";
import { BankSyncService } from "./bank-sync.service";
import { SimplefinReadStoreService } from "./simplefin-read-store.service";
import {
  SYNC_RUNNING_CODE,
  describeSyncFailure,
  isSyncFailureEntry,
} from "./bank-sync-errors";
import {
  BankSyncOutcomeNotifier,
  CONSENT_GONE_CODE,
} from "./bank-sync-outcome-notifier.service";
import type { BankSyncConnectionOutcome } from "./bank-sync-outcome-notifier.service";
import { notificationAccountLabel } from "./bank-sync-notifications";
import { bankAccountNeedsPreview } from "./bank-sync-views";
import {
  lastDailySyncOccurrence,
  missedOccurrence,
} from "./daily-sync-schedule";
import type { DailySyncOccurrence } from "./daily-sync-schedule";

/**
 * How long after a start the first look waits. Monize for Windows starts with
 * the PC, before its network is up, and a sync that fails has still spent the
 * day's claim.
 */
export const STARTUP_SETTLE_MS = 60_000;

/**
 * The daily bank sync (docs/specs/bank-sync.md section 8), once a day at the
 * time each user chose, or 05:17 UTC (`daily-sync-schedule.ts`).
 *
 * **A sync missed while Monize was not running is caught up.** Nothing here
 * depends on the process being up at the chosen minute: every five minutes, and
 * a minute after a start, the job asks which users' newest occurrence has not
 * been synced yet. That occurrence is at most a day old, so a PC that was off
 * for a week syncs once. An account that already synced since its occurrence
 * fell due (by hand, or by its first import) is not read again, so opening
 * Monize and pressing "Sync all banks" does not spend a second read.
 *
 * Every replica fires every cron, so what stops a second replica syncing the
 * same user is the claim: `claimOnce(BankSyncDaily, userId, <occurrence>)`, a
 * permanent `INSERT ... ON CONFLICT DO NOTHING RETURNING` row that one replica
 * wins per user per occurrence. It is deliberately not handed back on failure: a
 * retry the same day would spend the bank's unattended-access allowance
 * (PSD2 allows about four reads a day), and the next day's window re-reads a
 * week, so a failed day is caught up.
 *
 * The shape is the ordinary out-of-request one: `withSystemContext` for the
 * cross-user fan-out, `withUserContext(userId)` around each user's whole body
 * -- the claim included, because a job claim is database access too -- and a
 * failure of one account or one user is logged and the loop continues.
 *
 * **Nothing imports a bank account that still needs its preview** (spec section
 * 7a): such an account is left out, never read from the bank, until
 * the person has confirmed its first import. Each connection's outcome is then
 * reported through `BankSyncOutcomeNotifier` (docs/specs/bank-sync-
 * notifications.md section 5): the day's result is written after the connection's
 * accounts have all been tried, and a connection whose consent the bank ended
 * stops being read for the rest of the run.
 */
@Injectable()
export class BankSyncCronService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(BankSyncCronService.name);
  private running = false;
  private settling = false;
  private startupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly jobClaims: JobClaimService,
    private readonly bankSync: BankSyncService,
    private readonly notifier: BankSyncOutcomeNotifier,
    private readonly storedReads: SimplefinReadStoreService,
    @Optional() private readonly i18n?: I18nService,
    @Optional() private readonly wakeSettle?: WakeSettleService,
  ) {}

  /**
   * Delete the stored SimpleFIN downloads past their 24 hours of reuse, of
   * every user (issue #3134). A cross-user delete by age alone, so it runs
   * under a system context and a second replica finds nothing left.
   */
  @Cron("41 * * * *", { timeZone: "UTC" })
  async purgeExpiredReads(): Promise<void> {
    try {
      const purged = await withSystemContext(() =>
        this.storedReads.purgeExpired(),
      );
      if (purged > 0)
        this.logger.log(
          `Purged ${purged} expired stored SimpleFIN download(s)`,
        );
    } catch (error) {
      this.logger.error(
        `Could not purge expired stored SimpleFIN downloads: ${describeSyncFailure(error)}`,
      );
    }
  }

  onApplicationBootstrap(): void {
    // A flag the timer clears, never a comparison with the wall clock: a timer
    // may fire a little early by that clock, and a PC corrects it after boot.
    this.settling = true;
    this.startupTimer = setTimeout(() => {
      this.settling = false;
      void this.runDueSyncs();
    }, STARTUP_SETTLE_MS);
    // Never what keeps the process alive.
    this.startupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
  }

  /**
   * One look for due syncs. It stands down until the start has settled, and
   * while an earlier look is still working through its users (the claims would
   * keep the two apart; there is only nothing to gain from both).
   */
  @Cron("2-59/5 * * * *", { timeZone: "UTC" })
  async runDueSyncs(): Promise<void> {
    if (this.running || this.settling) return;
    this.running = true;
    try {
      await afterWakeSettles(this.wakeSettle, "Daily bank sync", () =>
        this.handleDailySync(),
      );
    } finally {
      this.running = false;
    }
  }

  /** Sync every user whose newest occurrence has not been synced yet. */
  async handleDailySync(): Promise<void> {
    let due: DueUser[];
    try {
      due = await withSystemContext(() => this.dueUsers(new Date()));
    } catch (error) {
      this.logger.error(
        `Daily bank sync could not list its users: ${describeSyncFailure(error)}`,
      );
      return;
    }

    let synced = 0;
    for (const { userId, occurrence } of due) {
      try {
        const ran = await withUserContext(userId, () =>
          withRequestSource("bank_sync", () =>
            this.syncUser(userId, occurrence),
          ),
        );
        if (ran) synced += 1;
      } catch (error) {
        this.logger.error(
          `Daily bank sync failed for user ${userId}: ${describeSyncFailure(error)}`,
        );
      }
    }
    // Every five minutes most looks find nothing to do; only a sync is news.
    if (synced > 0) {
      this.logger.log(
        `Daily bank sync: ${synced} user(s) synced by this replica`,
      );
    }
  }

  private async withUserFormats<T>(
    userId: string,
    run: () => Promise<T>,
  ): Promise<T> {
    const formats = await withScopedDb(this.dataSource, async (m) => ({
      timezone: await getEffectiveTimezoneOfUser(m, userId),
      lang: this.i18n
        ? await resolveUserEmailLocale(m.getRepository(UserPreference), userId)
        : "en",
    }));
    return requestContextStorage.run(
      { ...getRequestContext(), timezone: formats.timezone },
      () =>
        this.i18n ? withTranslationLocale(this.i18n, formats.lang, run) : run(),
    );
  }

  /**
   * The users with at least one `active`, `auto_sync` connection whose linked
   * bank account last succeeded before their newest occurrence fell due, with
   * that occurrence. Cross-user by construction, so it runs under the system
   * context and returns ids and schedules only. A cheap first pass: `syncUser`
   * decides account by account.
   */
  private async dueUsers(now: Date): Promise<DueUser[]> {
    const rows = await withScopedDb(this.dataSource, async (m) =>
      returnedRows<{
        user_id: string;
        bank_sync_time: string | null;
        timezone: string | null;
        last_client_timezone: string | null;
        oldest_success_at: Date | null;
      }>(
        await m.query(
          `SELECT c.user_id, p.bank_sync_time, p.timezone, p.last_client_timezone,
                  MIN(a.last_success_at) AS oldest_success_at
             FROM bank_sync_connections c
             JOIN bank_sync_accounts a ON a.connection_id = c.id
             LEFT JOIN user_preferences p ON p.user_id = c.user_id
            WHERE c.status = 'active'
              AND c.auto_sync = true
              AND a.account_id IS NOT NULL
            GROUP BY c.user_id, p.bank_sync_time, p.timezone, p.last_client_timezone
            ORDER BY c.user_id`,
        ),
      ),
    );
    return rows
      .map((row) => ({
        userId: row.user_id,
        oldestSuccessAt: row.oldest_success_at,
        occurrence: lastDailySyncOccurrence(
          row.bank_sync_time,
          resolveStoredTimezone(row.timezone, row.last_client_timezone) ??
            "UTC",
          now,
        ),
      }))
      .filter((user) =>
        missedOccurrence(user.oldestSuccessAt, user.occurrence),
      );
  }

  /** One user's occurrence: claim it, then every account it owes, in turn. */
  private async syncUser(
    userId: string,
    occurrence: DailySyncOccurrence,
  ): Promise<boolean> {
    // Before the claim: with nothing owed the occurrence stays unclaimed.
    const accounts = (await this.linkedAccounts(userId)).filter(
      (account) =>
        !bankAccountNeedsPreview(account) &&
        missedOccurrence(account.lastSuccessAt, occurrence),
    );
    if (accounts.length === 0) return false;

    // The formats are read first: the claim is permanent, so nothing that can
    // fail may stand between it and the banks.
    return this.withUserFormats(userId, async () => {
      const won = await this.jobClaims.claimOnce(
        JobClaimType.BankSyncDaily,
        userId,
        occurrence.key,
      );
      return won ? this.syncAccounts(userId, accounts, occurrence) : false;
    });
  }

  /**
   * Read each account, then report each connection. An account that needs its
   * preview never gets here (spec section 7a): `syncUser` leaves it out.
   */
  private async syncAccounts(
    userId: string,
    accounts: readonly LinkedBankAccount[],
    occurrence: DailySyncOccurrence,
  ): Promise<boolean> {
    return this.bankSync.withReadContext(
      userId,
      accounts.map((a) => a.id),
      async () => {
        // One outcome per connection, in the order the connections first appear.
        const outcomes = new Map<string, BankSyncConnectionOutcome>();
        for (const account of accounts) {
          let outcome = outcomes.get(account.connectionId);
          if (!outcome) {
            outcome = {
              connectionId: account.connectionId,
              institutionName: account.institutionName,
              notifySuccess: account.notifySuccess,
              validUntil: account.validUntil,
              synced: [],
              failures: [],
            };
            outcomes.set(account.connectionId, outcome);
          }

          // The bank ended this connection's session: its other accounts would be
          // refused for the same reason, and the expiry notice already says it.
          if (outcome.failures.some((f) => f.code === CONSENT_GONE_CODE))
            continue;

          // The list is as old as the accounts before this one took. The person
          // may have pressed "Sync all banks" meanwhile.
          if (!(await this.stillOwed(userId, account.id, occurrence))) continue;

          // No PSU context: nobody is at the keyboard, so the bank counts it as an
          // unattended read. The sync records its own failure on the bank account.
          const entry = await this.bankSync.syncAccountEntry(
            userId,
            account.id,
            null,
          );
          if (
            isSyncFailureEntry(entry) &&
            entry.error.code === SYNC_RUNNING_CODE
          ) {
            // A sync the person started holds the account's lease. That is not a
            // failure of the account: nothing was recorded on it, and its own
            // result is that sync's to report, so the daily run says nothing.
            this.logger.log(
              `Daily sync skipped bank account ${account.id}: another sync of it is running`,
            );
            continue;
          }
          if (isSyncFailureEntry(entry)) {
            outcome.failures.push({
              bankAccountId: account.id,
              label: notificationAccountLabel(
                account.displayName,
                account.identifierMasked,
              ),
              code: entry.error.code,
            });
          } else {
            outcome.synced.push({
              accountId: account.accountId,
              imported: entry.imported,
              skipped: entry.skipped,
              heldDuplicates: entry.heldDuplicates,
            });
          }
        }

        for (const outcome of outcomes.values()) {
          await this.notifier.report(
            userId,
            outcome,
            occurrence.day,
            occurrence.key,
          );
        }
        return true;
      },
    );
  }

  /**
   * Whether the account's last success still predates the occurrence, and no
   * row was left for a decision since the run listed its accounts: a skip does
   * not move `last_success_at`.
   */
  private async stillOwed(
    userId: string,
    bankAccountId: string,
    occurrence: DailySyncOccurrence,
  ): Promise<boolean> {
    const rows = await withScopedDb(this.dataSource, async (m) =>
      returnedRows<{
        last_success_at: Date | null;
        account_id: string | null;
        backfill_through: string | null;
        held_duplicate_count: number;
        waiting_row_count: number;
      }>(
        await m.query(
          `SELECT last_success_at, account_id, backfill_through,
                  held_duplicate_count, waiting_row_count
             FROM bank_sync_accounts
            WHERE id = $1 AND user_id = $2`,
          [bankAccountId, userId],
        ),
      ),
    );
    const row = rows[0];
    return (
      row !== undefined &&
      !bankAccountNeedsPreview({
        accountId: row.account_id,
        lastSuccessAt: row.last_success_at,
        backfillThrough: row.backfill_through,
        heldDuplicateCount: Number(row.held_duplicate_count),
        waitingRowCount: Number(row.waiting_row_count),
      }) &&
      missedOccurrence(row.last_success_at, occurrence)
    );
  }

  /** The user's linked bank accounts of active auto-sync connections, oldest first. */
  private async linkedAccounts(userId: string): Promise<LinkedBankAccount[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const rows = returnedRows<{
        id: string;
        connection_id: string;
        account_id: string;
        last_success_at: Date | null;
        backfill_through: string | null;
        held_duplicate_count: number;
        waiting_row_count: number;
        display_name: string | null;
        identifier_masked: string | null;
        institution_name: string;
        notify_success: BankSyncNotifySuccessMode;
        valid_until: Date | null;
      }>(
        await m.query(
          `SELECT a.id, a.connection_id, a.account_id, a.last_success_at, a.backfill_through, a.held_duplicate_count, a.waiting_row_count,
                  a.display_name, a.identifier_masked,
                  c.institution_name, c.notify_success, c.valid_until
             FROM bank_sync_accounts a
             JOIN bank_sync_connections c ON c.id = a.connection_id
            WHERE a.user_id = $1
              AND a.account_id IS NOT NULL
              AND c.status = 'active'
              AND c.auto_sync = true
            ORDER BY a.created_at, a.id`,
          [userId],
        ),
      );
      return rows.map((row) => ({
        id: row.id,
        connectionId: row.connection_id,
        accountId: row.account_id,
        lastSuccessAt: row.last_success_at,
        backfillThrough: row.backfill_through,
        heldDuplicateCount: Number(row.held_duplicate_count),
        waitingRowCount: Number(row.waiting_row_count),
        displayName: row.display_name,
        identifierMasked: row.identifier_masked,
        institutionName: row.institution_name,
        notifySuccess: row.notify_success,
        validUntil: row.valid_until,
      }));
    });
  }
}

/** A user the job may owe a sync, and the occurrence it would be for. */
interface DueUser {
  userId: string;
  occurrence: DailySyncOccurrence;
}

/** A linked bank account with the connection facts its notification needs. */
interface LinkedBankAccount {
  id: string;
  connectionId: string;
  accountId: string;
  lastSuccessAt: Date | null;
  backfillThrough?: string | null;
  heldDuplicateCount: number;
  waitingRowCount: number;
  displayName: string | null;
  identifierMasked: string | null;
  institutionName: string;
  notifySuccess: BankSyncNotifySuccessMode;
  validUntil: Date | null;
}
