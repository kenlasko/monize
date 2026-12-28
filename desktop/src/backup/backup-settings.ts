import { readFile } from "fs/promises";

import { writeFileAtomic } from "../atomic-write";

/**
 * What the person decided about backups on this computer, and what has been
 * copied, in `backup-copies.json` at the top of the data folder. The schedule
 * is not here: it is the server's own policy, the one Admin > Backups shows.
 *
 * A file that is missing or cannot be read costs one more question and one
 * more round of copying, never a backup, so neither is an error.
 */

export const BACKUP_SETTINGS_FILE = "backup-copies.json";

/** The last complete backup of one account. */
export interface CompleteBackup {
  readonly filename: string;
  /** The digest of the data in it (`backend/src/backup/backup-fingerprint.ts`). */
  readonly fingerprint: string;
}

export interface BackupSettings {
  /** The folder the person chose, or null. */
  readonly folder: string | null;
  /** Null until they have decided; the window then proposes true. */
  readonly onExit: boolean | null;
  /** "Don't ask again". */
  readonly dismissed: boolean;
  /** When the chosen folder last held every backup it should. */
  readonly copiedAt: string | null;
  /** `<account>/<file>` to the size and time of the local file it was copied from. */
  readonly copied: Readonly<Record<string, string>>;
  /** By account id. */
  readonly complete: Readonly<Record<string, CompleteBackup>>;
}

export const NO_BACKUP_SETTINGS: BackupSettings = {
  folder: null,
  onExit: null,
  dismissed: false,
  copiedAt: null,
  copied: {},
  complete: {},
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function completeFrom(value: unknown): CompleteBackup | null {
  if (!isRecord(value)) return null;
  const { filename, fingerprint } = value;
  return typeof filename === "string" && typeof fingerprint === "string"
    ? { filename, fingerprint }
    : null;
}

export function parseBackupSettings(text: string): BackupSettings {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return NO_BACKUP_SETTINGS;
  }
  if (!isRecord(data)) return NO_BACKUP_SETTINGS;
  const copied = isRecord(data.copied) ? data.copied : {};
  const complete = isRecord(data.complete) ? data.complete : {};
  return {
    folder: stringOrNull(data.folder),
    onExit: typeof data.onExit === "boolean" ? data.onExit : null,
    dismissed: data.dismissed === true,
    copiedAt: stringOrNull(data.copiedAt),
    copied: Object.fromEntries(
      Object.entries(copied).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
    complete: Object.fromEntries(
      Object.entries(complete)
        .map(([id, value]) => [id, completeFrom(value)] as const)
        .filter(
          (entry): entry is readonly [string, CompleteBackup] =>
            entry[1] !== null,
        ),
    ),
  };
}

export async function readBackupSettings(
  file: string,
): Promise<BackupSettings> {
  try {
    return parseBackupSettings(await readFile(file, "utf8"));
  } catch {
    return NO_BACKUP_SETTINGS;
  }
}

export function writeBackupSettings(
  file: string,
  settings: BackupSettings,
): Promise<void> {
  const text = `${JSON.stringify({ version: 1, ...settings }, null, 2)}\n`;
  return writeFileAtomic(file, Buffer.from(text, "utf8"));
}
