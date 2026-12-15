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
import { Currency } from "../../currencies/entities/currency.entity";
import { User } from "../../users/entities/user.entity";
import { RetirementPlanAccount } from "./retirement-plan-account.entity";
import { RetirementPlanKind } from "./retirement-plan-kind.entity";
import { RetirementPlanLimit } from "./retirement-plan-limit.entity";
import { RetirementPlanYear } from "./retirement-plan-year.entity";

/**
 * One registered plan, such as an RRSP or a TFSA
 * (docs/specs/retirement-accounts.md section 6.1): its accounts, limits,
 * contribution kinds and per-year figures hang off it. The module reads the
 * ledger and never writes it (RA-1).
 *
 * The default deadline of year N is `deadlineMonth`/`deadlineDay` in calendar
 * year N + `deadlineYearOffset`, the day clamped to the month's length; a
 * `RetirementPlanYear` row may override it for one year.
 *
 * `currency_code` references `currencies(code)` (no ON DELETE action, as in
 * SQL); the relation is declared so the integration schema, built from the
 * decorators, carries the foreign key. The unique constraints are declared here
 * as well as in SQL for the same reason; `(id, user_id)` is the target of every
 * child table's composite key.
 */
@Entity("retirement_plans")
@Unique("uq_retirement_plans_user_name", ["userId", "name"])
@Unique("uq_retirement_plans_id_user", ["id", "userId"])
export class RetirementPlan {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "varchar", length: 255 })
  name: string;

  /** Whose plan it is, such as a spouse's; free text. */
  @Column({
    type: "varchar",
    length: 255,
    name: "holder_name",
    nullable: true,
  })
  holderName: string | null;

  /** What the plan's figures are converted to and shown in. */
  @Column({ type: "varchar", length: 3, name: "currency_code" })
  currencyCode: string;

  // Declared so the integration schema, built from the entities, carries the
  // same `REFERENCES currencies(code)` as schema.sql. Never loaded.
  @ManyToOne(() => Currency)
  @JoinColumn({ name: "currency_code", referencedColumnName: "code" })
  currency?: Currency;

  /** 1 to 12. */
  @Column({ type: "smallint", name: "deadline_month", default: 12 })
  deadlineMonth: number;

  /** 1 to 31, clamped to the month's length when a deadline is derived. */
  @Column({ type: "smallint", name: "deadline_day", default: 31 })
  deadlineDay: number;

  /** 0 or 1: the deadline of year N falls in year N or N + 1. */
  @Column({ type: "smallint", name: "deadline_year_offset", default: 0 })
  deadlineYearOffset: number;

  @OneToMany(() => RetirementPlanAccount, (account) => account.plan)
  accounts?: RetirementPlanAccount[];

  @OneToMany(() => RetirementPlanLimit, (limit) => limit.plan)
  limits?: RetirementPlanLimit[];

  @OneToMany(() => RetirementPlanKind, (kind) => kind.plan)
  kinds?: RetirementPlanKind[];

  @OneToMany(() => RetirementPlanYear, (year) => year.plan)
  years?: RetirementPlanYear[];

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
