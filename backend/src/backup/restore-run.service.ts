import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { DataSource, EntityManager, QueryFailedError } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { withSystemContext, withUserContext } from "../common/db/with-context";
import { affectedRowCount, returnedRows } from "../common/db/query-result";
import { tr } from "../i18n/translate";
import type { RestoreResult } from "./backup-format";
import { CLIENT_CLOSED_REQUEST } from "./restore-processing-gate";
import {
  ONE_RUNNING_RESTORE_INDEX,
  RestoreRun,
  RestoreRunFailureReason,
  RestoreRunStatus,
} from "./entities/restore-run.entity";

/** How often a running restore says it is still alive. */
export const RESTORE_HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * How long a running restore may go without a heartbeat before it is taken for
 * dead. Ten missed beats: the restore parses and remaps the whole file on the
 * event loop, and a beat that waits behind a long synchronous stretch must not
 * read as a dead replica.
 */
export const RESTORE_STALE_AFTER_MS = 5 * 60_000;

/** How long a finished run is kept for the client to read (issue #3077). */
export const RESTORE_RUN_RETENTION_MS = 24 * 60 * 60_000;

/** The longest refusal message stored; a refusal is a sentence, not a log. */
const MAX_ERROR_MESSAGE_LENGTH = 2000;

const UNIQUE_VIOLATION = "23505";

/** What the status routes answer with. */
export interface RestoreRunView {
  id: string;
  status: RestoreRunStatus;
  startedAt: string;
  completedAt: string | null;
  /** The restore's counters; set only when `status` is `committed`. */
  result: RestoreResult | null;
  /** Set only when `status` is `failed`. */
  failureReason: RestoreRunFailureReason | null;
  /** The refusal, translated; set only for a `refused` failure. */
  errorMessage: string | null;
}

/**
 * Fails this user's running restores whose heartbeat went stale, or every
 * user's when `scopedToUser` is false. Idempotent: the predicate matches only
 * rows still in the state being reaped, so a second replica's run changes none.
 *
 * Explained here rather than inside the template literal: a `--` comment in
 * SQL runs to the end of the line.
 */
export const reapStaleRestoresStatement = (scopedToUser: boolean): string => `
    UPDATE restore_runs
       SET status = 'failed',
           failure_reason = 'stalled',
           error_message = NULL,
           completed_at = CURRENT_TIMESTAMP
     WHERE ${scopedToUser ? "user_id = $2 AND " : ""}status = 'running'
       AND heartbeat_at < CURRENT_TIMESTAMP - make_interval(secs => $1::double precision / 1000)
    RETURNING id`;

/**
 * True when this error is the one-running-restore-per-user index refusing an
 * INSERT. Matched on the constraint name, not only the SQLSTATE, so another
 * violation is never reported as "a restore is already running".
 */
export function isRunningRestoreConflict(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as
    { code?: string; constraint?: string } | undefined;
  return (
    driver?.code === UNIQUE_VIOLATION &&
    driver?.constraint === ONE_RUNNING_RESTORE_INDEX
  );
}

/**
 * The refusal a failed restore's request would have answered with, or null when
 * the failure is not one the server describes to a client.
 *
 * Only an `HttpException` qualifies: its message was written for the person (and
 * translated by `tr`), while any other error may carry SQL, a path or a stack.
 * The one exception that is not is the queue's abandoned wait (499), whose
 * English text is for the operator's log: it is `abandoned`, with no message,
 * and the client says in its own words that the restore never started.
 */
export function describeRestoreFailure(error: unknown): {
  reason: RestoreRunFailureReason;
  message: string | null;
} {
  if (!(error instanceof HttpException)) {
    return { reason: "error", message: null };
  }
  if (error.getStatus() === CLIENT_CLOSED_REQUEST) {
    return { reason: "abandoned", message: null };
  }
  const response = error.getResponse();
  let message: string | null = null;
  if (typeof response === "string") {
    message = response;
  } else if (response && typeof response === "object") {
    const raw = (response as { message?: unknown }).message;
    if (typeof raw === "string") {
      message = raw;
    } else if (
      Array.isArray(raw) &&
      raw.length > 0 &&
      raw.every((part) => typeof part === "string")
    ) {
      message = raw.join(" ");
    }
  }
  if (message === null || message.trim().length === 0) {
    return { reason: "error", message: null };
  }
  return {
    reason: "refused",
    message: message.slice(0, MAX_ERROR_MESSAGE_LENGTH),
  };
}

