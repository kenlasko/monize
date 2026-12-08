import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import { withScopedDb } from "../common/db/scoped-db";
import { DesktopNotificationConfig } from "./entities/desktop-notification-config.entity";

/** What the admin page and every account's matrix read. */
export interface WindowsNotificationChannel {
  /** Whether the desktop app may raise Windows notifications for anyone. */
  enabled: boolean;
}

/**
 * Reads and writes the deployment-wide Windows notifications switch.
 *
 * Both run under the caller's own identity: `desktop_notification_config` is
 * RLS-exempt, so a tenant transaction reads and writes it exactly as a system
 * one would, and seeding a bypass would widen the fence for nothing. The write
 * is reachable only from the administrator route.
 */
@Injectable()
export class DesktopNotificationConfigService {
  constructor(private readonly dataSource: DataSource) {}

  /** On unless an administrator switched it off; an absent row is on. */
  async getWindowsChannel(): Promise<WindowsNotificationChannel> {
    return withScopedDb(this.dataSource, async (manager) => {
      const row = await manager
        .getRepository(DesktopNotificationConfig)
        .findOne({ where: { id: true } });
      return { enabled: row ? row.windowsEnabled : true };
    });
  }

  /**
   * One upsert on the singleton key, so two administrators saving at once
   * cannot both miss the row and collide on the insert.
   */
  async setWindowsEnabled(
    enabled: boolean,
  ): Promise<WindowsNotificationChannel> {
    await withScopedDb(this.dataSource, (manager) =>
      manager.query(
        `INSERT INTO desktop_notification_config (id, windows_enabled)
         VALUES (TRUE, $1)
         ON CONFLICT (id) DO UPDATE
           SET windows_enabled = $1, updated_at = CURRENT_TIMESTAMP`,
        [enabled],
      ),
    );
    return { enabled };
  }
}
