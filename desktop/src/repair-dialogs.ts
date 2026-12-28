import { BrowserWindow, dialog, MessageBoxOptions, shell } from "electron";

import { BackupFiles } from "./backup-files";
import { APP_NAME, TEXT } from "./shell/strings";

/**
 * The message boxes for a database that cannot be opened, and the warning
 * about a data folder in a synced folder. Text comes from
 * `shell/repair-strings.ts`. The choice that changes something is never the
 * default button.
 */

const T = TEXT.repair;

async function ask(
  parent: BrowserWindow | null,
  options: MessageBoxOptions,
): Promise<number> {
  const full = { title: APP_NAME, noLink: true, ...options };
  // A box that belongs to a hidden window would be hidden with it.
  const result =
    parent === null || parent.isDestroyed() || !parent.isVisible()
      ? await dialog.showMessageBox(full)
      : await dialog.showMessageBox(parent, full);
  return result.response;
}

/** True only for the button that starts a new database. */
export async function confirmRepair(
  backups: BackupFiles | null,
  backupsDir: string,
): Promise<boolean> {
  const response = await ask(null, {
    type: "warning",
    message: T.confirmTitle,
    detail: T.confirmDetail(
      backups === null
        ? T.noBackup(backupsDir)
        : T.newestBackup(backups.newest, backups.users),
    ),
    buttons: [T.confirmStart, TEXT.cancel],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

export async function showRepairFailed(message: string): Promise<void> {
  await ask(null, {
    type: "error",
    message: T.failedTitle,
    detail: message,
    buttons: [TEXT.close],
  });
}

/** What to do next, now that Monize runs on an empty database. */
export async function showRepaired(
  parent: BrowserWindow | null,
  backups: BackupFiles | null,
  aside: string,
  lanWasOn: boolean,
): Promise<void> {
  const response = await ask(parent, {
    type: "info",
    message: T.doneTitle,
    detail: T.doneDetail(backups?.newest ?? null, aside, lanWasOn),
    buttons: backups === null ? [TEXT.close] : [T.showBackup, TEXT.close],
    defaultId: 0,
    cancelId: backups === null ? 0 : 1,
  });
  if (backups !== null && response === 0)
    shell.showItemInFolder(backups.newest);
}

/** True for "Move data folder...". */
export async function warnSyncedFolder(
  parent: BrowserWindow | null,
  dataDir: string,
  service: string,
): Promise<boolean> {
  const response = await ask(parent, {
    type: "warning",
    message: T.syncedTitle(service),
    detail: T.syncedDetail(dataDir, service),
    buttons: [T.syncedMove, T.syncedLater],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
}
