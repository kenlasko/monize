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
  /^monize-backup-(?:(?:daily|weekly)-(\d{4}-\d{2}-\d{2})|monthly-(\d{2}-\d{2}))\.(?:json\.gz|mzbe)$/;

/** Deeper than the backend's own folders, and a bound if a link loops. */
const MAX_DEPTH = 5;

export interface BackupFiles {
  /** The full path of the newest complete backup. */
  readonly newest: string;
  /** How many folders, so users, have one. */
  readonly users: number;
}

/** The day a backup covers, or null for a file that is not a complete one. */
export function backupDay(name: string): string | null {
  const match = COMPLETE_BACKUP.exec(name);
  if (match === null) return null;
  return match[1] ?? `20${match[2]}-01`;
}

/** Null when there is none, or the folder cannot be read. */
export async function findBackups(folder: string): Promise<BackupFiles | null> {
  const found = await scan(folder, 0);
  if (found.length === 0) return null;
  const newest = found.reduce((best, one) => (one.day > best.day ? one : best));
  return {
    newest: newest.path,
    users: new Set(found.map((one) => one.folder)).size,
  };
}

interface Found {
  readonly folder: string;
  readonly path: string;
  readonly day: string;
}

async function scan(folder: string, depth: number): Promise<readonly Found[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(
    () => [],
  );
  const here = entries
    .filter((entry) => entry.isFile())
    .map((entry) => ({
      folder,
      path: join(folder, entry.name),
      day: backupDay(entry.name),
    }))
    .filter((file): file is Found => file.day !== null);
  if (depth >= MAX_DEPTH) return here;
  const below = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => scan(join(folder, entry.name), depth + 1)),
  );
  return [...here, ...below.flat()];
}
