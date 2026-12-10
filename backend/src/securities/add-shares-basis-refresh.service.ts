import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { withSystemContext, withUserContext } from "../common/db/with-context";
import {
  FetchSyncJob,
  FetchSyncService,
} from "../common/jobs/fetch-sync.service";
import { HoldingScope, HoldingsService } from "./holdings.service";
import { invalidatePortfolioSummary } from "./portfolio-summary-memo";

/**
 * How long one replica holds the refresh without finishing it. A rebuild is
 * database work only, one transaction per user, so an hour is far beyond any
 * real run; a replica killed mid-refresh hands the job back by expiry alone.
 */
export const ADD_SHARES_BASIS_REFRESH_LEASE_MS = 60 * 60 * 1000;

/** What one refresh did, across every user. */
export interface AddSharesBasisRefreshSummary {
  /** Users holding a priced Add Shares row. */
  users: number;
  /** Positions (account, security) rebuilt. */
  positions: number;
  /** Users whose rebuild failed; the job stays owed for them. */
  failedUsers: number;
}

/**
 * The one-time rebuild that brings stored holdings in line with the Add Shares
 * cost-basis rule (issue #2964, decision 4 of
 * `docs/future-plans/add-shares-cost-basis.md`).
 *
 * From this release a priced `ADD_SHARES` row states its cost basis on every
 * replay. The live replays (gains, lots, reports) pick that up on their next
 * read, but `holdings.average_cost` is a stored projection that changes only
 * when the ledger fold rewrites it, so until then the holdings page and the
 * live replays would disagree about every position holding such a row
 * (INV-HOLDING-002). This rewrites exactly those positions, through the same
 * door every ledger write uses (`rebuildScopesFromTransactions`, under the
 * holdings lock), and nothing else: an unrelated position in the same account
 * keeps its stored row.
 *
 * **Once per deployment, not per boot.** `fetch_sync`'s
 * `FetchSyncJob.AddSharesBasisRefresh` row is the marker, as it is for the
 * rate-history upgrade sweep: `withLease` stamps `last_success_at` when every
 * user was rebuilt, `hasSucceeded` reads it, and a retired job costs one
 * `SELECT` per boot. A run in which any user failed throws inside the lease,
 * so the job stays owed and the next boot runs it again.
 *
 * **Safe to repeat.** A rebuild is a projection of the ledger, not a delta: a
 * second run over an unchanged ledger writes the figures the first did. Two
 * replicas cannot run it at once (the lease), and a ledger write racing it
 * takes the same holdings lock, so whichever commits second rebuilds from the
 * other's rows.
 *
 * Identity: the enumeration and the lease are deployment-wide
 * (`withSystemContext`); each user's rebuild runs under that user's own
 * identity (`withUserContext`), so its "today" is theirs and RLS scopes it to
 * their rows. One user's failure is logged and the next user is still rebuilt.
 */
@Injectable()
export class AddSharesBasisRefreshService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AddSharesBasisRefreshService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly fetchSync: FetchSyncService,
    private readonly holdingsService: HoldingsService,
  ) {}

  onApplicationBootstrap(): void {
    // Deliberately not awaited: boot does not wait on a data refresh.
    void this.refreshSafely("startup");
  }

  /** {@link refreshIfOwed}, with nothing escaping. */
  async refreshSafely(trigger: string): Promise<void> {
    try {
      await this.refreshIfOwed(trigger);
    } catch (error: unknown) {
      this.logger.warn(
        `Add Shares cost-basis holdings refresh (${trigger}) did not finish: ${describe(error)}`,
      );
    }
  }

  /**
   * Run the refresh unless it has already finished, under the deployment-wide
   * lease. Returns its summary, or `null` when it was not owed or another
   * replica holds it. Rejects when a user's rebuild failed, after `withLease`
   * has recorded that in `fetch_sync`.
   */
  async refreshIfOwed(
    trigger: string,
  ): Promise<AddSharesBasisRefreshSummary | null> {
    const job = FetchSyncJob.AddSharesBasisRefresh;
    if (await withSystemContext(() => this.fetchSync.hasSucceeded(job))) {
      return null;
    }

    let summary: AddSharesBasisRefreshSummary | null = null;
    // Around the whole `withLease` call: the claim and the success stamp are
    // database access too (docs/backend/cron-and-background-work.md).
    const held = await withSystemContext(() =>
      this.fetchSync.withLease(
        job,
        ADD_SHARES_BASIS_REFRESH_LEASE_MS,
        async () => {
          // A replica that finished between the read above and this claim has
          // already released the lease; re-read under it.
          if (await this.fetchSync.hasSucceeded(job)) return;
          summary = await this.refresh(trigger);
          if (summary.failedUsers > 0) {
            // Thrown so `withLease` leaves `last_success_at` unset.
            throw new Error(
              `${summary.failedUsers} user(s) could not be rebuilt; the next ` +
                `start will try again`,
            );
          }
        },
      ),
    );
    if (!held) {
      this.logger.log(
        `Add Shares cost-basis holdings refresh (${trigger}) is being done by another replica`,
      );
    }
    return summary;
  }

  /** Rebuild every position holding a priced Add Shares row, one user at a time. */
  private async refresh(
    trigger: string,
  ): Promise<AddSharesBasisRefreshSummary> {
    const scopesByUser = await withSystemContext(() =>
      withScopedDb(this.dataSource, async (m) => {
        // The rows `isUnknownCostShareMovement` reads as priced: an ADD_SHARES
        // whose price is positive. Rows as records, so this includes VOID: it
        // only picks the positions to rebuild, and rebuilding one whose only
        // such row is VOID rewrites the figures it already holds.
        const rows: Array<{
          user_id: string;
          account_id: string;
          security_id: string;
        }> = await m.query(
          `SELECT DISTINCT user_id, account_id, security_id
             FROM investment_transactions
            WHERE action = 'ADD_SHARES'
              AND price > 0
              AND security_id IS NOT NULL
            ORDER BY user_id, account_id, security_id`,
        );
        const byUser = new Map<string, HoldingScope[]>();
        for (const row of rows) {
          const scopes = byUser.get(row.user_id) ?? [];
          scopes.push({
            accountId: row.account_id,
            securityId: row.security_id,
          });
          byUser.set(row.user_id, scopes);
        }
        return byUser;
      }),
    );

    const summary: AddSharesBasisRefreshSummary = {
      users: 0,
      positions: 0,
      failedUsers: 0,
    };
    for (const [userId, scopes] of scopesByUser) {
      try {
        await withUserContext(userId, () =>
          withScopedDb(this.dataSource, (m) =>
            this.holdingsService.rebuildScopesFromTransactions(
              userId,
              scopes,
              m,
            ),
          ),
        );
        // After the commit: the memoized valuation read the old average.
        invalidatePortfolioSummary(userId);
        summary.users++;
        summary.positions += scopes.length;
      } catch (error: unknown) {
        summary.failedUsers++;
        this.logger.warn(
          `Add Shares cost-basis holdings refresh could not rebuild user ${userId}: ${describe(error)}`,
        );
      }
    }

    this.logger.log(
      `Add Shares cost-basis holdings refresh (${trigger}) finished: ` +
        `${summary.positions} position(s) of ${summary.users} user(s) rebuilt`,
    );
    return summary;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
