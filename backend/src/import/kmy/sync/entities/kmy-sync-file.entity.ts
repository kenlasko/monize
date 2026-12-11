import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from "typeorm";
import { User } from "../../../../users/entities/user.entity";

/**
 * One KMyMoney file this user has imported, by its `kmm-id` (sync spec 4.3).
 * A null `kmmFileId` is the keyless marker: the profile holds KMyMoney data no
 * key describes, at most one per user, and a first import into it is gated
 * (spec 6.3).
 */
@Entity("kmy_sync_files")
@Unique("uq_kmy_sync_files_user_file", ["userId", "kmmFileId"])
@Index("uq_kmy_sync_files_user_keyless", ["userId"], {
  unique: true,
  where: "kmm_file_id IS NULL",
})
export class KmySyncFile {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  /** The normalised `kmm-id` (spec 4.1); null for the keyless marker. */
  @Column({ type: "varchar", length: 36, name: "kmm_file_id", nullable: true })
  kmmFileId: string | null;

  @Column({ type: "timestamptz", name: "last_synced_at" })
  lastSyncedAt: Date;

  @CreateDateColumn({ type: "timestamptz", name: "created_at" })
  createdAt: Date;
}
