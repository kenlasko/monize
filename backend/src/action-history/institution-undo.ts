import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { Institution } from "../institutions/entities/institution.entity";
import { ActionHistory } from "./entities/action-history.entity";

/**
 * The institution columns an undo or redo writes back from a snapshot. The
 * cached favicon (`logo_data`, `logo_content_type`, `has_logo`,
 * `logo_fetched_at`) is absent on purpose: the bytes are never in a snapshot
 * (they would push an entry past `MAX_JSONB_SIZE_BYTES`, which records no entry
 * at all), so a replayed flag could claim bytes the row does not hold.
 */
export const INSTITUTION_COLUMNS = new Set([
  "id",
  "user_id",
  "name",
  "website",
  "country",
  "created_at",
  "updated_at",
]);

/**
 * The accounts a delete unlinked (`accounts.institution_id` is ON DELETE SET
 * NULL), kept in the delete's snapshot so its undo can link them again. Not a
 * column: stripped before the re-insert.
 */
function splitInstitutionSnapshot(snapshot: Record<string, any> | null): {
  row: Record<string, any> | null;
  accountIds: string[];
} {
  if (!snapshot) return { row: null, accountIds: [] };
  const { accountIds, ...row } = snapshot;
  return {
    row,
    accountIds: Array.isArray(accountIds)
      ? accountIds.filter((id): id is string => typeof id === "string")
      : [],
  };
}

/**
 * Link the restored institution's accounts again, each only while it is still
 * unassigned: one assigned to another institution since, or deleted since, is
 * left alone (a compare-and-set per row, as `moveListedRows` does).
 */
async function relinkInstitutionAccounts(
  manager: EntityManager,
  action: ActionHistory,
  accountIds: readonly string[],
): Promise<void> {
  if (!action.entityId || accountIds.length === 0) return;
  await manager.query(
    `UPDATE accounts SET institution_id = $1
      WHERE user_id = $2 AND id = ANY($3::uuid[]) AND institution_id IS NULL`,
    [action.entityId, action.userId, [...accountIds]],
  );
}

/**
 * An edit that changed the website re-fetched the favicon, so the cached bytes
 * belong to the website the replay is taking away. They are cleared in the
 * replay's transaction rather than left beside a website they do not match;
 * `logoFetchedAt` null says the restored website's icon has not been looked
 * for, and Refresh logo fetches it.
 */
async function clearReplacedInstitutionLogo(
  manager: EntityManager,
  action: ActionHistory,
): Promise<void> {
  // A website that is absent is null, so adding or removing one counts as a
  // change here just as swapping one address for another does.
  const restored = action.beforeData?.website ?? null;
  const replaced = action.afterData?.website ?? null;
  if (!action.entityId || restored === replaced) {
    return;
  }
  await manager.update(
    Institution,
    { id: action.entityId, userId: action.userId },
    {
      logoData: null,
      logoContentType: null,
      hasLogo: false,
      logoFetchedAt: null,
    },
  );
}

/**
 * Refuse, before anything is written, a replay that would give the row a name
 * another of the user's institutions holds now (`UNIQUE(user_id, name)`, an
 * exact match, as `InstitutionsService` checks it). Without this the insert or
 * update fails on the constraint with no message the reader can act on, and
 * since Undo always takes the newest entry it would fail the same way every
 * time. The reader renames one of the two and tries again.
 */
async function assertInstitutionNameFree(
  manager: EntityManager,
  action: ActionHistory,
  name: unknown,
): Promise<void> {
  if (!action.entityId || typeof name !== "string") return;
  const taken: { id: string }[] = await manager.query(
    `SELECT id FROM institutions WHERE user_id = $1 AND name = $2 AND id <> $3`,
    [action.userId, name, action.entityId],
  );
  if (!taken?.length) return;
  throw new ConflictException(
    tr(
      "errors.institutions.nameConflict",
      `Institution with name "${name}" already exists`,
      { name },
    ),
  );
}

/**
 * The service's simple-row replay (`undoSimpleEntity` over `institutions`,
 * filtered by `INSTITUTION_COLUMNS`), run on the entry it is handed.
 */
export type InstitutionRowReplay = (action: ActionHistory) => Promise<void>;

/**
 * Undo (or, inverted, redo) an institution entry: a simple row plus two
 * things the row does not hold. A delete's snapshot carries the accounts the
 * delete unlinked, linked again where still unassigned. An edit that changed
 * the website re-fetched the favicon, and the replay clears it rather than
 * restore it, since the bytes are never in a snapshot; a re-inserted row has
 * no logo either, for the same reason. A row that would come back with a name
 * another institution holds now is refused before any write.
 */
export async function undoInstitution(
  action: ActionHistory,
  manager: EntityManager,
  replayRow: InstitutionRowReplay,
): Promise<void> {
  if (action.action !== "delete") {
    if (action.action === "update") {
      await assertInstitutionNameFree(manager, action, action.beforeData?.name);
    }
    await replayRow(action);
    if (action.action === "update") {
      await clearReplacedInstitutionLogo(manager, action);
    }
    return;
  }
  const { row, accountIds } = splitInstitutionSnapshot(action.beforeData);
  await assertInstitutionNameFree(manager, action, row?.name);
  await replayRow({ ...action, beforeData: row });
  await relinkInstitutionAccounts(manager, action, accountIds);
}
