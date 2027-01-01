import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { Account } from "../../accounts/entities/account.entity";
import { BankSyncAccount } from "./bank-sync-account.entity";

/**
 * A bank row that waits for a decision: a possible duplicate a sync held back
 * or a preview found (docs/specs/bank-sync-assistant-matches.md section 2).
 * Written by `storeWaitingRows`, with raw SQL. Which transaction the row looks
 * like is computed when asked for, never stored.
 */
@Entity("bank_sync_waiting_rows")
@Unique("uq_bank_sync_waiting_rows_key", ["accountId", "externalKey"])
@Index("idx_bank_sync_waiting_rows_user", ["userId"])
@Index("idx_bank_sync_waiting_rows_bank_account", ["bankAccountId"])
export class BankSyncWaitingRow {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "bank_account_id" })
  bankAccountId: string;

  @ManyToOne(() => BankSyncAccount, { onDelete: "CASCADE" })
  @JoinColumn({ name: "bank_account_id" })
  bankAccount?: BankSyncAccount;

  @Column({ type: "uuid", name: "account_id" })
  accountId: string;

  @ManyToOne(() => Account, { onDelete: "CASCADE" })
  @JoinColumn({ name: "account_id" })
  account?: Account;

  /** The ledger key (docs/specs/bank-sync.md section 6). Never sent to an assistant. */
  @Column({ type: "varchar", name: "external_key", length: 255 })
  externalKey: string;

  @Column({ type: "date", name: "transaction_date" })
  transactionDate: string;

  @Column({ type: "numeric", precision: 24, scale: 8 })
  amount: string;

  @Column({ type: "varchar", name: "currency_code", length: 3 })
  currencyCode: string;

  @Column({ type: "text", name: "payee_text", nullable: true })
  payeeText: string | null;

  @Column({ type: "text", nullable: true })
  description: string | null;

  @Column({
    type: "varchar",
    name: "reference_number",
    length: 100,
    nullable: true,
  })
  referenceNumber: string | null;

  @CreateDateColumn({ type: "timestamptz", name: "created_at" })
  createdAt: Date;
}
