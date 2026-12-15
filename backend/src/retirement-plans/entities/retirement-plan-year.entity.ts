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

/** A DATE column read as `YYYY-MM-DD` text, never as an instant. */
const dateTransformer = {
  from: (value: string | Date | null): string | null => {
    if (!value) return null;
    if (typeof value === "string") return value;
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  },
  to: (value: string | Date | null): string | Date | null => value,
};

/**
 * One plan year's own deadline (docs/specs/retirement-accounts.md section
 * 6.5); `deadline` null uses the plan's default. Written together with the
 * year's limit figures by one route. Each deadline is later than the one
 * before it, so a plan's windows never overlap (RA-3): a service check.
 *
 * The plan is a composite foreign key on `(plan_id, user_id)`, same-owner by
 * construction. Declared here as well as in SQL because the integration
 * suites build tables from the decorators.
 */
@Entity("retirement_plan_years")
@Unique("uq_retirement_plan_years_plan_year", ["planId", "taxYear"])
export class RetirementPlanYear {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "plan_id" })
  planId: string;

  @ManyToOne(() => RetirementPlan, (plan) => plan.years, {
    onDelete: "CASCADE",
  })
  @JoinColumn([
    {
      name: "plan_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_retirement_plan_years_plan_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  plan?: RetirementPlan;

  /** 1900 to 2100. */
  @Column({ type: "smallint", name: "tax_year" })
  taxYear: number;

  @Column({
    type: "date",
    nullable: true,
    transformer: dateTransformer,
  })
  deadline: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
