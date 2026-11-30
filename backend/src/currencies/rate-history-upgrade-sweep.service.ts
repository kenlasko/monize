import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { withSystemContext, withUserContext } from "../common/db/with-context";
import {
  FetchSyncJob,
  FetchSyncService,
} from "../common/jobs/fetch-sync.service";
import {
  NetWorthService,
  recalculateAccountsInBackground,
} from "../net-worth/net-worth.service";
import { invalidatePortfolioSummary } from "../securities/portfolio-summary-memo";
import { RateHistoryCatchUpService } from "./rate-history-catch-up.service";

/**
 * How long one replica holds the sweep.
 *
 * Longer than a sweep is expected to take (each currency's fill is bounded by
 * `RATE_HISTORY_CATCH_UP_MAX_ROUNDS` rounds of `GAP_FILL_BUDGET_MS`, and pairs
 * are shared, so a second user of a pair finds little left to fetch), and
 * shorter than the daily retry, so a replica killed mid-sweep never blocks the
 * next tick: the expiry alone hands the job back.
 */
export const RATE_HISTORY_SWEEP_LEASE_MS = 3 * 60 * 60 * 1000;

/** The label every log line of the sweep's fills carries. */
const SWEEP_LABEL = "Post-upgrade";

/** What one sweep did, across every user. */
export interface RateHistorySweepSummary {
  /** Users with at least one foreign currency in their accounts. */
  users: number;
  /** Currency pairs checked, one per user and foreign currency. */
  pairs: number;
  /** Rates stored. */
  stored: number;
  /** Pairs that stopped on an outage or a fault; a retry may fill them. */
  interrupted: number;
  /** Users whose sweep failed before their pairs were checked. */
  failedUsers: number;
}

/**
 * The one-time pass that gives every existing foreign-currency account the FX
 * history it needs (issue #2640).
 *
 * An import, a bank sync and a backup restore pull the rate history of the
 * accounts they write (`RateHistoryCatchUpService`, issues #2186 and #2226), but
 * accounts written before that existed never had it pulled: a deployment that
 * upgrades has years of transactions in a foreign currency whose stored rates
 * may begin on the day the daily refresh first ran. This runs the same fill,
 * once, for every user's accounts, and says what it did only in the log.
 *
 * **Once per deployment, not per boot.** `fetch_sync`'s
 * `FetchSyncJob.RateHistoryUpgradeSweep` row is the marker: its
 * `last_success_at`, stamped by `withLease` when a sweep finished with nothing
 * left that a retry could fill, retires the job, after which a boot and each
 * daily tick cost one `SELECT`. A fresh install runs it once over no accounts
 * and is done. A sweep the provider did not fully answer, or a replica killed
 * mid-sweep, leaves the job owed: the next boot or the daily retry runs it
 * again, and a pair already filled plans nothing (`exchange_rate_coverage`),
 * so a retry costs only what is still missing. A pair no provider carries is a
 * refusal, not an outage, and does not hold the job open.
 *
 * **One replica at a time.** The lease is a cost control, as for every
 * `fetch_sync` job: the writes are idempotent upserts, so a second replica
 * sweeping beside the first would only spend the provider budget twice.
 *
 * Identity: the enumeration and the lease are deployment-wide
 * (`withSystemContext`); each user's fill runs under that user's own identity
 * (`withUserContext`), whose reporting currency and data decide the pairs and
 * spans, exactly as their own import's would. One user's failure is logged and
 * the next user is still swept. A user whose fill stored rates has their
 * accounts' net worth recomputed afterwards, as a restore's does.
 *
 * Registered in `NetWorthModule` rather than `CurrenciesModule`, because it
 * needs `NetWorthService` and that module already imports this one's.
 */
