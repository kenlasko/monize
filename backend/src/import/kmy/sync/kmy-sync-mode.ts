import { EntityManager } from "typeorm";

/**
 * What a KMyMoney upload is for this user (docs/specs/kmymoney-sync.md 4.2):
 * decided at parse time for the preview and again inside the import's write
 * transaction for the commit, by this one function. It never reads
 * `import_jobs`: the job history survives a wipe, the sync tables do not.
 */

export type KmySyncMode = "sync" | "firstImport" | "withoutKeys";

export interface KmySyncModeOptions {
  /** The job's "start fresh": the wipe ran (or will run) before the job. */
  readonly wipeExistingData: boolean;
  /** The person said this is a different KMyMoney file (spec 6.3). */
  readonly importAlongside?: boolean;
}

export interface KmySyncResolution {
  readonly mode: KmySyncMode;
  /** The `kmy_sync_files` row of a sync; null otherwise. */
  readonly syncFileId: string | null;
  /** ISO; the last sync of this file, sync mode only. */
  readonly lastSyncedAt: string | null;
  /**
   * ISO; the latest sync of another KMyMoney file this profile holds, when
   * this upload is not a sync (`kmySyncOtherFile`). Never gates.
   */
  readonly otherFileSyncedAt: string | null;
  /** The profile holds KMyMoney data no key describes (the keyless marker). */
  readonly keylessMarker: boolean;
  /**
   * The keyless marker is present and the mode is not sync: a start needs
   * "start fresh" or "import alongside" (spec 6.3). What the preview shows.
   */
  readonly needsStartFresh: boolean;
  /** `needsStartFresh` and the job chose neither: the job must refuse. */
  readonly gated: boolean;
}

interface SyncFileRow {
  id: string;
  kmm_file_id: string | null;
  last_synced_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

export async function resolveKmySyncMode(
  manager: EntityManager,
  userId: string,
  fileId: string | null,
  options: KmySyncModeOptions,
): Promise<KmySyncResolution> {
  const unkeyed: KmySyncMode = fileId === null ? "withoutKeys" : "firstImport";
  if (options.wipeExistingData) {
    // The wipe removes the sync tables, the marker included (spec 6.5), so the
    // job starts a new sync history whichever ran first.
    return {
      mode: unkeyed,
      syncFileId: null,
      lastSyncedAt: null,
      otherFileSyncedAt: null,
      keylessMarker: false,
      needsStartFresh: false,
      gated: false,
    };
  }

  const rows = (await manager.query(
    `SELECT id, kmm_file_id, last_synced_at
       FROM kmy_sync_files
      WHERE user_id = $1
      ORDER BY last_synced_at DESC, id`,
    [userId],
  )) as SyncFileRow[];

  const keylessMarker = rows.some((row) => row.kmm_file_id === null);
  const own =
    fileId === null
      ? undefined
      : rows.find((row) => row.kmm_file_id === fileId);
  if (own) {
    return {
      mode: "sync",
      syncFileId: own.id,
      lastSyncedAt: iso(own.last_synced_at),
      otherFileSyncedAt: null,
      keylessMarker,
      needsStartFresh: false,
      gated: false,
    };
  }

  const other = rows.find((row) => row.kmm_file_id !== null);
  return {
    mode: unkeyed,
    syncFileId: null,
    lastSyncedAt: null,
    otherFileSyncedAt: other ? iso(other.last_synced_at) : null,
    keylessMarker,
    needsStartFresh: keylessMarker,
    gated: keylessMarker && options.importAlongside !== true,
  };
}
