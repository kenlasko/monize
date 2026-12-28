import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  IpcMainInvokeEvent,
} from "electron";
import { homedir } from "os";

import { BackupFolderError, copiesDirOf } from "./backup/backup-folder";
import { BackupService } from "./backup/backup-service";
import { openFolder } from "./dialogs";
import { Logger } from "./logger";
import { syncedFolder } from "./move/synced-folder";
import { BACKUP_CHANNELS } from "./shell/backup-channels";
import { BACKUP_TEXT } from "./shell/backup-strings";
import { backupView, BackupView, parseBackupChoice } from "./shell/backup-view";
import { messageOf } from "./supervisor/errors";

/**
 * The Backups window: a local static page in a sandboxed renderer, the device
 * setup window's pattern. A folder the person picks is kept here until they
 * save, so the page never names a path.
 */

export interface BackupWindowOptions {
  readonly htmlPath: string;
  readonly preloadPath: string;
  readonly iconPath: string;
  readonly service: BackupService;
  readonly backupsDir: string;
  readonly logger: Logger;
}

export interface BackupWindow {
  show(): void;
  close(): void;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(app.getSystemLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function reasonOf(error: unknown): string {
  return error instanceof BackupFolderError
    ? BACKUP_TEXT.problems[error.problem]
    : messageOf(error);
}

export function createBackupWindow(options: BackupWindowOptions): BackupWindow {
  const { service, logger } = options;
  let window: BrowserWindow | null = null;
  /** Chosen and not saved; undefined for "as saved". */
  let draft: string | null | undefined;

  const folder = (): string | null =>
    draft === undefined ? service.state.settings.folder : draft;

  function view(): BackupView {
    const shown = folder();
    return backupView({
      state: service.state,
      folder: shown,
      synced:
        shown === null
          ? null
          : syncedFolder(shown, {
              platform: process.platform,
              homeDir: homedir(),
            }),
      backupsDir: options.backupsDir,
      formatDate,
    });
  }

  function changed(): void {
    if (window !== null && !window.isDestroyed()) {
      window.webContents.send(BACKUP_CHANNELS.changed);
    }
  }
  service.onChange(changed);

  async function chooseFolder(parent: BrowserWindow): Promise<string | null> {
    const choice = await dialog.showOpenDialog(parent, {
      title: BACKUP_TEXT.pickTitle,
      buttonLabel: BACKUP_TEXT.pickButton,
      defaultPath: folder() ?? homedir(),
      properties: ["openDirectory", "createDirectory"],
    });
    const [picked] = choice.filePaths;
    if (choice.canceled || picked === undefined) return null;
    try {
      await service.checkFolder(picked);
    } catch (error) {
      logger.warn(`Backups: ${picked} was refused: ${messageOf(error)}`);
      return reasonOf(error);
    }
    draft = picked;
    changed();
    return null;
  }

  async function save(value: unknown): Promise<string> {
    const choice = parseBackupChoice(value);
    if (choice === null) return BACKUP_TEXT.saveFailed("");
    try {
      await service.save({ folder: folder(), ...choice });
      draft = undefined;
      changed();
      return BACKUP_TEXT.saved;
    } catch (error) {
      return BACKUP_TEXT.saveFailed(reasonOf(error));
    }
  }

  /** What each call does; the window it was made from is already checked. */
  function handlers(
    created: BrowserWindow,
  ): Readonly<
    Record<
      Exclude<keyof typeof BACKUP_CHANNELS, "changed">,
      (value: unknown) => unknown
    >
  > {
    return {
      view,
      chooseFolder: () => chooseFolder(created),
      removeFolder: () => {
        draft = null;
        changed();
      },
      save,
      // Its failure is in the state, which the view shows.
      backUpNow: () => service.backUpNow().catch(() => undefined),
      openFolder: async () => {
        const { folder: saved } = service.state.settings;
        await openFolder(
          saved === null ? options.backupsDir : copiesDirOf(saved),
          logger,
        );
      },
      later: () => created.close(),
      never: async () => {
        await service.dismiss();
        created.close();
      },
    };
  }

  function open(): BrowserWindow {
    const created = new BrowserWindow({
      width: 680,
      height: 780,
      minWidth: 460,
      minHeight: 420,
      show: false,
      title: BACKUP_TEXT.title,
      icon: options.iconPath,
      autoHideMenuBar: true,
      webPreferences: {
        preload: options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
      },
    });
    const contents = created.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    created.once("ready-to-show", () => created.show());
    const actions = Object.entries(handlers(created));
    const channelOf = (name: string): string =>
      BACKUP_CHANNELS[name as keyof typeof BACKUP_CHANNELS];
    for (const [name, action] of actions) {
      ipcMain.handle(
        channelOf(name),
        (event: IpcMainInvokeEvent, value: unknown) =>
          event.sender === window?.webContents ? action(value) : null,
      );
    }
    created.on("closed", () => {
      window = null;
      draft = undefined;
      actions.forEach(([name]) => ipcMain.removeHandler(channelOf(name)));
    });
    created.loadFile(options.htmlPath).catch((error: unknown) => {
      logger.warn(`The Backups page could not be loaded: ${String(error)}`);
    });
    return created;
  }

  return {
    show() {
      void service.refresh();
      if (window === null) {
        window = open();
        return;
      }
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    },
    close() {
      window?.close();
    },
  };
}
