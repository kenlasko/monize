import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import {
  runOutsideActiveScopedManager,
  withScopedDb,
} from "../common/db/scoped-db";
import { withSystemContext } from "../common/db/with-context";
import { getRequestContext } from "../common/request-context";

/**
 * How long a loaded copy of the opt-in set is trusted before it is re-read.
 *
 * The replica that saves a preference updates its own copy at once
 * (`setForUser`); another replica learns of it within this window.
 */
export const EXTERNAL_LOOKUP_POLICY_TTL_MS = 60_000;

/**
 * Whether the server may go to the internet for a value -- a security quote or
 * price history, an exchange rate, a bond series, a news thumbnail, a favicon.
 *
 * Off by default: allowed only while both `user_preferences.allow_external_lookups`
 * and the master switch `internet_access_enabled` are on, and both are false
 * until the user turns them on in Settings. While either is off the app works
 * from the prices and rates the user enters by hand.
 *
 * Who is asking decides the answer:
 *   - a request or a per-user job (`userId` in the ambient context): that
 *     user's own preference;
 *   - a deployment-wide job (system context, or no context at all): allowed
 *     while at least one user has opted in, since the job serves them. Callers
 *     that select per-owner rows narrow to `enabledUserIds()` themselves (the
 *     security price refresh does).
 *
 * The answer is synchronous because the gate sits inside
 * `ProviderHealthService.assertAvailable`, which every outbound market-data
 * client already calls before its request. It reads an in-memory copy of the
 * opted-in user ids, loaded at boot and re-read in the background once it is
 * older than `EXTERNAL_LOOKUP_POLICY_TTL_MS`. Until the first load succeeds
 * every lookup is refused: a failure to read the preference fails closed.
 */
@Injectable()
export class ExternalLookupPolicy implements OnApplicationBootstrap {
  private readonly logger = new Logger(ExternalLookupPolicy.name);

  /** Users with the master switch and online lookups both on. */
  private enabledUsers: ReadonlySet<string> | null = null;
  /** Users with the master internet switch on. */
  private internetUsers: ReadonlySet<string> | null = null;
  private loadedAt = 0;
  private loading: Promise<void> | null = null;

  /**
   * @param now injected clock for the TTL. `@Optional()` is load-bearing, for
   *   the same reason as on `ProviderHealthService`: the emitted param type is
   *   `Function`, which Nest cannot resolve.
   */
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly now: () => number = Date.now,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.refresh();
  }

  /** Whether the caller in the ambient context may make an outbound lookup. */
  isAllowed(): boolean {
    this.refreshIfStale();
    const users = this.enabledUsers;
    if (users === null) return false;
    const context = getRequestContext();
    if (context?.userId && !context.system) {
      return users.has(context.userId);
    }
    return users.size > 0;
  }

  /** Whether one named user has opted in (for a job that knows the owner). */
  isAllowedForUser(userId: string): boolean {
    this.refreshIfStale();
    return this.enabledUsers?.has(userId) ?? false;
  }

  /**
   * Whether one user has the master internet switch on, for a background job
   * that reaches the internet on that user's behalf (the receipt mailbox
   * poll). False before the first load.
   */
  isInternetAllowedForUser(userId: string): boolean {
    this.refreshIfStale();
    return this.internetUsers?.has(userId) ?? false;
  }

  /** The users who have opted in, or an empty set before the first load. */
  enabledUserIds(): ReadonlySet<string> {
    this.refreshIfStale();
    return this.enabledUsers ?? new Set<string>();
  }

  /**
   * Record a user's new choice on this replica immediately, after the
   * preference write committed. Other replicas pick it up on their next
   * re-read.
   */
  setForUser(
    userId: string,
    choice: { internetAccess: boolean; lookups: boolean },
  ): void {
    const lookups = new Set(this.enabledUsers ?? []);
    const internet = new Set(this.internetUsers ?? []);
    if (choice.internetAccess) internet.add(userId);
    else internet.delete(userId);
    if (choice.internetAccess && choice.lookups) lookups.add(userId);
    else lookups.delete(userId);
    this.enabledUsers = lookups;
    this.internetUsers = internet;
  }

  /** Re-read the opt-in set now. Never throws; a failure keeps the last copy. */
  refresh(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private refreshIfStale(): void {
    if (this.loading) return;
    // `loadedAt` is stamped when a read starts, so a failing database is
    // asked once per TTL, not once per gate check.
    if (this.now() - this.loadedAt < EXTERNAL_LOOKUP_POLICY_TTL_MS) return;
    // Fire and forget: the caller is a synchronous gate. The read runs on its
    // own connection, never inside whatever transaction the caller holds.
    void this.refresh();
  }

  private async load(): Promise<void> {
    // Stamped before the read so a failing database is retried once per TTL,
    // not on every gate check.
    const startedAt = this.now();
    this.loadedAt = startedAt;
    try {
      const rows = await runOutsideActiveScopedManager(() =>
        withSystemContext(() =>
          withScopedDb(this.dataSource, (manager) =>
            manager.query(
              "SELECT user_id, allow_external_lookups FROM user_preferences WHERE internet_access_enabled = $1",
              [true],
            ),
          ),
        ),
      );
      const online = rows as Array<{
        user_id: string;
        allow_external_lookups: boolean;
      }>;
      this.internetUsers = new Set(online.map((row) => row.user_id));
      this.enabledUsers = new Set(
        online
          .filter((row) => row.allow_external_lookups === true)
          .map((row) => row.user_id),
      );
    } catch (error) {
      this.logger.warn(
        `Could not read the internet lookup preference; lookups stay ${
          this.enabledUsers === null ? "off" : "as last read"
        }: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
