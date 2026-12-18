import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { Account } from "./account.entity";

/**
 * The unique index that makes an account hold at most one statement per
 * statement date (INV-STATEMENT-001). Named so a write that translates its
 * violation and the index itself are provably the same string.
 */
export const ACCOUNT_STATEMENT_DATE_INDEX =
  "uq_account_statements_account_date";

const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};

/**
 * One reconciliation statement of an account: the statement date and, when
 * known, the balance the statement printed. The period it covers runs from the
 * account's previous statement date (exclusive) to this one (inclusive); the
 * first statement's period has no start. Statement files are attachments whose
 * parent is this row (`transaction_attachments.account_statement_id`).
 *
 * The balance is stored, never derived, in the account's currency and signed
 * like the account balance; NULL when the statement was recorded without one.
 *
 * Declared with its index here as well as in the migration, because the
 * database-backed suites build their schema from the entities.
 */
@Entity("account_statements")
@Index(ACCOUNT_STATEMENT_DATE_INDEX, ["accountId", "statementDate"], {
  unique: true,
})
@Index("idx_account_statements_user", ["userId"])
export class AccountStatement {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "account_id" })
  accountId: string;

  @ManyToOne(() => Account, { onDelete: "CASCADE" })
  @JoinColumn({ name: "account_id" })
  account?: Account;

  /** `YYYY-MM-DD`; the last day the statement covers. */
  @Column({ type: "date", name: "statement_date" })
  statementDate: string;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "statement_balance",
    nullable: true,
    transformer: numericTransformer,
  })
  statementBalance: number | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