function toView(row: RestoreRun): RestoreRunView {
  return {
    id: row.id,
    status: row.status,
    startedAt: new Date(row.startedAt).toISOString(),
    completedAt: row.completedAt
      ? new Date(row.completedAt).toISOString()
      : null,
    result: row.status === "committed" ? row.result : null,
    failureReason: row.status === "failed" ? row.failureReason : null,
    errorMessage: row.status === "failed" ? row.errorMessage : null,
  };
}

/**
 * The pollable status of a backup restore (issue #3077).
 *
 * A restore used to be one request that answered when the transaction
 * committed, and a reverse proxy with its own read timeout could close it first,
 * leaving the person unable to tell a running restore from a committed or a
 * failed one. The route now opens a `restore_runs` row before it starts, answers
 * 202 once the restore has passed every refusal a person can act on, and leaves
 * the outcome here for the client to poll.
 *
 * Status writes after the 202 run outside the request that started them, so
 * each seeds the owner's own `withUserContext`; the hourly sweep is genuinely
 * cross-user and seeds `withSystemContext`.
 */
@Injectable()
export class RestoreRunService {
  private readonly logger = new Logger(RestoreRunService.name);

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Open a running restore for this user, or refuse with a 409 while one is
   * already running. A running row whose replica died is failed first, in the
   * same transaction, so a restart never locks the user out of restoring.
   */
  async start(userId: string): Promise<RestoreRunView> {
    try {
      return await withScopedDb(this.dataSource, async (manager) => {
        await this.reapStaleForUser(manager, userId);
        const rows = returnedRows<{ id: string }>(
          await manager.query(
            `INSERT INTO restore_runs (user_id) VALUES ($1) RETURNING id`,
            [userId],
          ),
        );
        const row = await manager
          .getRepository(RestoreRun)
          .findOneOrFail({ where: { id: rows[0].id, userId } });
        return toView(row);
      });
    } catch (error) {
      if (isRunningRestoreConflict(error)) {
        throw new ConflictException(
          tr(
            "errors.backup.restoreAlreadyRunning",
            "A restore is already running. Wait for it to finish before starting another.",
          ),
        );
      }
      throw error;
    }
  }

