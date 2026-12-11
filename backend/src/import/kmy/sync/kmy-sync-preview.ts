import { DataSource } from "typeorm";
import { withScopedDb } from "../../../common/db/scoped-db";
import type { MnyParsedFile } from "../../mny/mny-parser.service";
import { resolveKmySyncMode } from "./kmy-sync-mode";
import { prepareKmySync } from "./kmy-sync-session";
import { KmySyncResult, summarizeKmySync } from "./kmy-sync-summary";

/**
 * The review step's view of a KMyMoney upload (docs/specs/kmymoney-sync.md 7):
 * the same mode resolver and classifier the commit runs, over a read with no
 * lock. The commit decides again under its locks, so a group a person edits
 * between the two moves from "update" to "conflict", never the other way.
 */
export function previewKmySync(
  dataSource: DataSource,
  userId: string,
  parsed: MnyParsedFile,
): Promise<KmySyncResult> {
  return withScopedDb(dataSource, async (manager) =>
    summarizeKmySync(
      manager,
      userId,
      parsed,
      await prepareKmySync(manager, userId, parsed, { lock: false }),
    ),
  );
}

/**
 * The excluded account handles a sync must include anyway (6.4): an account
 * this file's earlier imports mapped is always included, whatever the wizard
 * sent, so the next upload neither offers its rows again nor drops them.
 */
export function kmyMappedExclusions(
  dataSource: DataSource,
  userId: string,
  parsed: MnyParsedFile,
): Promise<ReadonlySet<number>> {
  const source = parsed.kmySync;
  const excluded = parsed.options.accounts.filter((entry) => !entry.include);
  if (!source || source.fileId === null || excluded.length === 0) {
    return Promise.resolve(new Set());
  }
  return withScopedDb(dataSource, async (manager) => {
    const resolution = await resolveKmySyncMode(
      manager,
      userId,
      source.fileId,
      {
        wipeExistingData: parsed.options.wipeExistingData,
        importAlongside: parsed.options.importAlongside,
      },
    );
    if (resolution.syncFileId === null) {
      return new Set<number>();
    }
    const rows = (await manager.query(
      `SELECT kmy_id FROM kmy_sync_entities
        WHERE sync_file_id = $1 AND kind = 'account'`,
      [resolution.syncFileId],
    )) as { kmy_id: string }[];
    const mapped = new Set(rows.map((row) => row.kmy_id));
    return new Set(
      excluded
        .map((entry) => entry.handle)
        .filter((handle) => {
          const id = source.accountIdByHandle.get(handle);
          return (
            id !== undefined && (mapped.has(id) || mapped.has(`${id}#cash`))
          );
        }),
    );
  });
}
