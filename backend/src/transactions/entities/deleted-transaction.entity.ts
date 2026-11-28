import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";

/**
 * The audit record of a removed transaction (issue #777). Written only by the
 * capture trigger on `transactions`; the application reads
 * it and never inserts, updates or deletes a row. `deleted_by` and `deleted_via`
 * are NULL when the delete's author or source was not known.
 *
 * Money and dates come back from raw SQL as `TO_CHAR` / `Number(...)`; the
 * numeric and date columns carry no transformer on purpose, as this entity is
 * never read through the repository's hydration.
 */
@Entity("deleted_transactions")
@Index("idx_deleted_transactions_user_deleted", ["userId", "deletedAt"])
@Index("idx_deleted_transactions_transaction", ["transactionId"])
export class DeletedTransaction {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  // `database/schema.sql` declares ON DELETE CASCADE; stated here so the
  // entity-built integration schema removes the records with the user.
  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "transaction_id" })
  transactionId: string;

  @Column({ type: "uuid", name: "account_id", nullable: true })
  accountId: string | null;

  @Column({ type: "varchar", name: "account_name", nullable: true })
  accountName: string | null;

  @Column({ type: "date", name: "transaction_date" })
  transactionDate: string;

  @Column({ type: "numeric", precision: 24, scale: 8 })
  amount: string;

  @Column({ type: "varchar", length: 3, name: "currency_code" })
  currencyCode: string;

  @Column({ type: "varchar", name: "payee_name", nullable: true })
  payeeName: string | null;

  @Column({ type: "varchar", name: "category_name", nullable: true })
  categoryName: string | null;

  @Column({ type: "text", nullable: true })
  description: string | null;

  @Column({ type: "boolean", name: "is_transfer" })
  isTransfer: boolean;

  @Column({ type: "jsonb" })
  snapshot: Record<string, unknown>;

  @Column({ type: "uuid", name: "deleted_by", nullable: true })
  deletedBy: string | null;

  @Column({
    type: "varchar",
    length: 10,
    name: "deleted_by_kind",
    nullable: true,
  })
  deletedByKind: "self" | "delegate" | "other" | null;

  @Column({ type: "varchar", length: 20, name: "deleted_via", nullable: true })
  deletedVia: string | null;

  @Column({
    type: "timestamptz",
    name: "deleted_at",
    default: () => "now()",
  })
  deletedAt: Date;

  @Column({ type: "timestamptz", name: "restored_at", nullable: true })
  restoredAt: Date | null;

  @Column({ type: "uuid", name: "superseded_by", nullable: true })
  supersededBy: string | null;
}
