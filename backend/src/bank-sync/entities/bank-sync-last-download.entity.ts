import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { BankSyncAccount } from "./bank-sync-account.entity";

/**
 * What the last download of a bank account held, for the read-only list
 * "Downloaded transactions" (docs/specs/bank-sync.md section 7c). One per bank
 * account, replaced by each new download. Read and written through
 * `BankSyncDownloadsService`; nothing is imported or reviewed from it.
 */
@Entity("bank_sync_last_downloads")
@Unique("uq_bank_sync_last_downloads_bank_account", ["bankAccountId"])
@Index("idx_bank_sync_last_downloads_user", ["userId"])
export class BankSyncLastDownload {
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

  /** When the provider sent the data, not when the row was written. */
  @Column({ type: "timestamptz", name: "fetched_at" })
  fetchedAt: Date;

  /** The days the bank answered for. */
  @Column({ type: "date", name: "date_from" })
  dateFrom: string;

  @Column({ type: "date", name: "date_to" })
  dateTo: string;

  /** Rows the bank had not booked yet: counted, their details are not read. */
  @Column({ type: "integer", name: "pending_count", default: 0 })
  pendingCount: number;

  /** The rows, as JSON under `EncryptionService` (AES-256-GCM). */
  @Column({ type: "text", name: "rows_enc" })
  rowsEnc: string;
}
