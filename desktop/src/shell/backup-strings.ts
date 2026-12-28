import type { FolderProblem } from "../backup/backup-folder";
import type { BackupFrequency } from "../backup/backup-service";
import { systemWords } from "./system-words";

/**
 * The text of the Backups window, its tray item and the backup made when
 * Monize closes. Part of `TEXT` (`strings.ts`, as `TEXT.backup`); kept in its
 * own file only for size.
 */
export function backupTextFor(platform: NodeJS.Platform) {
  const { computer, trayIcon } = systemWords(platform);
  const problems: Readonly<Record<FolderProblem, string>> = {
    missing:
      "The folder cannot be found. If it is on a drive or in a cloud folder, " +
      "connect the drive or start the cloud program.",
    "inside-data":
      "That folder is inside Monize's own data folder, so it would be lost " +
      "with it. Choose another one.",
    "not-writable": "Monize is not allowed to write to that folder.",
    "no-space": "There is no room left in that folder.",
  };
  const frequencies: Readonly<Record<BackupFrequency, string>> = {
    every6hours: "Every 6 hours",
    every12hours: "Every 12 hours",
    daily: "Every day",
    weekly: "Every week",
  };
  return {
    tray: "Backups...",
    trayAttention: "Backups need attention...",

    title: "Backups",
    promptTitle: "Keep a copy of your data somewhere safe",
    intro:
      "Choose where Monize keeps copies of your backups. A folder that " +
      "OneDrive, iCloud Drive, Dropbox or Google Drive looks after works " +
      `well: your data then survives if ${computer} is lost or breaks.`,
    encrypted:
      "Each backup is encrypted with your Monize password. You need that " +
      "password to restore it, and nobody can recover it for you.",

    folderHeading: "Where",
    noFolder: "No folder chosen yet",
    chooseFolder: "Choose folder...",
    changeFolder: "Change...",
    removeFolder: "Stop copying",
    folderInside: (path: string) => `Copies go to ${path}`,
    folderSynced: (service: string) =>
      `${service} looks after this folder, so your backups are also kept online.`,
    folderSyncedMaybe: (service: string) =>
      `If ${service} syncs this folder, your backups are also kept online.`,
    pickTitle: "Choose a folder for your backups",
    pickButton: "Use this folder",
    localToo: (path: string) =>
      `Monize also keeps recent backups on ${computer}, in ${path}`,

    whenHeading: "When",
    schedule: "Back up automatically",
    frequencies,
    at: "at",
    starting: "starting at",
    missed:
      "If Monize is not running then, the backup is made soon after it next " +
      "starts.",
    onExit: "Also back up when I quit Monize, if anything changed",

    statusHeading: "Now",
    lastBackup: (when: string) => `Last backup: ${when}`,
    neverBackedUp: "No backup has been made yet",
    lastCopy: (when: string) => `Copies up to date: ${when}`,
    backingUp: "Backing up...",
    copying: "Copying to your folder...",
    noAccount:
      "Backups start once you have created your Monize account. You can " +
      "choose the settings now.",
    noServer: "Monize's server is not answering, so the schedule is not shown.",
    backupFailed: (reason: string) => `The last backup did not work: ${reason}`,
    backupPartial:
      "The last backup left out some attachments, so it was not copied. " +
      "Admin, Backups in Monize says which.",
    copyFailed: (problem: FolderProblem) =>
      `The last copy did not work. ${problems[problem]}`,
    unencrypted: (count: number) =>
      (count === 1
        ? "One account's backup is not encrypted yet, so it was not copied. "
        : `${count} accounts' backups are not encrypted yet, so they were not copied. `) +
      "Sign in to that account, open Settings, Backup & Restore and turn on " +
      "Backup Encryption with your password. Then choose Back up now.",
    problems,

    save: "Save",
    saved: "Saved.",
    saveFailed: (reason: string) => `Nothing was saved: ${reason}`,
    backUpNow: "Back up now",
    showFolder: "Open folder",
    later: "Remind me later",
    never: "Don't ask again",

    failedNotificationTitle: "Monize could not copy your backup",
    failedNotificationBody: "Click here to see why.",

    exitTitle: "Backing up before Monize closes...",
    exitDetail: "This usually takes a few seconds.",
    exitSkip: "Skip and quit",
    exitFailedTitle: "The backup did not work",
    exitFailedDetail: (reason: string) =>
      `${reason} Your data is safe on ${computer}. Monize closes by itself in ` +
      "two minutes.",
    exitQuit: "Quit without a backup",
    openLater: `You can change this at any time from ${trayIcon}.`,
  } as const;
}

/** The text for the system this runs on. */
export const BACKUP_TEXT = backupTextFor(process.platform);
