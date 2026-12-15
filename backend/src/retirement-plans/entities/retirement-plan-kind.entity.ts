import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { RetirementPlan } from "./retirement-plan.entity";

/** How the Tax Summary reports a kind's rows (spec section 6.4). */
export const RETIREMENT_PLAN_TAX_TREATMENTS = [
  "DEDUCTIBLE",
  "CREDIT",
  "INFORMATIONAL",
] as const;
export type RetirementPlanTaxTreatment =
  (typeof RETIREMENT_PLAN_TAX_TREATMENTS)[number];

/**
 * What counts as a contribution to a plan (docs/specs/retirement-accounts.md
 * section 6.4): rows with `categoryId`, rows with `payeeId`, or transfers
 * into the plan's accounts when `matchTransfersIn`. A plan's kinds are tried
 * in `position` order and the first match wins (RA-2); a kind with nothing to
 * match on counts nothing and the page marks it "Not tracked".
 *
 * The plan is a composite foreign key on `(plan_id, user_id)` declared here.
 * Every optional reference is a plain column whose composite key lives in
 * SQL with `ON DELETE SET NULL (column)`, which TypeORM cannot declare (it
 * would null `user_id`, `plan_id` or `tax_form_id` too); the integration
 * harness replays them from the migration:
 *
 * - `limitId` on `(limit_id, plan_id)`: a limit of this kind's own plan;
 * - `categoryId`, `payeeId`, `taxFormId` on `(column, user_id)`: same owner;
 * - `taxFormLineId` on `(tax_form_line_id, tax_form_id)`: a line of
 *   `taxFormId`. A form set to `null` clears the line by trigger.
 *
 * A form, line or copy is set only with a `taxTreatment`, and a line only
 * with its form (CHECKs in SQL, carried into the harness from `schema.sql`).
 */
@Entity("retirement_plan_kinds")
@Unique("uq_retirement_plan_kinds_plan_name", ["planId", "name"])
export class RetirementPlanKind {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "plan_id" })
  planId: string;

  @ManyToOne(() => RetirementPlan, (plan) => plan.kinds, {
    onDelete: "CASCADE",
  })
  @JoinColumn([
    {
      name: "plan_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_retirement_plan_kinds_plan_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  plan?: RetirementPlan;

  @Column({ type: "varchar", length: 255 })
  name: string;

  /** The order the kinds are tried in, from 0. */
  @Column({ type: "smallint", default: 0 })
  position: number;

  /** The limit this kind's rows count against; `null` counts against none. */
  @Column({ type: "uuid", name: "limit_id", nullable: true })
  limitId: string | null;

  @Column({ type: "uuid", name: "category_id", nullable: true })
  categoryId: string | null;

  @Column({ type: "uuid", name: "payee_id", nullable: true })
  payeeId: string | null;

  @Column({ type: "boolean", name: "match_transfers_in", default: false })
  matchTransfersIn: boolean;

  /** `null` leaves the kind's rows under their categories. */
  @Column({
    type: "varchar",
    length: 20,
    name: "tax_treatment",
    nullable: true,
  })
  taxTreatment: RetirementPlanTaxTreatment | null;

  @Column({ type: "uuid", name: "tax_form_id", nullable: true })
  taxFormId: string | null;

  /** A line of `taxFormId`, never of another form. */
  @Column({ type: "uuid", name: "tax_form_line_id", nullable: true })
  taxFormLineId: string | null;

  /** Which copy of the form, such as "2"; free text. */
  @Column({
    type: "varchar",
    length: 50,
    name: "tax_form_copy",
    nullable: true,
  })
  taxFormCopy: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
