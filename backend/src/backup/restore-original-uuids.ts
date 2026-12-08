import { BadRequestException, ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { LockScope } from "../common/db/locks";
import { tr } from "../i18n/translate";
import { BackupData, backupTables } from "./backup-format";
import { canonicalUuid } from "./backup-id-remap.util";
import { RESTORE_PLAN } from "./restore-plan";

export function originalUuidConflict(): ConflictException {
  return new ConflictException(
    tr(
      "errors.backup.originalUuidConflict",
      "The backup conflicts with records in this installation. Your data was not replaced. To restore a copy, turn off Keep original UUIDs and try again.",
    ),
  );
}

/** Refuse contention so waiting restores cannot occupy the pool needed by the read-only check. */
export async function reserveOriginalUuidRestore(
  manager: EntityManager,
): Promise<void> {
  const [lock]: Array<{ acquired: boolean }> = await manager.query(
    "SELECT pg_try_advisory_xact_lock($1::int, hashtext($2)) AS acquired",
    [LockScope.OriginalUuidRestore, "restore"],
  );
  if (!lock.acquired) {
    throw new ConflictException(
      tr(
        "errors.backup.restoreQueueFull",
        "Another restore is already running. Retry in a moment.",
      ),
    );
  }
}

/** Derive the eligible ID columns from Postgres, never from uploaded rows. */
export async function readUuidIdTables(
  manager: EntityManager,
): Promise<string[]> {
  const rows: Array<{ table_name: string }> = await manager.query(
    `SELECT c.table_name
       FROM information_schema.columns c
       JOIN information_schema.tables t USING (table_catalog, table_schema, table_name)
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
        AND c.column_name = 'id' AND c.udt_name = 'uuid'
      ORDER BY c.table_name`,
  );
  return rows.map((row) => row.table_name);
}

export function originalUuidTables(
  data: BackupData,
  uuidIdTables: string[],
): Map<string, string> {
  const eligible = new Set(uuidIdTables);
  const tables = backupTables(data);
  const tableById = new Map<string, string>();
  for (const { table } of RESTORE_PLAN) {
    // The restore rebuilds this cache instead of accepting its uploaded rows.
    if (!eligible.has(table) || table === "monthly_account_balances") continue;
    for (const row of tables[table] ?? []) {
      const id = canonicalUuid(row?.id);
      if (id === null || tableById.has(id)) {
        throw new BadRequestException(
          tr(
            "errors.backup.originalUuidInvalid",
            "Keeping original UUIDs requires a unique UUID for every record that has a UUID in the backup.",
          ),
        );
      }
      tableById.set(id, table);
    }
  }
  return tableById;
}

/**
 * The generic JSON/array remapper can recognize an ID but does not know which
 * table it will name. Check opposite-table collisions even if row-level
 * security would hide them. Same-table collisions are enforced by strict
 * inserts in the restore transaction, after removing the user's own rows.
 */
export async function rejectCrossTableUuidConflicts(
  manager: EntityManager,
  uuidIdTables: string[],
  tableById: ReadonlyMap<string, string>,
): Promise<void> {
  if (tableById.size === 0) return;
  for (const table of uuidIdTables) {
    const candidates: string[] = [];
    for (const [id, targetTable] of tableById) {
      if (targetTable !== table) candidates.push(id);
    }
    if (candidates.length === 0) continue;
    const identifier = '"' + table.replaceAll('"', '""') + '"';
    const conflicts: unknown[] = await manager.query(
      `SELECT 1 FROM public.${identifier} WHERE id = ANY($1::uuid[]) LIMIT 1`,
      [candidates],
    );
    if (conflicts.length > 0) throw originalUuidConflict();
  }
}
