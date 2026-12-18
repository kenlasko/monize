import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { BankSyncCredential } from "./bank-sync-credential.entity";

/**
 * A SimpleFIN download kept for reuse by a preview and its confirmation
 * (`SimplefinReadStoreService`); the payload is encrypted. Instance-local and
 * excluded from every portable backup.
 */
@Entity("bank_sync_simplefin_reads")
@Index("idx_bank_sync_simplefin_reads_credential", [
  "credentialId",
  "fetchedAt",
])
@Index("idx_bank_sync_simplefin_reads_fetched_at", ["fetchedAt"])
export class BankSyncSimplefinRead {
  @PrimaryGeneratedColumn("uuid")
  id: string;
  @Column({ type: "uuid", name: "user_id" })
  userId: string;
  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;
  @Column({ type: "uuid", name: "credential_id" })
  credentialId: string;
  @ManyToOne(() => BankSyncCredential, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "credential_id", referencedColumnName: "id" },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  credential?: BankSyncCredential;
  @Column({ type: "varchar", length: 64, name: "access_url_hash" })
  accessUrlHash: string;
  @Column({ type: "date", name: "date_from" })
  dateFrom: string;
  @Column({ type: "date", name: "date_to" })
  dateTo: string;
  @Column({ type: "boolean", name: "reaches_present" })
  reachesPresent: boolean;
  @Column({ type: "boolean" })
  padded: boolean;
  @Column({
    type: "timestamptz",
    name: "fetched_at",
    default: () => "CURRENT_TIMESTAMP",
  })
  fetchedAt: Date;
  @Column({ type: "text", name: "payload_enc" })
  payloadEnc: string;
}