@Injectable()
export class RateHistoryUpgradeSweepService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RateHistoryUpgradeSweepService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly fetchSync: FetchSyncService,
    private readonly catchUp: RateHistoryCatchUpService,
    private readonly netWorth: NetWorthService,
  ) {}

  onApplicationBootstrap(): void {
    // Deliberately not awaited: Nest awaits bootstrap hooks inside
    // `app.listen()`, and a sweep spends minutes on the provider.
    void this.sweepSafely("startup");
  }

  /**
   * The retry, for a sweep the provider did not fully answer or a replica that
   * died holding the lease. One `SELECT` a day once the job is retired.
   */
  @Cron("0 35 4 * * *")
  async sweepOnSchedule(): Promise<void> {
    await this.sweepSafely("daily retry");
  }

  /** {@link sweepIfOwed}, with nothing escaping. */
  async sweepSafely(trigger: string): Promise<void> {
    try {
      await this.sweepIfOwed(trigger);
    } catch (error: unknown) {
      this.logger.warn(
        `Rate history upgrade sweep (${trigger}) did not finish: ${describe(error)}`,
      );
    }
  }

  /**
   * Run the sweep unless it has already finished, under the deployment-wide
   * lease. Returns its summary, or `null` when it was not owed or another
   * replica holds it. Rejects when the sweep left a pair a retry may still
   * fill, after `withLease` has recorded that in `fetch_sync`.
   */
  async sweepIfOwed(trigger: string): Promise<RateHistorySweepSummary | null> {
    const job = FetchSyncJob.RateHistoryUpgradeSweep;
    if (await withSystemContext(() => this.fetchSync.hasSucceeded(job))) {
      return null;
    }

    let summary: RateHistorySweepSummary | null = null;
    // The wrapper goes around the whole `withLease` call: the claim and the
    // success stamp are database access too (docs/backend/cron-and-background-work.md).
    const held = await withSystemContext(() =>
      this.fetchSync.withLease(job, RATE_HISTORY_SWEEP_LEASE_MS, async () => {
        // A replica that finished between the read above and this claim has
        // already released the lease; re-read under it so the sweep does not
        // run a second time.
        if (await this.fetchSync.hasSucceeded(job)) return;
        summary = await this.sweep(trigger);
        if (summary.interrupted > 0 || summary.failedUsers > 0) {
          // Thrown so `withLease` records the failure and leaves
          // `last_success_at` unset: the job stays owed.
          throw new Error(
            `${summary.interrupted} currency pair(s) and ${summary.failedUsers} ` +
              `user(s) could not be completed; the next start or the daily ` +
              `retry will try again`,
          );
        }
      }),
    );
    if (!held) {
      this.logger.log(
        `Rate history upgrade sweep (${trigger}) is being done by another replica`,
      );
    }
    return summary;
  }

  /**
   * Fill every user's foreign-currency rate history, one user at a time.
   *
   * Every user owning an account is visited: which currencies are foreign
   * depends on each user's own reporting currency, and `catchUp` works that out
   * the same way an import does (the accounts' currencies and their non-void
   * trades' securities', against the user's default currency).
   */
  private async sweep(trigger: string): Promise<RateHistorySweepSummary> {
    this.logger.log(
      `Rate history upgrade sweep (${trigger}): checking the exchange rate ` +
        `history of every account in a currency other than its owner's default`,
    );
    const userIds = await withSystemContext(() =>
      withScopedDb(this.dataSource, async (m) => {
        const rows: Array<{ user_id: string }> = await m.query(
          `SELECT DISTINCT user_id FROM accounts ORDER BY user_id`,
        );
        return rows.map((row) => row.user_id);
      }),
    );

    const summary: RateHistorySweepSummary = {
      users: 0,
      pairs: 0,
      stored: 0,
      interrupted: 0,
      failedUsers: 0,
    };
    for (const userId of userIds) {
      try {
        const outcome = await withUserContext(userId, async () => {
          const accountIds = await withScopedDb(this.dataSource, async (m) => {
            const rows: Array<{ id: string }> = await m.query(
              `SELECT id FROM accounts WHERE user_id = $1 ORDER BY id`,
              [userId],
            );
            return rows.map((row) => row.id);
          });
          const filled = await this.catchUp.catchUp(
            userId,
            accountIds,
            SWEEP_LABEL,
          );
          if (filled.stored > 0) this.refreshDerived(userId, accountIds);
          return filled;
        });
        if (outcome.currencies.length === 0) continue;
        summary.users++;
        summary.pairs += outcome.currencies.length;
        summary.stored += outcome.stored;
        summary.interrupted += outcome.interrupted.length;
        this.logger.log(
          `Rate history upgrade sweep: user ${userId} checked ` +
            `${outcome.currencies.join(", ")} against ${outcome.reporting}, ` +
            `stored ${outcome.stored} rate(s)` +
            (outcome.interrupted.length > 0
              ? `; ${outcome.interrupted.join(", ")} did not finish`
              : ""),
        );
      } catch (error: unknown) {
        summary.failedUsers++;
        this.logger.warn(
          `Rate history upgrade sweep could not check user ${userId}: ${describe(error)}`,
        );
      }
    }

    this.logger.log(
      `Rate history upgrade sweep (${trigger}) finished: ${summary.users} ` +
        `user(s), ${summary.pairs} currency pair(s), ${summary.stored} rate(s) ` +
        `stored`,
    );
    return summary;
  }

  /**
   * What a restore's fill does once it stored rates: the month-end snapshots
   * and the memoized valuation were converted without them. In the background,
   * like every bulk recalc; still under the caller's user context.
   */
  private refreshDerived(userId: string, accountIds: readonly string[]): void {
    invalidatePortfolioSummary(userId);
    recalculateAccountsInBackground(
      this.netWorth,
      userId,
      accountIds,
      (accountId, err) =>
        this.logger.warn(
          `${SWEEP_LABEL} net worth recalc failed for account ${accountId}: ${err.message}`,
        ),
    );
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