  /**
   * Record how `work` ends, beating while it runs. Never rejects: the outcome
   * is in the row, and the caller has usually answered 202 long before this
   * settles, so a rejection here would be unhandled.
   */
  async track(
    userId: string,
    runId: string,
    work: Promise<RestoreResult>,
  ): Promise<void> {
    const heartbeat = setInterval(() => {
      void this.beat(userId, runId);
    }, RESTORE_HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();
    try {
      let outcome:
        { ok: true; result: RestoreResult } | { ok: false; error: unknown };
      try {
        outcome = { ok: true, result: await work };
      } catch (error) {
        outcome = { ok: false, error };
      }
      clearInterval(heartbeat);
      if (outcome.ok) {
        await this.markCommitted(userId, runId, outcome.result);
      } else {
        this.logUnexpected(userId, runId, outcome.error);
        await this.markFailed(userId, runId, outcome.error);
      }
    } catch (error) {
      // The status write itself failed. The restore's own outcome is already
      // in the log (`logUnexpected`, or the restore's own failure line); the
      // row stays `running` until its heartbeat goes stale and it is failed as
      // a stall, which is the honest answer the client gets.
      this.logger.error(
        `Could not record the outcome of restore ${runId} for user ${userId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      clearInterval(heartbeat);
    }
  }

  /**
   * After the 202 no exception filter sees the restore's failure, so one the
   * person is not told about (anything but an `HttpException`) is logged here
   * with its stack: the status row deliberately keeps none of its text.
   */
  private logUnexpected(userId: string, runId: string, error: unknown): void {
    if (error instanceof HttpException) return;
    this.logger.error(
      `Restore ${runId} for user ${userId} failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
      error instanceof Error ? error.stack : undefined,
    );
  }

  /** This user's run, or a 404. A stale running row is failed before it is read. */
  async find(userId: string, runId: string): Promise<RestoreRunView> {
    const row = await withScopedDb(this.dataSource, async (manager) => {
      await this.reapStaleForUser(manager, userId);
      return manager
        .getRepository(RestoreRun)
        .findOne({ where: { id: runId, userId } });
    });
    if (!row) {
      throw new NotFoundException(
        tr("errors.backup.restoreRunNotFound", "Restore not found"),
      );
    }
    return toView(row);
  }

  /**
   * This user's most recent run, or null. What a client that lost track of its
   * restore (a reload, a dropped connection) reads to find it again.
   */
  async latest(userId: string): Promise<RestoreRunView | null> {
    const row = await withScopedDb(this.dataSource, async (manager) => {
      await this.reapStaleForUser(manager, userId);
      return manager.getRepository(RestoreRun).findOne({
        where: { userId },
        order: { startedAt: "DESC" },
      });
    });
    return row ? toView(row) : null;
  }

  /**
   * Hourly upkeep, idempotent by predicate on every replica: fail the running
   * restores whose replica died (for a user who never asks again), and purge
   * finished runs a day after they finished (issue #3077).
   */
  @Cron(CronExpression.EVERY_HOUR)
  async sweep(): Promise<void> {
    try {
      const { reaped, purged } = await withSystemContext(() =>
        withScopedDb(this.dataSource, async (manager) => {
          const reapResult: unknown = await manager.query(
            reapStaleRestoresStatement(false),
            [String(RESTORE_STALE_AFTER_MS)],
          );
          const purgeResult: unknown = await manager.query(
            `DELETE FROM restore_runs
              WHERE status <> 'running'
                AND completed_at < CURRENT_TIMESTAMP - make_interval(secs => $1::double precision / 1000)`,
            [String(RESTORE_RUN_RETENTION_MS)],
          );
          return {
            reaped: returnedRows<{ id: string }>(reapResult),
            purged: affectedRowCount(purgeResult),
          };
        }),
      );
      if (reaped.length > 0) {
        this.logger.warn(
          `Failed ${reaped.length} stalled restore(s): ${reaped
            .map((row) => row.id)
            .join(", ")}`,
        );
      }
      if (purged > 0) {
        this.logger.log(`Purged ${purged} finished restore status row(s)`);
      }
    } catch (error) {
      // Warned and swallowed like the other sweeps: a missed run leaves rows a
      // little longer, and a throw out of a cron handler is an unhandled
      // rejection nobody reads.
      this.logger.warn(
        `Restore status sweep failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async reapStaleForUser(
    manager: EntityManager,
    userId: string,
  ): Promise<void> {
    const reaped = returnedRows<{ id: string }>(
      await manager.query(reapStaleRestoresStatement(true), [
        String(RESTORE_STALE_AFTER_MS),
        userId,
      ]),
    );
    if (reaped.length > 0) {
      this.logger.warn(
        `Failed stalled restore(s) for user ${userId}: ${reaped
          .map((row) => row.id)
          .join(", ")}`,
      );
    }
  }

  private async beat(userId: string, runId: string): Promise<void> {
    try {
      await withUserContext(userId, () =>
        withScopedDb(this.dataSource, (manager) =>
          manager.query(
            `UPDATE restore_runs SET heartbeat_at = CURRENT_TIMESTAMP
              WHERE id = $1 AND user_id = $2 AND status = 'running'`,
            [runId, userId],
          ),
        ),
      );
    } catch (error) {
      // One missed beat is not a stall; ten are, and then the row says so.
      this.logger.warn(
        `Restore ${runId} heartbeat failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Committed whatever the row said before: a restore whose replica was only
   * blocked past the stale window, and was failed as a stall, still committed,
   * and the row must not go on saying otherwise.
   */
  private async markCommitted(
    userId: string,
    runId: string,
    result: RestoreResult,
  ): Promise<void> {
    await withUserContext(userId, () =>
      withScopedDb(this.dataSource, (manager) =>
        manager.query(
          `UPDATE restore_runs
              SET status = 'committed',
                  result = $3::jsonb,
                  failure_reason = NULL,
                  error_message = NULL,
                  completed_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND user_id = $2`,
          [runId, userId, JSON.stringify(result)],
        ),
      ),
    );
  }

  /** Never overwrites a commit: a run that committed did not fail. */
  private async markFailed(
    userId: string,
    runId: string,
    error: unknown,
  ): Promise<void> {
    const { reason, message } = describeRestoreFailure(error);
    await withUserContext(userId, () =>
      withScopedDb(this.dataSource, (manager) =>
        manager.query(
          `UPDATE restore_runs
              SET status = 'failed',
                  failure_reason = $3,
                  error_message = $4,
                  completed_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND user_id = $2 AND status <> 'committed'`,
          [runId, userId, reason, message],
        ),
      ),
    );
  }
}
