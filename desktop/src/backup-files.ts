import { readdir } from "fs/promises";
import { join } from "path";

/**
 * The automatic backups the backend has written into the data folder, as far
 * as the shell needs them: when the database cannot be opened, nothing but
 * the files' names can say how recent the newest one is. The names are the
 * backend's (`backend/src/backup/backup-file-names.ts`); each user's files are
 * in a folder of their own, a few levels down.
 *
 * A `partial` backup is left out, as it misses attachments.
 */

const COMPLETE_BACKUP =
  /^monize-backup-(?:(daily|weekly)-(\d{4}-\d{2}-\d{2})|(monthly)-(\d{2}-\d{2}))\.(json\.gz|mzbe)$/;

/** The three kinds of complete backup, each with a retention count of its own. */
export type BackupTier = "daily" | "weekly" | "monthly";

/** Deeper than the backend's own folders, and a bound if a link loops. */
const MAX_DEPTH = 5;

export interface BackupName {
  readonly tier: BackupTier;
  /** The day it covers, as `YYYY-MM-DD`. */
  readonly day: string;
  /** Only a `.mzbe` file is encrypted. */
  readonly encrypted: boolean;
}

export interface BackupFile extends BackupName {
  readonly name: string;
  readonly path: string;
  /** The folder it is in, which the backend names after the account. */
  readonly folder: string;
}

export interface BackupFiles {
  /** The full path of the newest complete backup. */
  readonly newest: string;
  /** How many folders, so users, have one. */
  readonly users: number;
}

/** Null for a file that is not a complete backup. */
export function parseBackupName(name: string): BackupName | null {
  const match = COMPLETE_BACKUP.exec(name);
  if (match === null) return null;
  return {
    tier: (match[1] ?? match[3]) as BackupTier,
    day: match[2] ?? `20${match[4]}-01`,
    encrypted: match[5] === "mzbe",
  };
}

/** The day a backup covers, or null for a file that is not a complete one. */
export function backupDay(name: string): string | null {
  return parseBackupName(name)?.day ?? null;
}

/** Null when there is none, or the folder cannot be read. */
export async function findBackups(folder: string): Promise<BackupFiles | null> {
  const found = await listBackups(folder);
  if (found.length === 0) return null;
  const newest = found.reduce((best, one) => (one.day > best.day ? one : best));
  return {
    newest: newest.path,
    users: new Set(found.map((one) => one.folder)).size,
  };
}

/** Every complete backup under a folder; what cannot be read is left out. */
export function listBackups(folder: string): Promise<readonly BackupFile[]> {
  return scan(folder, 0);
}

async function scan(
  folder: string,
  depth: number,
): Promise<readonly BackupFile[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(
    () => [],
  );
  const here = entries
    .filter((entry) => entry.isFile())
    .map((entry) => ({ name: entry.name, parsed: parseBackupName(entry.name) }))
    .filter((file) => file.parsed !== null)
    .map(({ name, parsed }) => ({
      ...(parsed as BackupName),
      name,
      folder,
      path: join(folder, name),
    }));
  if (depth >= MAX_DEPTH) return here;
  const below = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => scan(join(folder, entry.name), depth + 1)),
  );
  return [...here, ...below.flat()];
}
