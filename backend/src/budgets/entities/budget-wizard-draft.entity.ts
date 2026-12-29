import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";

/** One draft per person: the constraint that decides it (`schema.sql`). */
export const BUDGET_WIZARD_DRAFT_USER_CONSTRAINT =
  "uq_budget_wizard_drafts_user";
export const BUDGET_WIZARD_DRAFT_PRIMARY_KEY = "budget_wizard_drafts_pkey";

/**
 * The unfinished Create Budget wizard of one person
 * (docs/specs/budget-wizard-draft.md). It is not a budget: no figure, report or
 * alert reads it.
 */
@Entity("budget_wizard_drafts")
@Unique(BUDGET_WIZARD_DRAFT_USER_CONSTRAINT, ["userId"])
@Check(
  "chk_budget_wizard_drafts_closed",
  "(closed_at IS NULL) = (payload IS NOT NULL)",
)
export class BudgetWizardDraft {
  /** Chosen by the client, so a repeated first save finds its own row. */
  @PrimaryColumn("uuid", {
    primaryKeyConstraintName: BUDGET_WIZARD_DRAFT_PRIMARY_KEY,
  })
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  /** The open wizard that wrote the row last. */
  @Column({ type: "uuid", name: "session_id" })
  sessionId: string;

  @Column({ type: "int" })
  revision: number;

  /** Which shape `payload` has; only the client reads either. */
  @Column({ type: "int", name: "format_version" })
  formatVersion: number;

  /** `null` once the draft is closed. */
  @Column({ type: "jsonb", nullable: true })
  payload: Record<string, unknown> | null;

  /**
   * When it was used or discarded. The row stays, empty, so a delayed first
   * save cannot bring the draft back; the person's next draft replaces it.
   */
  @Column({ type: "timestamptz", name: "closed_at", nullable: true })
  closedAt: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
