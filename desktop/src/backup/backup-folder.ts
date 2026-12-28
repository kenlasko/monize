import { randomUUID } from "crypto";
import { mkdir, realpath, rm, stat, writeFile } from "fs/promises";
import { join } from "path";

import { relationOf } from "../move/target";

/**
 * The folder the person chose for copies of their backups. Unlike the data
 * folder it may be one a sync program looks after: a backup is one finished
 * file, not a database that changes while it is uploaded.
 */

/** Monize's own folder inside the chosen one; nothing outside it is touched. */
export const COPIES_DIR = "Monize backups";

export type FolderProblem =
  /** Gone: deleted, or on a drive that is not connected. */
  | "missing"
  /** The data folder is what the copies protect against losing. */
  | "inside-data"
  | "not-writable"
  | "no-space";

export class BackupFolderError extends Error {
  constructor(
    readonly problem: FolderProblem,
    message: string,
  ) {
    super(message);
    this.name = "BackupFolderError";
  }
}

export function copiesDirOf(folder: string): string {
  return join(folder, COPIES_DIR);
}

/** What a failed write to the chosen folder means. */
export function folderErrorFrom(error: unknown): BackupFolderError {
  if (error instanceof BackupFolderError) return error;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  const problem =
    code === "ENOSPC" || code === "EDQUOT"
      ? "no-space"
      : code === "ENOENT" || code === "ENODEV" || code === "ENXIO"
        ? "missing"
        : "not-writable";
  return new BackupFolderError(problem, message);
}

/**
 * Rejects with a `BackupFolderError` unless copies can be written there now.
 * The chosen folder itself is never created: where a drive is not connected,
 * that would write the copies to the disk they are meant to leave.
 */
export async function assertBackupFolder(
  folder: string,
  dataDir: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  try {
    if (!(await stat(folder)).isDirectory()) {
      throw new BackupFolderError("missing", `${folder} is not a folder.`);
    }
    const [real, realData] = await Promise.all([
      realpath(folder),
      realpath(dataDir),
    ]);
    if (["same", "inside"].includes(relationOf(real, realData, platform))) {
      throw new BackupFolderError(
        "inside-data",
        `${folder} is in the data folder.`,
      );
    }
    await mkdir(copiesDirOf(folder), { recursive: true });
    const probe = join(copiesDirOf(folder), `.monize-check-${randomUUID()}`);
    await writeFile(probe, "", { flag: "wx" });
    await rm(probe, { force: true });
  } catch (error) {
    throw folderErrorFrom(error);
  }
}
