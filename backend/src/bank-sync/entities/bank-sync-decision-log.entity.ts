import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { Account } from "../../accounts/entities/account.entity";
import { Transaction } from "../../transactions/entities/transaction.entity";
import type { BankRowDecision } from "../bank-row-decisions.types";
import { BankSyncAccount } from "./bank-sync-account.entity";

/**
 * One decision a person approved from an assistant's proposal, with the
 * transaction's date, reference and status before and after it
 * (docs/specs/bank-sync-assistant-matches.md sections 6 and 7). Undo reads it.
 */
@Entity("bank_sync_decision_log")
@Index("idx_bank_sync_decision_log_user", ["userId", "createdAt"])
@Index("idx_bank_sync_decision_log_transaction", ["transactionId"], {
  where: "transaction_id IS NOT NULL",
})
export class BankSyncDecisionLog {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  /** Null after the bank connection was removed. */
  @Column({ type: "uuid", name: "bank_account_id", nullable: true })
  bankAccountId: string | null;

  @ManyToOne(() => BankSyncAccount, { onDelete: "SET NULL", nullable: true })
  @JoinColumn({ name: "bank_account_id" })
  bankAccount?: BankSyncAccount | null;

  @Column({ type: "uuid", name: "account_id" })
  accountId: string;

  @ManyToOne(() => Account, { onDelete: "CASCADE" })
  @JoinColumn({ name: "account_id" })
  account?: Account;

  @Column({ type: "varchar", name: "external_key", length: 255 })
  externalKey: string;

  @Column({ type: "varchar", length: 10, default: "keep" })
  decision: BankRowDecision;

  /** The name of the access token or app that proposed it; null for the assistant inside Monize. */
  @Column({
    type: "varchar",
    name: "assistant_name",
    length: 255,
    nullable: true,
  })
  assistantName: string | null;

  /** Null after the transaction was deleted. */
  @Column({ type: "uuid", name: "transaction_id", nullable: true })
  transactionId: string | null;

  @ManyToOne(() => Transaction, { onDelete: "SET NULL", nullable: true })
  @JoinColumn({ name: "transaction_id" })
  transaction?: Transaction | null;

  @Column({ type: "date", name: "bank_date" })
  bankDate: string;

  @Column({ type: "numeric", precision: 24, scale: 8, name: "bank_amount" })
  bankAmount: string;

  @Column({ type: "varchar", name: "currency_code", length: 3 })
  currencyCode: string;

  @Column({ type: "text", name: "bank_payee_text", nullable: true })
  bankPayeeText: string | null;

  @Column({ type: "text", name: "bank_description", nullable: true })
  bankDescription: string | null;

  @Column({
    type: "varchar",
    name: "bank_reference",
    length: 100,
    nullable: true,
  })
  bankReference: string | null;

  @Column({ type: "date", name: "before_date" })
  beforeDate: string;

  @Column({
    type: "varchar",
    name: "before_reference",
    length: 100,
    nullable: true,
  })
  beforeReference: string | null;

  @Column({ type: "varchar", name: "before_status", length: 20 })
  beforeStatus: string;

  @Column({ type: "date", name: "after_date" })
  afterDate: string;

  @Column({
    type: "varchar",
    name: "after_reference",
    length: 100,
    nullable: true,
  })
  afterReference: string | null;

  @Column({ type: "varchar", name: "after_status", length: 20 })
  afterStatus: string;

  @CreateDateColumn({ type: "timestamptz", name: "created_at" })
  createdAt: Date;

  /** Set when the person undid it. */
  @Column({ type: "timestamptz", name: "undone_at", nullable: true })
  undoneAt: Date | null;
}
