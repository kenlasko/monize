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
import { RetirementPlanLimit } from "./retirement-plan-limit.entity";

/** A NUMERIC column read as a number; the driver hands it back as text. */
const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null || value === undefined ? null : Number(value),
};

/**
 * A limit's figure for one year, in the plan's currency
 * (docs/specs/retirement-accounts.md section 6.6). No row means the year's
 * figure is not entered, which is unknown, never zero (RA-6). Written with
 * the year's deadline by one route; a `null` amount there deletes the row.
 *
 * The limit is a composite foreign key on `(limit_id, user_id)`, same-owner
 * by construction. Declared here as well as in SQL because the integration
 * suites build tables from the decorators.
 */
@Entity("retirement_plan_limit_years")
@Unique("uq_retirement_plan_limit_years_limit_year", ["limitId", "taxYear"])
export class RetirementPlanLimitYear {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "limit_id" })
  limitId: string;

  @ManyToOne(() => RetirementPlanLimit, (limit) => limit.years, {
    onDelete: "CASCADE",
  })
  @JoinColumn([
    {
      name: "limit_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_retirement_plan_limit_years_limit_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  limit?: RetirementPlanLimit;

  /** 1900 to 2100. */
  @Column({ type: "smallint", name: "tax_year" })
  taxYear: number;

  /** A magnitude, at least 0, in the plan's currency. */
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    transformer: numericTransformer,
  })
  amount: number;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
