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
import { BankSyncAccount } from "./bank-sync-account.entity";

/**
 * A bank row the person has not decided about yet (docs/specs/bank-sync.md
 * section 7b, INV-BANKSYNC-005): left with "Skip now", or a possible duplicate
 * left for later. It is not a ledger row: it claims no key, and the preview
 * still lists the row as new. Read and written through
 * `bank-sync-waiting-rows.ts`.
 */
@Entity("bank_sync_waiting_rows")
@Unique("uq_bank_sync_waiting_rows_key", ["bankAccountId", "externalKey"])
@Index("idx_bank_sync_waiting_rows_user", ["userId"])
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

  /** The planned row's `externalKey` (spec section 6), as the ledger keys it. */
  @Column({ type: "varchar", name: "external_key", length: 255 })
  externalKey: string;

  @Column({ type: "date", name: "booking_date" })
  bookingDate: string;

  /**
   * What the bank said about the row, so an assistant can be asked about it
   * without a download (docs/specs/bank-sync-assistant-matches.md section 2).
   * Null on a row stored before the content was kept, until the next preview or
   * sync fills it in.
   */
  @Column({ type: "numeric", precision: 24, scale: 8, nullable: true })
  amount: string | null;

  @Column({
    type: "varchar",
    name: "currency_code",
    length: 3,
    nullable: true,
  })
  currencyCode: string | null;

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

  /**
   * When its wait began. It begins anew when the bank lists an unlisted row
   * again (`updateWaitingRows`).
   */
  @CreateDateColumn({ type: "timestamptz", name: "created_at" })
  createdAt: Date;

  /**
   * Set when the person confirmed a preview the bank did not list the row in:
   * it no longer counts as waiting, and is still not imported unasked if the
   * bank lists it again (which clears this).
   */
  @Column({ type: "timestamptz", name: "unlisted_at", nullable: true })
  unlistedAt: Date | null;
}
