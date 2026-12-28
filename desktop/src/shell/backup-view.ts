import {
  BACKUP_FREQUENCIES,
  BackupSchedule,
  BackupState,
} from "../backup/backup-service";
import { copiesDirOf } from "../backup/backup-folder";
import { SyncedFolder } from "../move/synced-folder";
import { BACKUP_TEXT as T } from "./backup-strings";

/**
 * What the Backups window shows, as plain data sent over IPC; the page puts
 * every field in with `textContent` or a form control's value.
 */

export interface BackupView {
  readonly text: Readonly<Record<string, string>>;
  readonly frequencies: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  /** Opened by the reminder: offers "later" and "don't ask again". */
  readonly prompting: boolean;
  readonly title: string;
  /** Null when no folder is chosen. */
  readonly folder: string | null;
  readonly folderNote: string;
  readonly localNote: string;
  /** Null while the server cannot be asked, so it cannot be changed either. */
  readonly schedule: BackupSchedule | null;
  readonly onExit: boolean;
  readonly status: readonly string[];
  readonly problems: readonly string[];
  readonly busy: boolean;
}

export interface BackupViewInput {
  readonly state: BackupState;
  /** The folder to show: the saved one, or one chosen and not saved yet. */
  readonly folder: string | null;
  readonly synced: SyncedFolder | null;
  readonly backupsDir: string;
  readonly formatDate: (iso: string) => string;
}

/** Until a folder is chosen or the person has had enough. */
export function needsBackupPrompt(state: BackupState): boolean {
  return state.settings.folder === null && !state.settings.dismissed;
}

/** What went wrong and has not been put right, each with what to do about it. */
export function backupProblems(state: BackupState): readonly string[] {
  const { server, settings } = state;
  const failed =
    state.backupFailure ??
    (server?.lastBackupStatus === "failed"
      ? (server.lastBackupError ?? "")
      : null);
  return [
    ...(failed === null ? [] : [T.backupFailed(failed)]),
    ...(server?.lastBackupStatus === "partial" ? [T.backupPartial] : []),
    ...(state.copyFailure === null
      ? []
      : [T.copyFailed(state.copyFailure.problem)]),
    // Only somebody waiting for a copy needs to be told there is none.
    ...(settings.folder === null || state.unencrypted === 0
      ? []
      : [T.unencrypted(state.unencrypted)]),
  ];
}

function statusLines(
  state: BackupState,
  formatDate: (iso: string) => string,
): readonly string[] {
  const { server, settings, busy } = state;
  if (server === null) return [T.noServer];
  if (server.accounts === 0) return [T.noAccount];
  return [
    server.lastBackupAt === null
      ? T.neverBackedUp
      : T.lastBackup(formatDate(server.lastBackupAt)),
    ...(settings.folder === null || settings.copiedAt === null
      ? []
      : [T.lastCopy(formatDate(settings.copiedAt))]),
    ...(busy === "backing-up" ? [T.backingUp] : []),
    ...(busy === "copying" ? [T.copying] : []),
  ];
}

function folderNote(
  folder: string | null,
  synced: SyncedFolder | null,
): string {
  if (folder === null) return "";
  const where = `${T.folderInside(copiesDirOf(folder))}.`;
  if (synced === null) return where;
  return `${where} ${
    synced.certain
      ? T.folderSynced(synced.service)
      : T.folderSyncedMaybe(synced.service)
  }`;
}

export function backupView(input: BackupViewInput): BackupView {
  const { state, folder } = input;
  const { server, settings } = state;
  const prompting = needsBackupPrompt(state);
  return {
    // The sentences that take no value; the rest are composed here.
    text: Object.fromEntries(
      Object.entries(T).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
    frequencies: BACKUP_FREQUENCIES.map((value) => ({
      value,
      label: T.frequencies[value],
    })),
    prompting,
    title: prompting ? T.promptTitle : T.title,
    folder,
    folderNote: folderNote(folder, input.synced),
    localNote: `${T.localToo(input.backupsDir)}.`,
    schedule:
      server === null
        ? null
        : {
            enabled: server.enabled,
            frequency: server.frequency,
            hour: server.hour,
          },
    onExit: settings.onExit ?? true,
    status: statusLines(state, input.formatDate),
    problems: backupProblems(state),
    busy: state.busy !== null,
  };
}

/** What the page sends with Save, or null when it is not that. */
export function parseBackupChoice(
  value: unknown,
): { readonly schedule: BackupSchedule; readonly onExit: boolean } | null {
  if (typeof value !== "object" || value === null) return null;
  const { enabled, frequency, hour, onExit } = value as Record<string, unknown>;
  const known = BACKUP_FREQUENCIES.find((name) => name === frequency);
  if (
    typeof enabled !== "boolean" ||
    typeof onExit !== "boolean" ||
    known === undefined ||
    typeof hour !== "number" ||
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23
  ) {
    return null;
  }
  return { schedule: { enabled, frequency: known, hour }, onExit };
}
