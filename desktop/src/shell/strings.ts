import { SupervisorStatus } from "../supervisor/types";
import { backupTextFor } from "./backup-strings";
import { lanTextFor } from "./lan-strings";
import { MOVE_TEXT } from "./move-strings";
import { REPAIR_TEXT } from "./repair-strings";
import { systemWords } from "./system-words";

/**
 * Every sentence the shell shows a person, in one place and keyed by id.
 *
 * English only: the shell has no translation framework yet, which is a gap
 * against the repository's every-string-is-translated rule. Keeping the text
 * here, and out of the glue that shows it, is what lets a later translation
 * change one module.
 */

export const APP_NAME = "Monize";

/**
 * What the splash says while the supervisor is in each status. A `Record` over
 * the closed list, so a new status fails the typecheck until it has text.
 */
export const STATUS_TEXT: Readonly<Record<SupervisorStatus, string>> = {
  idle: "Getting ready...",
  postgres: "Starting the database...",
  "db-init": "Preparing the database...",
  "db-migrate": "Updating the database...",
  backend: "Starting the server...",
  frontend: "Starting the web application...",
  ready: "Ready.",
  "restarting-backend": "The server stopped unexpectedly. Restarting it...",
  "restarting-frontend":
    "The web application stopped unexpectedly. Restarting it...",
  fatal: "Monize stopped working.",
  failed: "Monize could not start.",
  stopping: "Shutting down...",
  stopped: "Stopped.",
};

