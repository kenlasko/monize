import { BackupState, ServerBackupStatus } from "../backup/backup-service";
import { NO_BACKUP_SETTINGS } from "../backup/backup-settings";
import { BACKUP_TEXT as T } from "./backup-strings";
import {
  backupProblems,
  backupView,
  needsBackupPrompt,
  parseBackupChoice,
} from "./backup-view";

const SERVER: ServerBackupStatus = {
  accounts: 1,
  enabled: true,
  frequency: "weekly",
  hour: 9,
  retention: { daily: 7, weekly: 4, monthly: 6 },
  lastBackupAt: "2026-12-28T02:00:00.000Z",
  lastBackupStatus: "success",
  lastBackupError: null,
  nextBackupAt: null,
};
const STATE: BackupState = {
  settings: NO_BACKUP_SETTINGS,
  server: SERVER,
  busy: null,
  copyFailure: null,
  backupFailure: null,
  unencrypted: 0,
};
const saved = { ...NO_BACKUP_SETTINGS, folder: "/cloud", onExit: false };

const view = (state: Partial<BackupState> = {}, folder: string | null = null) =>
  backupView({
    state: { ...STATE, ...state },
    folder,
    synced: folder === null ? null : { service: "Dropbox", certain: true },
    backupsDir: "/data/backups",
    formatDate: (iso) => `<${iso.slice(0, 10)}>`,
  });

describe("backupView", () => {
  it("asks for a folder until there is one, or the person has had enough", () => {
    expect(needsBackupPrompt(STATE)).toBe(true);
    expect(needsBackupPrompt({ ...STATE, settings: saved })).toBe(false);
    expect(
      needsBackupPrompt({
        ...STATE,
        settings: { ...NO_BACKUP_SETTINGS, dismissed: true },
      }),
    ).toBe(false);
    expect(view()).toMatchObject({ prompting: true, title: T.promptTitle });
  });

  it("proposes a backup on exit, and shows the server's schedule", () => {
    expect(view()).toMatchObject({
      onExit: true,
      schedule: { enabled: true, frequency: "weekly", hour: 9 },
    });
    expect(view({ settings: saved }).onExit).toBe(false);
    expect(view({ server: null })).toMatchObject({
      schedule: null,
      status: [T.noServer],
    });
  });

  it("names the program that looks after the chosen folder", () => {
    const { folder, folderNote } = view({}, "/home/me/Dropbox");
    expect(folder).toBe("/home/me/Dropbox");
    expect(folderNote).toContain(T.folderSynced("Dropbox"));
    expect(folderNote).toContain("Monize backups");
  });

  it("says when the last backup and copy were, and what is happening", () => {
    expect(
      view({
        settings: { ...saved, copiedAt: "2026-12-27T00:00:00.000Z" },
        busy: "copying",
      }).status,
    ).toEqual([
      T.lastBackup("<2026-12-28>"),
      T.lastCopy("<2026-12-27>"),
      T.copying,
    ]);
    expect(view({ server: { ...SERVER, accounts: 0 } }).status).toEqual([
      T.noAccount,
    ]);
  });

  it("lists each problem with what to do about it", () => {
    expect(backupProblems(STATE)).toEqual([]);
    expect(
      backupProblems({
        ...STATE,
        settings: saved,
        server: {
          ...SERVER,
          lastBackupStatus: "failed",
          lastBackupError: "disk full",
        },
        copyFailure: { problem: "missing", message: "ENOENT" },
        unencrypted: 2,
      }),
    ).toEqual([
      T.backupFailed("disk full"),
      T.copyFailed("missing"),
      T.unencrypted(2),
    ]);
    expect(
      backupProblems({
        ...STATE,
        server: { ...SERVER, lastBackupStatus: "partial" },
      }),
    ).toEqual([T.backupPartial]);
    // With no folder to copy to, an unencrypted backup is missing nowhere.
    expect(backupProblems({ ...STATE, unencrypted: 1 })).toEqual([]);
  });

  it("accepts only a whole choice from the page", () => {
    const choice = {
      enabled: true,
      frequency: "daily",
      hour: 2,
      onExit: true,
    };
    expect(parseBackupChoice(choice)).toEqual({
      schedule: { enabled: true, frequency: "daily", hour: 2 },
      onExit: true,
    });
    for (const wrong of [
      null,
      { ...choice, hour: 24 },
      { ...choice, hour: "2" },
      { ...choice, frequency: "hourly" },
      { ...choice, onExit: undefined },
    ]) {
      expect(parseBackupChoice(wrong)).toBeNull();
    }
  });
});
