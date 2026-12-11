import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { User } from "../../../../users/entities/user.entity";
import { Transaction } from "../../../../transactions/entities/transaction.entity";
import { InvestmentTransaction } from "../../../../securities/entities/investment-transaction.entity";
import { KmySyncTransaction } from "./kmy-sync-transaction.entity";

/**
 * One top-level Monize row of a synced group (sync spec 3, 4.3). Exactly one
 * of the two targets is set. A row deleted in Monize cascades its link away,
 * which is how a sync sees "deleted in Monize" (5.2 row 4).
 */
@Entity("kmy_sync_transaction_rows")
@Index("idx_kmy_sync_transaction_rows_user", ["userId"])
@Index("idx_kmy_sync_transaction_rows_key", ["syncTransactionId"])
@Index("idx_kmy_sync_transaction_rows_transaction", ["transactionId"], {
  where: "transaction_id IS NOT NULL",
})
@Index(
  "idx_kmy_sync_transaction_rows_investment",
  ["investmentTransactionId"],
  { where: "investment_transaction_id IS NOT NULL" },
)
export class KmySyncTransactionRow {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "sync_transaction_id" })
  syncTransactionId: string;

  @ManyToOne(() => KmySyncTransaction, { onDelete: "CASCADE" })
  @JoinColumn({ name: "sync_transaction_id" })
  syncTransaction?: KmySyncTransaction;

  @Column({ type: "uuid", name: "transaction_id", nullable: true })
  transactionId: string | null;

  @ManyToOne(() => Transaction, { onDelete: "CASCADE", nullable: true })
  @JoinColumn({ name: "transaction_id" })
  transaction?: Transaction | null;

  @Column({ type: "uuid", name: "investment_transaction_id", nullable: true })
  investmentTransactionId: string | null;

  @ManyToOne(() => InvestmentTransaction, {
    onDelete: "CASCADE",
    nullable: true,
  })
  @JoinColumn({ name: "investment_transaction_id" })
  investmentTransaction?: InvestmentTransaction | null;
}
