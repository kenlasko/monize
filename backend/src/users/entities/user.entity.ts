import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  OneToOne,
} from "typeorm";
import { Exclude } from "class-transformer";
import { UserPreference } from "./user-preference.entity";

@Entity("users")
export class User {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  /**
   * The sign-in name, stored lower-cased (`normalizeUsername`). Unique without
   * regard to case (`idx_users_username_lower`). Nullable in the schema only so
   * the migration that added it stays expand-only; every writer sets it.
   */
  @Column({ type: "varchar", nullable: true })
  username: string | null;

  /** Where outgoing email goes. Optional: an account may have none. */
  @Column({ type: "varchar", unique: true, nullable: true })
  email: string | null;

  @Column({ name: "password_hash", type: "varchar", nullable: true })
  @Exclude()
  passwordHash: string | null;

  /**
   * The holder chose to sign in without a password. Only meaningful for a local
   * account whose `passwordHash` is null (`isPasswordlessAccount`).
   */
  @Column({ default: false })
  passwordless: boolean;

  @Column({ name: "first_name", type: "varchar", nullable: true })
  firstName: string | null;

  @Column({ name: "last_name", type: "varchar", nullable: true })
  lastName: string | null;

  @Column({ name: "auth_provider", default: "local" })
  authProvider: string;

  @Column({
    name: "oidc_subject",
    type: "varchar",
    unique: true,
    nullable: true,
  })
  oidcSubject: string | null;

  @Column({ name: "is_active", default: true })
  isActive: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;

  @Column({ name: "last_login", type: "timestamp", nullable: true })
  lastLogin: Date | null;

  @Column({ name: "last_activity_at", type: "timestamp", nullable: true })
  lastActivityAt: Date | null;

  @Column({ name: "reset_token", type: "varchar", nullable: true })
  @Exclude()
  resetToken: string | null;

  @Column({ name: "reset_token_expiry", type: "timestamp", nullable: true })
  @Exclude()
  resetTokenExpiry: Date | null;

  // Gates local login. New self-service registrants who sign up while SMTP is
  // enabled start unverified and must confirm their email before they can log
  // in; every other creation path (bootstrap user, admin-created users,
  // invited delegates, OIDC users) creates the row already verified.
  @Column({ name: "email_verified", default: false })
  emailVerified: boolean;

  @Column({
    name: "email_verification_token",
    type: "varchar",
    nullable: true,
  })
  @Exclude()
  emailVerificationToken: string | null;

  @Column({
    name: "email_verification_token_expiry",
    type: "timestamp",
    nullable: true,
  })
  @Exclude()
  emailVerificationTokenExpiry: Date | null;

  // A self-service email change waiting for its confirmation link to be
  // followed. `email` stays the live address until then; the token column holds
  // only the sha256 hash of what was emailed to `pendingEmail`.
  @Column({ name: "pending_email", type: "varchar", nullable: true })
  pendingEmail: string | null;

  @Column({ name: "email_change_token", type: "varchar", nullable: true })
  @Exclude()
  emailChangeToken: string | null;

  @Column({
    name: "email_change_token_expiry",
    type: "timestamp",
    nullable: true,
  })
  @Exclude()
  emailChangeTokenExpiry: Date | null;

  @Column({ type: "varchar", default: "user" })
  role: string;

  @Column({ name: "must_change_password", default: false })
  mustChangePassword: boolean;

  @Column({ name: "two_factor_secret", type: "varchar", nullable: true })
  @Exclude()
  twoFactorSecret: string | null;

  @Column({
    name: "pending_two_factor_secret",
    type: "varchar",
    nullable: true,
  })
  @Exclude()
  pendingTwoFactorSecret: string | null;

  @Column({ name: "failed_login_attempts", type: "int", default: 0 })
  failedLoginAttempts: number;

  @Column({ name: "locked_until", type: "timestamp", nullable: true })
  lockedUntil: Date | null;

  @Column({ name: "backup_codes", type: "text", nullable: true })
  @Exclude()
  backupCodes: string | null;

  @Column({
    name: "oidc_link_pending",
    type: "boolean",
    default: false,
  })
  oidcLinkPending: boolean;

  @Column({
    name: "oidc_link_token",
    type: "varchar",
    nullable: true,
  })
  @Exclude()
  oidcLinkToken: string | null;

  @Column({
    name: "oidc_link_expires_at",
    type: "timestamp",
    nullable: true,
  })
  @Exclude()
  oidcLinkExpiresAt: Date | null;

  @Column({
    name: "pending_oidc_subject",
    type: "varchar",
    nullable: true,
  })
  @Exclude()
  pendingOidcSubject: string | null;

  // True when the row exists solely as an owner-managed delegate identity
  // (created via the Shared Access flow, never claimed via /register).
  // Hides the user from admin User Management and the delegate's own
  // context list. Cleared the moment the row is claimed via /register so
  // the user becomes a full account.
  @Column({ name: "is_delegate_only", type: "boolean", default: false })
  isDelegateOnly: boolean;

  @Column({
    name: "backup_encryption_enabled",
    type: "boolean",
    default: false,
  })
  backupEncryptionEnabled: boolean;

  // Legacy: a recoverable copy of the backup password. Superseded by the three
  // backup_key_* columns and cleared as each row is converted
  // (docs/specs/backup-envelope-key-wrapping.md); nothing writes it any more.
  @Column({ name: "backup_password_enc", type: "text", nullable: true })
  @Exclude()
  backupPasswordEnc: string | null;

  // The user's backup data key (base64) as ciphertext under ENCRYPTION_KEY,
  // so the automatic backup can be encrypted without the password.
  @Column({ name: "backup_key_enc", type: "text", nullable: true })
  @Exclude()
  backupKeyEnc: string | null;

  // The same data key wrapped under the password that opens this user's
  // backups (base64); copied into every automatic backup's header.
  @Column({ name: "backup_key_wrap", type: "text", nullable: true })
  @Exclude()
  backupKeyWrap: string | null;

  // SHA-256 of the password_hash the wrap was made for; NULL when the wrap is
  // under an OIDC account's dedicated backup password.
  @Column({
    name: "backup_key_password_ref",
    type: "varchar",
    length: 64,
    nullable: true,
  })
  @Exclude()
  backupKeyPasswordRef: string | null;

  @OneToOne(() => UserPreference, (preference) => preference.user)
  preferences: UserPreference;
}