export function textFor(platform: NodeJS.Platform) {
  const { system, account, computer, trayIcon, trayMenu } =
    systemWords(platform);
  return {
    splashPreparing: "Opening the data folder...",
    slowStart:
      "This can take a few minutes the first time Monize starts after it is " +
      "installed or updated. Please wait.",
    bootFailedTitle: "Monize could not start",
    bootFailedAt: "This step failed:",
    startupErrorTitle: "Monize could not start",
    startupErrorUnknown: "An unexpected error stopped Monize from starting:",
    retry: "Retry",
    quit: "Quit",
    showLogs: "Show logs",
    close: "Close",
    copy: "Copy",
    cancel: "Cancel",

    fatalTitle: "Monize stopped working",
    fatalMessage:
      "A part of Monize stopped and could not be restarted. Your data is safe; " +
      "quit Monize and open it again. The logs say what happened.",
    fatalChild: {
      backend: "The server stopped:",
      frontend: "The web application stopped:",
    },

    addressChangedTitle: "Monize has a new address",
    addressChangedMessage:
      "The port Monize used before is taken by another program, so Monize " +
      "moved to a new address:",
    addressChangedDetail:
      "Bookmarks, a browser where Monize is installed as an app, sign-in " +
      "providers registered for the old address and AI assistants connected " +
      "over MCP need the new address. Monize keeps this address from now on.",

    recoveryConfirmTitle: "Show the recovery key?",
    recoveryConfirmMessage:
      "The recovery key is shown on screen in full. Make sure nobody can see " +
      "your screen.",
    recoveryConfirmShow: "Show the key",
    recoveryKeyTitle: "Recovery key",
    recoveryKeyMessage:
      "This key decrypts your two-factor sign-in secrets and every encrypted " +
      `value in your Monize data. ${system} keeps Monize's own copy locked to ` +
      `this ${account}, so it is lost with ${computer}; reading those values ` +
      "from a copy of the data anywhere else needs this key. Store it " +
      "somewhere safe, such as a password manager, and never share it.",
    recoveryKeyCopied: "The recovery key was copied to the clipboard.",

    recoveryReminderTitle: "Save your recovery key",
    recoveryReminderMessage:
      "Monize made a recovery key that decrypts the protected values in your " +
      "data, such as two-factor sign-in secrets and stored mailbox and bank " +
      `credentials. ${system} keeps it locked to this ${account}, so it is ` +
      `lost with ${computer}. Save a copy now in a password manager or another ` +
      `safe place off ${computer}.\n\nAlso keep in-app backups (Settings, Backup ` +
      `& Restore) somewhere other than ${computer}: they restore on any computer.` +
      `\n\nYou can save the key at any time from ${trayIcon}: Show recovery ` +
      "key, or Export recovery key.",
    recoveryReminderButtons: {
      export: "Export to a file...",
      show: "Show the key...",
      later: "Remind me later",
      never: "Don't remind me again",
    },

    recoveryExportConfirmTitle: "Export the recovery key?",
    recoveryExportConfirmMessage:
      "The recovery key decrypts your two-factor sign-in secrets and every " +
      `encrypted value in your Monize data. ${system} keeps Monize's own copy ` +
      `locked to this ${account}, so this file is the copy that outlives ` +
      `${computer}. The file you save holds ` +
      `the key in plain text: keep it somewhere safe and off ${computer}, such as ` +
      "a password manager or a USB drive in a safe place, and never share it.",
    recoveryExportConfirmSave: "Choose where to save it",
    recoveryExportSaveTitle: "Save the recovery key",
    recoveryExportSavedTitle: "The recovery key was saved",
    recoveryExportSavedMessage: (path: string) =>
      `The file is ${path}. Move it somewhere safe and off ${computer}.`,
    recoveryExportFailedTitle: "The recovery key could not be saved",
    recoveryExportFailedMessage: (reason: string) =>
      `Nothing was saved. ${reason}`,
    recoveryExportFileExplanation:
      "This key decrypts the two-factor sign-in secrets and every encrypted " +
      "value in your Monize data. Monize's own copy is locked to one " +
      `${account}; reading those values from a copy of the data anywhere else ` +
      "needs this key.",
    recoveryExportFileKeepSafe:
      "Keep this file somewhere safe and off the computer that runs Monize, and " +
      "never share it: anyone who has it can read your encrypted data.",

    logViewerTitle: "Monize logs",
    logViewerSourceLabel: "Log",
    logViewerPause: "Pause updates",
    logViewerRefresh: "Refresh",
    logViewerEmpty: "Nothing has been logged here yet.",
    logViewerMissing: "This log has not been written yet.",
    logViewerFailed: "This log could not be read.",
    logViewerSources: {
      main: "Monize",
      backend: "Server",
      frontend: "Web application",
      postgres: "Database (Monize's view)",
      "postgres-server": "Database server",
    },
    /** "Move data folder" (`move-strings.ts`). */
    move: MOVE_TEXT,
    /** A damaged database, and a synced data folder (`repair-strings.ts`). */
    repair: REPAIR_TEXT,
    /** Local-network access (`lan-strings.ts`). */
    lan: lanTextFor(platform),
    /** Backups to a chosen folder (`backup-strings.ts`). */
    backup: backupTextFor(platform),

    trayTooltip: "Monize",
    trayOpen: "Open Monize",
    trayOpenInBrowser: "Open in browser",
    trayViewLogs: "View logs",
    trayShowLogs: "Show logs folder",
    trayShowRecoveryKey: "Show recovery key...",
    trayExportRecoveryKey: "Export recovery key...",
    trayStartAtLogin: "Start Monize when I sign in",
    trayCheckForUpdates: "Check for updates",
    trayCheckingForUpdates: "Checking for updates...",
    trayDownloadingUpdate: (percent: number) =>
      `Downloading update... ${percent}%`,
    trayRestartToUpdate: (version: string) => `Restart to update to ${version}`,
    trayInstallingUpdate: "Installing update...",
    trayQuit: "Quit Monize",
    /** The window's menu bar entry; "&" makes Alt+M open it. */
    appMenuMonize: "&Monize",

    updateUpToDateTitle: "Monize is up to date",
    updateUpToDateMessage: (version: string) =>
      `You have the newest version, ${version}.`,
    updateNoBuildTitle: "There is no update to install yet",
    updateNoBuildMessage: (version: string) =>
      `The newest Monize release has no download for ${computer} yet. ` +
      `Try again later. You have version ${version}, which keeps working.`,
    updateFailedTitle: "Monize could not check for updates",
    updateFailedMessage:
      "The check or the download did not complete. Check the internet " +
      `connection and try again from ${trayIcon}; the logs say what happened. ` +
      "Monize keeps working as it is.",
    updateReadyTitle: (version: string) =>
      `Monize ${version} is ready to install`,
    updateReadyMessage:
      "Monize closes, stops its database and installs the update, then opens " +
      "again. This takes a minute or two; your data stays where it is.",
    updateRestartNow: "Restart now",
    updateLater: "Later",
    updateNotificationBody: `Click here, or choose Restart to update in ${trayMenu}, when it suits you.`,

    // macOS, while builds are not signed (`mac-app.ts`): the person installs it.
    trayGetUpdate: (version: string) => `Get Monize ${version}...`,
    updateAvailableTitle: (version: string) => `Monize ${version} is available`,
    updateAvailableMessage:
      "Your browser downloads the new version. When it has finished, quit " +
      "Monize, open the downloaded file and drag Monize onto the Applications " +
      "folder, replacing the old one. Your data stays where it is.",
    updateAvailableNotificationBody: "Click here to download it.",
    updateDownload: "Download",

    moveToApplicationsTitle: "Move Monize to the Applications folder?",
    moveToApplicationsMessage:
      "Monize is running from the file it was downloaded in. It has to be in " +
      "the Applications folder to keep working once that file is ejected or " +
      "deleted. A Monize that is already there is replaced; your data stays " +
      "where it is.",
    moveToApplications: "Move and open",
    moveToApplicationsLater: "Not now",
    moveToApplicationsFailed: "Monize could not be moved",
    moveToApplicationsFailedMessage: (reason: string) =>
      `Drag Monize onto the Applications folder yourself. ${reason}`,

    // The page composes each notification's own title and body in the reader's
    // language; only the summary for a burst is the shell's.
    notificationsMoreTitle: "Monize",
    notificationsMoreBody: (count: number) =>
      count === 1
        ? "1 more notification is waiting in Monize."
        : `${count} more notifications are waiting in Monize.`,
  } as const;
}

/** The text for the system this runs on. */
export const TEXT = textFor(process.platform);
