import { pathFor } from "../supervisor/postgres-args";

/**
 * Whether a folder is one that iCloud Drive, OneDrive, Dropbox or the like
 * keeps in sync. PostgreSQL's files only make sense together: a program that
 * uploads them one at a time while they change, or puts an older copy of one
 * back, can leave a database that does not open.
 *
 * Decided from the path alone, so it is quick and needs no permission. A
 * synced folder someone has renamed is not recognised.
 */

export interface SyncedFolder {
  /** The name to show, e.g. `OneDrive`. */
  readonly service: string;
  /**
   * False for the Desktop and Documents folders of a Mac: iCloud Drive syncs
   * them only for those who turned that on, and the path does not say.
   */
  readonly certain: boolean;
}

export interface SyncPlace {
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
}

/**
 * The names the programs give their folders. Some add an account:
 * `OneDrive - Contoso`, `Dropbox (Personal)`.
 */
const FOLDER_NAMES =
  /^(Dropbox|OneDrive|Google ?Drive|My Drive|iCloud ?Drive|Nextcloud|ownCloud|pCloud ?Drive|Proton ?Drive|Synology ?Drive|kDrive|Box Sync)(\s+[-(].*)?$/i;

export function syncedFolder(
  folder: string,
  place: SyncPlace,
): SyncedFolder | null {
  const path = pathFor(place.platform);
  const parts = path.resolve(folder).split(path.sep);

  if (place.platform === "darwin") {
    const home = path.resolve(place.homeDir).split(path.sep);
    // A Mac's disk ignores case.
    const same = (a: string | undefined, b: string): boolean =>
      a?.toLowerCase() === b.toLowerCase();
    if (home.every((part, index) => same(parts[index], part))) {
      const [first, second, provider] = parts.slice(home.length);
      if (same(first, "Library") && same(second, "Mobile Documents")) {
        return { service: "iCloud Drive", certain: true };
      }
      if (
        same(first, "Library") &&
        same(second, "CloudStorage") &&
        provider !== undefined
      ) {
        // `GoogleDrive-name@example.com`, `OneDrive-Personal`, `Dropbox`: the
        // account stays out of the log.
        return { service: provider.split("-")[0], certain: true };
      }
      if (same(first, "Desktop") || same(first, "Documents")) {
        const named = syncedByName(parts);
        return named ?? { service: "iCloud Drive", certain: false };
      }
    }
  }
  return syncedByName(parts);
}

function syncedByName(parts: readonly string[]): SyncedFolder | null {
  const service = parts
    .map((part) => FOLDER_NAMES.exec(part)?.[1])
    .find((name) => name !== undefined);
  return service === undefined ? null : { service, certain: true };
}
