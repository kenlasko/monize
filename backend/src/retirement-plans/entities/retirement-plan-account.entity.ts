import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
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
 * An account a plan holds, from `validFrom` through `validTo`, both inclusive;
 * `null` is open-ended (docs/specs/retirement-accounts.md section 6.2). One
 * account's rows never overlap in dates across every plan of the owner: a
 * service check under the plan lock (RA-2), not a constraint.
 *
 * Both references are composite foreign keys on `(id, user_id)`, same-owner
 * by construction, and both cascade. The plan key is declared here; the
 * account key (`fk_retirement_plan_accounts_account_owner`) is SQL only,
 * because `accounts` declares its `(id, user_id)` unique in SQL alone, and
 * the integration harness replays it from the migration.
 */
@Entity("retirement_plan_accounts")
export class RetirementPlanAccount {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "plan_id" })
  planId: string;

  @ManyToOne(() => RetirementPlan, (plan) => plan.accounts, {
    onDelete: "CASCADE",
  })
  @JoinColumn([
    {
      name: "plan_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_retirement_plan_accounts_plan_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  plan?: RetirementPlan;

  @Column({ type: "uuid", name: "account_id" })
  accountId: string;

  @Column({
    type: "date",
    name: "valid_from",
    nullable: true,
    transformer: dateTransformer,
  })
  validFrom: string | null;

  @Column({
    type: "date",
    name: "valid_to",
    nullable: true,
    transformer: dateTransformer,
  })
  validTo: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
