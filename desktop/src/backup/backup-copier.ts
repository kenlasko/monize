import { createHash, randomUUID } from "crypto";
import { createReadStream } from "fs";
import {
  copyFile,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  utimes,
} from "fs/promises";
import { basename, join } from "path";

import {
  BackupFile,
  BackupTier,
  listBackups,
  parseBackupName,
} from "../backup-files";
import {
  assertBackupFolder,
  copiesDirOf,
  folderErrorFrom,
} from "./backup-folder";

/**
 * Copies the backups the server has written into the folder the person chose:
 * `<chosen>/Monize backups/<account id>/<file>`.
 *
 * - Only encrypted files are copied. The chosen folder may be somebody else's
 *   computer; an unencrypted backup stays on this one and is reported.
 * - A copy gets its real name only once its bytes have been read back and
 *   match, so a sync program never uploads half a backup as a whole one.
 * - Old copies are removed by the same counts the server keeps, newest first,
 *   and only after a copy pass that worked. A file missing on this computer is
 *   never a reason to delete its copy: losing the data folder must not empty
 *   the folder that protects against it.
 */

export interface RetentionCounts {
  readonly daily: number;
  readonly weekly: number;
  readonly monthly: number;
}

export interface CopyRequest {
  readonly backupsDir: string;
  readonly dataDir: string;
  readonly folder: string;
  readonly retention: RetentionCounts;
  /** `BackupSettings.copied`. */
  readonly copied: Readonly<Record<string, string>>;
}

export interface CopyReport {
  /** The new `BackupSettings.copied`. */
  readonly copied: Readonly<Record<string, string>>;
  readonly written: number;
  /** Accounts whose newest backup is not encrypted, so was not copied. */
  readonly unencrypted: readonly string[];
}

const ACCOUNT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEMP_PREFIX = ".monize-copy-";
const TIERS: readonly BackupTier[] = ["daily", "weekly", "monthly"];

/** The newest files of each kind, as many as are kept. */
export function newestOfEachTier<T extends { tier: BackupTier; day: string }>(
  files: readonly T[],
  retention: RetentionCounts,
): readonly T[] {
  return TIERS.flatMap((tier) =>
    files
      .filter((file) => file.tier === tier)
      .sort((a, b) => b.day.localeCompare(a.day))
      // A count of 0 still keeps the newest: there may be no other copy.
      .slice(0, Math.max(1, retention[tier])),
  );
}

/** Accounts whose newest complete backup anyone could open. */
export function unencryptedAccounts(
  files: readonly BackupFile[],
): readonly string[] {
  return [...byAccount(files)]
    .filter(([, own]) => {
      const newest = own.reduce((day, f) => (f.day > day ? f.day : day), "");
      const latest = own.filter((file) => file.day === newest);
      return !latest.some((file) => file.encrypted);
    })
    .map(([account]) => account);
}

function byAccount(
  files: readonly BackupFile[],
): ReadonlyMap<string, readonly BackupFile[]> {
  const accounts = new Map<string, readonly BackupFile[]>();
  for (const file of files) {
    const account = basename(file.folder);
    if (!ACCOUNT_ID.test(account)) continue;
    accounts.set(account, [...(accounts.get(account) ?? []), file]);
  }
  return accounts;
}

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Best effort: some network and sync file systems refuse it. */
async function flushToDisk(path: string): Promise<void> {
  const handle = await open(path, "r+");
  try {
    await handle.sync().catch(() => undefined);
  } finally {
    await handle.close();
  }
}

/**
 * The size and time of a local backup, which change whenever the server
 * rewrites it. Null once the server's own retention has removed it.
 */
