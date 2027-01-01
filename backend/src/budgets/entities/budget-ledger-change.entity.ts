import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";

/**
 * A month whose ledger changed since the person's closed budget periods were
 * last recalculated (docs/specs/budget-closed-period-recalculation.md).
 * Written only by the database's ledger triggers; deleted only by
 * `BudgetPeriodRecalcService.settle` and the whole-account wipes.
 */
@Entity("budget_ledger_changes")
@Index("idx_budget_ledger_changes_user_month", ["userId", "month"])
export class BudgetLedgerChange {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  /** The first day of the month, `YYYY-MM-01`. */
  @Column({ type: "date" })
  month: string;

  /** The transaction that changed it, so one transaction marks a month once. */
  @Column({ type: "bigint", default: () => "txid_current()" })
  txid: string;
}
