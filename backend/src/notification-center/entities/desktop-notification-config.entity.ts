import {
  Check,
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from "typeorm";

/**
 * The deployment-wide switch for Windows notifications, set on the admin
 * Notifications page beside the browser push switch.
 *
 * Off makes the desktop app raise no Windows notification for any account;
 * each account's per-category Windows column (`NotificationPreference.desktop`)
 * applies only while it is on. An absent row reads as on, so nothing seeds it.
 *
 * Deployment-wide state with no owner column, so the table is RLS-exempt for
 * the same reason `push_instance_config` is
 * (`docs/row-level-security-contract.md`).
 */
@Entity("desktop_notification_config")
@Check("id")
export class DesktopNotificationConfig {
  /** Singleton discriminator: the column admits exactly one value. */
  @PrimaryColumn({ type: "boolean", default: true })
  id: boolean;

  @Column({ name: "windows_enabled", type: "boolean", default: true })
  windowsEnabled: boolean;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
