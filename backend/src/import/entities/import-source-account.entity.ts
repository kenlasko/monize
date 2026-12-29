import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { Account } from "../../accounts/entities/account.entity";

/**
 * The account a bank account's OFX statements go to, as the person confirmed
 * it on an import (docs/specs/ofx-statement-accounts.md). The bank's account
 * number is never stored: only an HMAC of it and its last four characters.
 */
@Entity("import_source_accounts")
export class ImportSourceAccount {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  /** Which key `identityHash` was made with; another key's rows match nothing. */
  @Column({ type: "varchar", length: 16, name: "key_id" })
  keyId: string;

  @Column({ type: "varchar", length: 64, name: "identity_hash" })
  identityHash: string;

  @Column({ type: "varchar", length: 50, name: "account_masked" })
  accountMasked: string;

  @Column({ type: "uuid", name: "account_id" })
  accountId: string;

  @ManyToOne(() => Account, { onDelete: "CASCADE" })
  @JoinColumn({ name: "account_id" })
  account?: Account;

  @CreateDateColumn({ type: "timestamptz", name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ type: "timestamptz", name: "updated_at" })
  updatedAt: Date;
}