async function stampOf(path: string): Promise<string | null> {
  try {
    const { size, mtimeMs } = await stat(path);
    return `${size}:${mtimeMs}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function copyVerified(
  from: string,
  to: string,
  dir: string,
): Promise<void> {
  const temp = join(dir, `${TEMP_PREFIX}${randomUUID()}.tmp`);
  try {
    await copyFile(from, temp);
    await flushToDisk(temp);
    const [source, copy] = await Promise.all([sha256(from), sha256(temp)]);
    if (source !== copy) {
      throw new Error(`The copy of ${basename(from)} does not match it.`);
    }
    const { atime, mtime } = await stat(from);
    await utimes(temp, atime, mtime).catch(() => undefined);
    await rename(temp, to);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * The stamp of the file that was copied. The server may replace or remove a
 * backup while it is read, which is not a fault of the chosen folder: a
 * replaced one is copied once more, a removed one is left out (null).
 */
async function copyUnlessReplaced(
  from: string,
  dir: string,
  stamp: string,
): Promise<string | null> {
  const to = join(dir, basename(from));
  try {
    await copyVerified(from, to, dir);
    return stamp;
  } catch (error) {
    const now = await stampOf(from);
    if (now === null) return null;
    if (now === stamp) throw error;
    await copyVerified(from, to, dir);
    return now;
  }
}

/** iCloud Drive may leave `.<name>.icloud` in place of a file it has uploaded. */
function present(name: string, names: ReadonlySet<string>): boolean {
  return names.has(name) || names.has(`.${name}.icloud`);
}

async function copyAccount(
  account: string,
  files: readonly BackupFile[],
  request: CopyRequest,
  copied: Map<string, string>,
): Promise<number> {
  const dir = join(copiesDirOf(request.folder), account);
  await mkdir(dir, { recursive: true });
  const names = new Set(await readdir(dir));
  const leftovers = [...names].filter((name) => name.startsWith(TEMP_PREFIX));
  await Promise.all(
    leftovers.map((name) => rm(join(dir, name), { force: true })),
  );

  let written = 0;
  for (const file of newestOfEachTier(files, request.retention)) {
    const key = `${account}/${file.name}`;
    const before = await stampOf(file.path);
    if (before === null) continue;
    if (copied.get(key) === before && present(file.name, names)) continue;
    const stamp = await copyUnlessReplaced(file.path, dir, before);
    if (stamp === null) continue;
    copied.set(key, stamp);
    written += 1;
  }
  await removeOld(dir, request.retention);
  return written;
}

async function removeOld(
  dir: string,
  retention: RetentionCounts,
): Promise<void> {
  const files = (await readdir(dir)).flatMap((name) => {
    const parsed = parseBackupName(name);
    return parsed === null ? [] : [{ ...parsed, name }];
  });
  const kept = new Set(newestOfEachTier(files, retention));
  const old = files.filter((file) => !kept.has(file));
  await Promise.all(
    old.map((file) => rm(join(dir, file.name), { force: true })),
  );
}

/**
 * Whether a backup has been made that the chosen folder does not have yet, as
 * far as `copied` knows. While there is none, a folder that cannot be reached
 * (an unplugged drive) is nothing to trouble anybody with.
 */
export async function hasUncopied(
  request: Pick<CopyRequest, "backupsDir" | "retention" | "copied">,
): Promise<boolean> {
  const files = await listBackups(request.backupsDir);
  const encrypted = files.filter((file) => file.encrypted);
  for (const [account, own] of byAccount(encrypted)) {
    for (const file of newestOfEachTier(own, request.retention)) {
      const stamp = await stampOf(file.path);
      if (stamp === null) continue;
      if (request.copied[`${account}/${file.name}`] !== stamp) return true;
    }
  }
  return false;
}

/** Rejects with a `BackupFolderError`; what was copied before it stays. */
export async function copyBackups(request: CopyRequest): Promise<CopyReport> {
  const files = await listBackups(request.backupsDir);
  const encrypted = files.filter((file) => file.encrypted);
  const copied = new Map(Object.entries(request.copied));
  let written = 0;
  await assertBackupFolder(request.folder, request.dataDir);
  try {
    for (const [account, own] of byAccount(encrypted)) {
      written += await copyAccount(account, own, request, copied);
    }
  } catch (error) {
    throw folderErrorFrom(error);
  }
  // Forget files that are gone from here; their copies are left alone.
  const local = new Set(
    encrypted.map((file) => `${basename(file.folder)}/${file.name}`),
  );
  return {
    copied: Object.fromEntries([...copied].filter(([key]) => local.has(key))),
    written,
    unencrypted: unencryptedAccounts(files),
  };
}
