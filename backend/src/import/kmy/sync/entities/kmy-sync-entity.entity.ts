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
import { Account } from "../../../../accounts/entities/account.entity";
import { Category } from "../../../../categories/entities/category.entity";
import { Payee } from "../../../../payees/entities/payee.entity";
import { Tag } from "../../../../tags/entities/tag.entity";
import { Security } from "../../../../securities/entities/security.entity";
import { ScheduledTransaction } from "../../../../scheduled-transactions/entities/scheduled-transaction.entity";
import { KmySyncFile } from "./kmy-sync-file.entity";

/** What a KMyMoney id in `kmy_sync_entities` maps to. */
export type KmySyncEntityKind =
  "account" | "category" | "payee" | "tag" | "security" | "schedule";

/**
 * One Monize entity a KMyMoney id produced (sync spec 4.3, 6.4). Exactly one
 * target column is set, the one `kind` names (`ck_kmy_sync_entities_one_target`).
 * Every target cascades, so an entity deleted in Monize reads as unmapped.
 */
@Entity("kmy_sync_entities")
@Unique("uq_kmy_sync_entities_key", ["syncFileId", "kind", "kmyId"])
@Index("idx_kmy_sync_entities_user", ["userId"])
@Index("idx_kmy_sync_entities_account", ["accountId"], {
  where: "account_id IS NOT NULL",
})
@Index("idx_kmy_sync_entities_category", ["categoryId"], {
  where: "category_id IS NOT NULL",
})
@Index("idx_kmy_sync_entities_payee", ["payeeId"], {
  where: "payee_id IS NOT NULL",
})
@Index("idx_kmy_sync_entities_tag", ["tagId"], {
  where: "tag_id IS NOT NULL",
})
@Index("idx_kmy_sync_entities_security", ["securityId"], {
  where: "security_id IS NOT NULL",
})
@Index("idx_kmy_sync_entities_schedule", ["scheduledTransactionId"], {
  where: "scheduled_transaction_id IS NOT NULL",
})
export class KmySyncEntity {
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

  @Column({ type: "varchar", length: 20 })
  kind: KmySyncEntityKind;

  /** The KMyMoney id; a synthesized cash side is `<id>#cash`. */
  @Column({ type: "varchar", length: 100, name: "kmy_id" })
  kmyId: string;

  @Column({ type: "uuid", name: "account_id", nullable: true })
  accountId: string | null;

  @ManyToOne(() => Account, { onDelete: "CASCADE", nullable: true })
  @JoinColumn({ name: "account_id" })
  account?: Account | null;

  @Column({ type: "uuid", name: "category_id", nullable: true })
  categoryId: string | null;

  @ManyToOne(() => Category, { onDelete: "CASCADE", nullable: true })
  @JoinColumn({ name: "category_id" })
  category?: Category | null;

  @Column({ type: "uuid", name: "payee_id", nullable: true })
  payeeId: string | null;

  @ManyToOne(() => Payee, { onDelete: "CASCADE", nullable: true })
  @JoinColumn({ name: "payee_id" })
  payee?: Payee | null;

  @Column({ type: "uuid", name: "tag_id", nullable: true })
  tagId: string | null;

  @ManyToOne(() => Tag, { onDelete: "CASCADE", nullable: true })
  @JoinColumn({ name: "tag_id" })
  tag?: Tag | null;

  @Column({ type: "uuid", name: "security_id", nullable: true })
  securityId: string | null;

  @ManyToOne(() => Security, { onDelete: "CASCADE", nullable: true })
  @JoinColumn({ name: "security_id" })
  security?: Security | null;

  @Column({ type: "uuid", name: "scheduled_transaction_id", nullable: true })
  scheduledTransactionId: string | null;

  @ManyToOne(() => ScheduledTransaction, {
    onDelete: "CASCADE",
    nullable: true,
  })
  @JoinColumn({ name: "scheduled_transaction_id" })
  scheduledTransaction?: ScheduledTransaction | null;
}
