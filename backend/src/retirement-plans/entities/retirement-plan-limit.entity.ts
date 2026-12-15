import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { RetirementPlan } from "./retirement-plan.entity";
import { RetirementPlanLimitYear } from "./retirement-plan-limit-year.entity";

/**
 * How a limit's room is worked out (spec decision 6): `TOTAL` is the year's
 * entered figure; `CUMULATIVE` carries the unused figures of earlier years.
 */
export const RETIREMENT_PLAN_ROOM_MODES = ["TOTAL", "CUMULATIVE"] as const;
export type RetirementPlanRoomMode =
  (typeof RETIREMENT_PLAN_ROOM_MODES)[number];

/**
 * One limit of a plan, such as "Contribution limit"
 * (docs/specs/retirement-accounts.md section 6.3); its yearly figures are
 * `RetirementPlanLimitYear` rows. A new plan is created with one.
 *
 * The plan is a composite foreign key on `(plan_id, user_id)`, same-owner by
 * construction. `(id, plan_id)` is the target of a kind's limit key, so a kind
 * names only a limit of its own plan; `(id, user_id)` is the target of a limit
 * year's key. Declared here as well as in SQL because the integration suites
 * build tables from the decorators.
 */
@Entity("retirement_plan_limits")
@Unique("uq_retirement_plan_limits_plan_name", ["planId", "name"])
@Unique("uq_retirement_plan_limits_id_plan", ["id", "planId"])
@Unique("uq_retirement_plan_limits_id_user", ["id", "userId"])
export class RetirementPlanLimit {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "plan_id" })
  planId: string;

  @ManyToOne(() => RetirementPlan, (plan) => plan.limits, {
    onDelete: "CASCADE",
  })
  @JoinColumn([
    {
      name: "plan_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_retirement_plan_limits_plan_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  plan?: RetirementPlan;

  @Column({ type: "varchar", length: 255 })
  name: string;

  /** The order the plan's limits are listed in, from 0. */
  @Column({ type: "smallint", default: 0 })
  position: number;

  @Column({
    type: "varchar",
    length: 20,
    name: "room_mode",
    default: "TOTAL",
  })
  roomMode: RetirementPlanRoomMode;

  @OneToMany(() => RetirementPlanLimitYear, (year) => year.limit)
  years?: RetirementPlanLimitYear[];

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
