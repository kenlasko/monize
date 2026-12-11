import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from "typeorm";
import { User } from "../../../../users/entities/user.entity";
import { KmySyncFile } from "./kmy-sync-file.entity";

/**
 * One KMyMoney transaction of a sync file (sync spec 4.3):
 * `uq_kmy_sync_transactions_key` is what writes it at most once per file
 * (INV-IMPORT-005). The source hash and the Monize fingerprint are what a
 * later upload compares (spec 4.4, 4.5, 5.2).
 */
@Entity("kmy_sync_transactions")
@Unique("uq_kmy_sync_transactions_key", ["syncFileId", "kmyTransactionId"])
@Index("idx_kmy_sync_transactions_user", ["userId"])
export class KmySyncTransaction {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "sync_file_id" })
  syncFileId: string;

  @ManyToOne(() => KmySyncFile, { onDelete: "CASCADE" })
  @JoinColumn({ name: "sync_file_id" })
  syncFile?: KmySyncFile;

  @Column({ type: "varchar", length: 100, name: "kmy_transaction_id" })
  kmyTransactionId: string;

  /** The canonical form of 4.4 and 4.5; 1 in this release. */
  @Column({ type: "smallint", name: "hash_version" })
  hashVersion: number;

  @Column({ type: "char", length: 64, name: "source_hash" })
  sourceHash: string;

  @Column({ type: "char", length: 64, name: "monize_fingerprint" })
  monizeFingerprint: string;

  /** Rows the group had when last written or acknowledged. */
  @Column({ type: "smallint", name: "row_count" })
  rowCount: number;

  /** Set when a sync first found the key missing from the file (5.2 row 10). */
  @Column({ type: "timestamptz", name: "source_deleted_at", nullable: true })
  sourceDeletedAt: Date | null;

  @Column({ type: "timestamptz", name: "synced_at" })
  syncedAt: Date;
}
