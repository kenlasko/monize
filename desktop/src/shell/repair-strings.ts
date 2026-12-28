/**
 * The text for a database that cannot be opened, and for a data folder in a
 * synced folder. Part of `TEXT` (`strings.ts`, as `TEXT.repair`); kept in its
 * own file only for size.
 */
export const REPAIR_TEXT = {
  splashTitle: "The database is damaged",
  splashDetail:
    "Monize cannot open its database. Nothing has been deleted. Choose " +
    "Repair to see which backup there is and to start again from it.",
  /** The last move's old folder is still there: going back comes first. */
  splashDetailGoBack:
    "Monize cannot open the database in the folder your data was moved to. " +
    "Nothing has been deleted. Go back to the previous folder when Monize " +
    "asks; choose Retry to be asked again.",
  button: "Repair...",

  confirmTitle: "Start again with a new database?",
  confirmDetail: (backup: string) =>
    "Monize puts the damaged database aside and starts with an empty one. " +
    "You then sign up again and restore your data from a backup.\n\n" +
    `${backup}\n\n` +
    "Nothing is deleted: the damaged database stays in the data folder, so it " +
    "can still be looked at later.",
  newestBackup: (file: string, users: number) =>
    `Newest automatic backup:\n${file}\n\n` +
    "Anything entered after it will be missing. If it is encrypted, you need " +
    "the password you had when it was made." +
    (users > 1
      ? ` There are backups for ${users} users; each restores their own.`
      : ""),
  noBackup: (folder: string) =>
    `Monize found no complete automatic backup in ${folder}. Unless you have ` +
    "a backup somewhere else, choose Cancel and ask for help first.",
  confirmStart: "Start with a new database",

  failedTitle: "The damaged database could not be put aside",

  doneTitle: "Monize is running with a new, empty database",
  doneDetail: (backup: string | null, aside: string, lanWasOn: boolean) =>
    "To bring your data back:\n\n" +
    "1. Sign up again. The first account becomes the administrator.\n" +
    "2. Open Settings, Backup & Restore, and choose Restore from Backup.\n" +
    `3. Choose ${backup === null ? "your backup file" : `this file:\n${backup}`}\n\n` +
    (lanWasOn
      ? "Other devices on your network can no longer connect. Turn that on " +
        "again only after you have signed up: the first person to sign up " +
        "becomes the administrator.\n\n"
      : "") +
    `The damaged database is now in:\n${aside}`,
  showBackup: "Show the backup file",

  syncedTitle: (service: string) =>
    `Your Monize data is in a folder that ${service} keeps in sync`,
  syncedDetail: (dir: string, service: string) =>
    `${dir}\n\n${service} copies the database's files one at a time while they ` +
    "change, which can damage the database so that Monize no longer starts. " +
    "Move the data to a folder that is not synced. To keep a copy in " +
    `${service}, copy the backup files there instead.`,
  syncedMove: "Move data folder...",
  syncedLater: "Not now",
} as const;
