import { contextBridge, ipcRenderer } from "electron";

/**
 * The Backups page's preload. The page gets `window.monizeBackup`; it never
 * sees `ipcRenderer`, and only `save` carries a value, which the main process
 * checks. A folder is never named by the page: the main process opens the
 * system's own dialog. Sandboxed, so the channel names are a copy of
 * `shell/backup-channels.ts`, held equal by `backup-preload.spec.ts`.
 */

export const BACKUP_API_NAME = "monizeBackup";
export const BACKUP_CHANNELS = {
  view: "monize-backup:view",
  chooseFolder: "monize-backup:choose-folder",
  removeFolder: "monize-backup:remove-folder",
  save: "monize-backup:save",
  backUpNow: "monize-backup:back-up-now",
  openFolder: "monize-backup:open-folder",
  later: "monize-backup:later",
  never: "monize-backup:never",
  changed: "monize-backup:changed",
} as const;

export interface BackupApi {
  view(): Promise<unknown>;
  /** Resolves to a sentence when the folder cannot be used, else null. */
  chooseFolder(): Promise<unknown>;
  removeFolder(): Promise<unknown>;
  /** Resolves to the sentence to show. */
  save(choice: unknown): Promise<unknown>;
  backUpNow(): Promise<unknown>;
  openFolder(): Promise<unknown>;
  later(): Promise<unknown>;
  never(): Promise<unknown>;
  subscribe(listener: () => void): void;
}

export const backupApi: BackupApi = {
  view: () => ipcRenderer.invoke(BACKUP_CHANNELS.view),
  chooseFolder: () => ipcRenderer.invoke(BACKUP_CHANNELS.chooseFolder),
  removeFolder: () => ipcRenderer.invoke(BACKUP_CHANNELS.removeFolder),
  save: (choice) => ipcRenderer.invoke(BACKUP_CHANNELS.save, choice),
  backUpNow: () => ipcRenderer.invoke(BACKUP_CHANNELS.backUpNow),
  openFolder: () => ipcRenderer.invoke(BACKUP_CHANNELS.openFolder),
  later: () => ipcRenderer.invoke(BACKUP_CHANNELS.later),
  never: () => ipcRenderer.invoke(BACKUP_CHANNELS.never),
  subscribe(listener) {
    ipcRenderer.on(BACKUP_CHANNELS.changed, () => listener());
  },
};

contextBridge.exposeInMainWorld(BACKUP_API_NAME, backupApi);
