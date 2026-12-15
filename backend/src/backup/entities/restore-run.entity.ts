import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import type { RestoreResult } from "../backup-format";

/** Where a restore is: still working, committed, or rolled back. */
export type RestoreRunStatus = "running" | "committed" | "failed";

/**
 * Why a run failed: `refused` carries the refusal the request would have
 * answered with in `errorMessage`; `abandoned` is a caller that hung up while
 * the restore waited for a processing slot, so it never started; `stalled` is
 * a replica that stopped beating (a restart rolls the restore back); `error`
 * is an unexpected failure the server does not describe to a client.
 */
export type RestoreRunFailureReason =
  "refused" | "abandoned" | "stalled" | "error";

/**
 * The partial unique index enforcing one running restore per user.
 *
 * Named here so the constraint the database reports on a losing INSERT and the
 * constraint the service translates into a 409 are provably the same string.
 */
export const ONE_RUNNING_RESTORE_INDEX =
  "idx_restore_runs_one_running_per_user";

/**
 * One backup restore and how it ended (issue #3077).
 *
 * The restore route answers 202 once the file is validated and the caller has
 * re-authenticated, and the client polls this row for the outcome, so a reverse
 * proxy that closes a long request no longer leaves the person guessing. The
 * running restore moves `heartbeatAt` in its own short transactions; a row
 * whose heartbeat went stale belonged to a replica that died, whose restore
 * transaction rolled back, and the next read or start for that user (or the
 * hourly sweep) fails it. Finished rows are purged a day after they finish.
 *
 * Declared with its indexes and checks here as well as in the migration because
 * test and dev databases are synchronized from the entities.
 */
@Index(ONE_RUNNING_RESTORE_INDEX, ["userId"], {
  unique: true,
  where: "status = 'running'",
})
@Index("idx_restore_runs_user_started", ["userId", "startedAt"])
@Index("idx_restore_runs_completed_at", ["completedAt"], {
  where: "completed_at IS NOT NULL",
})
@Check(
  "restore_runs_status_check",
  `status IN ('running', 'committed', 'failed')`,
)
@Check(
  "restore_runs_failure_reason_check",
  `failure_reason IS NULL OR failure_reason IN ('refused', 'abandoned', 'stalled', 'error')`,
)
@Entity("restore_runs")
export class RestoreRun {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "varchar", length: 20, default: "running" })
  status: RestoreRunStatus;

  /** The restore's counters, exactly what the route used to answer with. */
  @Column({ type: "jsonb", nullable: true })
  result: RestoreResult | null;

  @Column({
    type: "varchar",
    name: "failure_reason",
    length: 20,
    nullable: true,
  })
  failureReason: RestoreRunFailureReason | null;

  /**
   * The message a failed restore's request would have answered with, already
   * translated for the person who started it. Set only for a `refused` run.
   */
  @Column({ type: "text", name: "error_message", nullable: true })
  errorMessage: string | null;

  @Column({ type: "timestamptz", name: "heartbeat_at", default: () => "NOW()" })
  heartbeatAt: Date;

  @Column({ type: "timestamptz", name: "started_at", default: () => "NOW()" })
  startedAt: Date;

  @Column({ type: "timestamptz", name: "completed_at", nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ type: "timestamptz", name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ type: "timestamptz", name: "updated_at" })
  updatedAt: Date;
}
