import { Notification } from "electron";
import { join } from "path";

import { BackupFiles, findBackups } from "./backup-files";
import { DataPaths } from "./app-paths";
import { copiesDirOf } from "./backup/backup-folder";
import { BackupService, createBackupService } from "./backup/backup-service";
import {
  BACKUP_SETTINGS_FILE,
  readBackupSettings,
} from "./backup/backup-settings";
import { createBackupWindow } from "./backup-window";
import { Runtime } from "./runtime";
import { BACKUP_TEXT } from "./shell/backup-strings";
import { backupProblems, needsBackupPrompt } from "./shell/backup-view";

/**
 * Backups to a chosen folder, as the main process holds them: the service
 * (`backup/backup-service.ts`), its window, and the one notification a launch
 * may show when a copy fails.
 */

export interface BackupFeature {
  readonly service: BackupService;
  readonly needsAttention: boolean;
  show(): void;
  /** Ask for a folder, unless one is chosen or they said not to. */
  prompt(): void;
  close(): void;
}

export interface BackupFeatureOptions {
  readonly runtime: Runtime;
  /** Where the compiled main process is: `__dirname`. */
  readonly distDir: string;
  readonly iconPath: string;
  /** `needsAttention` changed. */
  readonly onAttention: () => void;
}

export function createBackupFeature(
  options: BackupFeatureOptions,
): BackupFeature {
  const { runtime, distDir } = options;
  const { data } = runtime.paths;
  const service = createBackupService({
    dataDir: data.dataDir,
    backupsDir: data.backups,
    backend: runtime.supervisor.backend,
    logger: runtime.logger,
    timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const window = createBackupWindow({
    htmlPath: join(distDir, "backup-window", "backup-window.html"),
    preloadPath: join(distDir, "backup-preload.js"),
    iconPath: options.iconPath,
    service,
    backupsDir: data.backups,
    logger: runtime.logger,
  });
  // The decision is read once; whatever asks first waits for it.
  const loaded = service.load();
  let needsAttention = false;
  // Held so a click on it still reaches us after a garbage collection.
  let notification: Notification | null = null;

  function notifyOnce(): void {
    if (notification !== null || !Notification.isSupported()) return;
    notification = new Notification({
      title: BACKUP_TEXT.failedNotificationTitle,
      body: BACKUP_TEXT.failedNotificationBody,
    });
    notification.on("click", () => window.show());
    notification.show();
  }

  service.onChange(() => {
    if (service.state.copyFailure !== null) notifyOnce();
    const next = backupProblems(service.state).length > 0;
    if (next === needsAttention) return;
    needsAttention = next;
    options.onAttention();
  });
  void loaded.then(() => service.start());

  return {
    service,
    get needsAttention() {
      return needsAttention;
    },
    show: () => window.show(),
    prompt: () =>
      void loaded.then(() => {
        if (needsBackupPrompt(service.state)) window.show();
      }),
    close: () => window.close(),
  };
}

/**
 * The newest backup there is for a repair: this computer's own, else a copy
 * in the folder the person chose.
 */
export async function findAnyBackup(
  data: DataPaths,
): Promise<BackupFiles | null> {
  const local = await findBackups(data.backups);
  if (local !== null) return local;
  const { folder } = await readBackupSettings(
    join(data.dataDir, BACKUP_SETTINGS_FILE),
  );
  return folder === null ? null : findBackups(copiesDirOf(folder));
}
