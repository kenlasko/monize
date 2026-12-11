import { EntityManager } from "typeorm";
import { lockAccountsForBalanceWrite } from "../../../common/db/locks";
import { INSERT_CHUNK_SIZE, chunk } from "../../mny/writers/chunk";
import type { KmySyncEntityKind } from "./entities/kmy-sync-entity.entity";
import type { KmySyncStoredKey } from "./kmy-sync-classify";
import type { KmySyncRowIds } from "./kmy-sync-fingerprint";
import { kmySyncStoredId } from "./kmy-sync-keys";

/**
 * Reads and writes of the sync key tables (docs/specs/kmymoney-sync.md 4.3,
 * 5.1, 6.1, 6.2, 5.4). Every function runs on the caller's manager, inside the
 * import's one transaction; none reads a transaction row except the locks.
 */

/** Ids per statement. */
const IDS_PER_QUERY = 5000;

/** kind -> KMyMoney id -> Monize id: the entities a sync file mapped (6.4). */
export type KmySyncEntityMap = ReadonlyMap<
  KmySyncEntityKind,
  ReadonlyMap<string, string>
>;

const TARGET_COLUMN: Readonly<Record<KmySyncEntityKind, string>> = {
  account: "account_id",
  category: "category_id",
  payee: "payee_id",
  tag: "tag_id",
  security: "security_id",
  schedule: "scheduled_transaction_id",
};

/** Every mapping of the sync file whose target still exists (6.4). */
export async function readKmySyncEntities(
  manager: EntityManager,
  syncFileId: string,
): Promise<KmySyncEntityMap> {
  const rows = (await manager.query(
    `SELECT kind, kmy_id,
            COALESCE(account_id, category_id, payee_id, tag_id, security_id,
                     scheduled_transaction_id) AS target_id
       FROM kmy_sync_entities
      WHERE sync_file_id = $1`,
    [syncFileId],
  )) as { kind: KmySyncEntityKind; kmy_id: string; target_id: string }[];
  const map = new Map<KmySyncEntityKind, Map<string, string>>();
  for (const row of rows) {
    const byId = map.get(row.kind) ?? new Map<string, string>();
    byId.set(row.kmy_id, row.target_id);
    map.set(row.kind, byId);
  }
  return map;
}

export interface KmySyncEntityRecord {
  readonly kind: KmySyncEntityKind;
  readonly kmyId: string;
  readonly targetId: string;
}

/**
 * Records mappings the import made by find-or-create (6.4). A key that is
 * already mapped keeps its mapping: only an unmapped id is recorded.
 */
export async function recordKmySyncEntities(
  manager: EntityManager,
  userId: string,
  syncFileId: string,
  records: readonly KmySyncEntityRecord[],
): Promise<void> {
  const unique = [
    ...new Map(
      records
        .map((record) => ({ ...record, kmyId: kmySyncStoredId(record.kmyId) }))
        .map((record) => [`${record.kind}|${record.kmyId}`, record] as const),
    ).values(),
  ];
  for (const kind of Object.keys(TARGET_COLUMN) as KmySyncEntityKind[]) {
    const ofKind = unique.filter((record) => record.kind === kind);
    for (const batch of chunk(ofKind, INSERT_CHUNK_SIZE)) {
      const values = batch
        .map(
          (_, index) =>
            `($1::uuid, $2::uuid, $3, $${index * 2 + 4}, $${index * 2 + 5}::uuid)`,
        )
        .join(", ");
      await manager.query(
        `INSERT INTO kmy_sync_entities
           (user_id, sync_file_id, kind, kmy_id, ${TARGET_COLUMN[kind]})
         VALUES ${values}
         ON CONFLICT (sync_file_id, kind, kmy_id) DO NOTHING`,
        [
          userId,
          syncFileId,
          kind,
          ...batch.flatMap((record) => [record.kmyId, record.targetId]),
        ],
      );
    }
  }
}

/**
 * The sync file of `fileId`, created on a first import and stamped with the
 * sync's time on every commit.
 */
export async function upsertKmySyncFile(
  manager: EntityManager,
  userId: string,
  fileId: string,
): Promise<string> {
  const rows = (await manager.query(
    `INSERT INTO kmy_sync_files (user_id, kmm_file_id, last_synced_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP)
     ON CONFLICT (user_id, kmm_file_id)
       DO UPDATE SET last_synced_at = EXCLUDED.last_synced_at
     RETURNING id`,
    [userId, fileId],
  )) as { id: string }[];
  return rows[0].id;
}

/** The keyless marker (4.3): an import without keys records that it ran. */
export async function insertKmyKeylessMarker(
  manager: EntityManager,
  userId: string,
): Promise<void> {
  await manager.query(
    `INSERT INTO kmy_sync_files (user_id, kmm_file_id, last_synced_at)
     VALUES ($1, NULL, CURRENT_TIMESTAMP)
     ON CONFLICT DO NOTHING`,
    [userId],
  );
}

/**
 * Every key of the sync file with its rows still linked: one grouped count,
 * no transaction row read (5.1).
 */
export async function readKmySyncKeys(
  manager: EntityManager,
  syncFileId: string,
): Promise<Map<string, KmySyncStoredKey>> {
  const rows = (await manager.query(
    `SELECT k.id, k.kmy_transaction_id, k.hash_version, k.source_hash,
            k.monize_fingerprint, k.row_count, k.source_deleted_at,
            count(r.id)::int AS rows_present
       FROM kmy_sync_transactions k
       LEFT JOIN kmy_sync_transaction_rows r ON r.sync_transaction_id = k.id
      WHERE k.sync_file_id = $1
      GROUP BY k.id`,
    [syncFileId],
  )) as {
    id: string;
    kmy_transaction_id: string;
    hash_version: number | string;
    source_hash: string;
    monize_fingerprint: string;
    row_count: number | string;
    source_deleted_at: Date | null;
    rows_present: number | string;
  }[];
  return new Map(
    rows.map((row) => [
      row.kmy_transaction_id,
      {
        id: row.id,
        kmyTransactionId: row.kmy_transaction_id,
        hashVersion: Number(row.hash_version),
        sourceHash: row.source_hash,
        monizeFingerprint: row.monize_fingerprint,
        rowCount: Number(row.row_count),
        sourceDeletedAt: row.source_deleted_at,
        rowsPresent: Number(row.rows_present),
      },
    ]),
  );
}

/** The rows still linked to each key named. */
export async function readKmySyncKeyRows(
  manager: EntityManager,
  keyIds: readonly string[],
): Promise<Map<string, KmySyncRowIds>> {
  const result = new Map<
    string,
    { transactionIds: string[]; investmentIds: string[] }
  >();
  for (const id of keyIds) {
    result.set(id, { transactionIds: [], investmentIds: [] });
  }
  for (const batch of chunk([...keyIds], IDS_PER_QUERY)) {
    const rows = (await manager.query(
      `SELECT sync_transaction_id, transaction_id, investment_transaction_id
         FROM kmy_sync_transaction_rows
        WHERE sync_transaction_id = ANY($1)`,
      [batch],
    )) as {
      sync_transaction_id: string;
      transaction_id: string | null;
      investment_transaction_id: string | null;
    }[];
    for (const row of rows) {
      const entry = result.get(row.sync_transaction_id);
      if (!entry) continue;
      if (row.transaction_id) entry.transactionIds.push(row.transaction_id);
      if (row.investment_transaction_id) {
        entry.investmentIds.push(row.investment_transaction_id);
      }
    }
  }
  return result;
}

/**
 * The locks of 6.2 for the groups that may be written, in its order: the
 * accounts every row is on and every split transfers to (read unlocked, then
 * locked ascending), the rows `FOR UPDATE` ascending, then their splits
 * ascending. The holdings advisory lock, when the job writes an investment
 * row, is the caller's first statement.
 */
export async function lockKmySyncGroups(
  manager: EntityManager,
  userId: string,
  groups: readonly KmySyncRowIds[],
  /**
   * Every other account the sync may move a balance in (the mapped accounts
   * new rows can land in), locked in the same ascending pass, so no later
   * statement of the import takes an account lock out of order.
   */
  otherAccountIds: readonly string[] = [],
): Promise<void> {
  const transactionIds = [
    ...new Set(groups.flatMap((group) => group.transactionIds)),
  ].sort();
  const accounts =
    transactionIds.length === 0
      ? []
      : ((await manager.query(
          `SELECT account_id AS id FROM transactions WHERE id = ANY($1)
           UNION
           SELECT transfer_account_id AS id FROM transaction_splits
            WHERE transaction_id = ANY($1) AND transfer_account_id IS NOT NULL`,
          [transactionIds],
        )) as { id: string }[]);
  await lockAccountsForBalanceWrite(
    manager,
    [...accounts.map((row) => row.id), ...otherAccountIds],
    userId,
  );
  if (transactionIds.length === 0) {
    return;
  }
  await manager.query(
    `SELECT id FROM transactions
      WHERE id = ANY($1) AND user_id = $2
      ORDER BY id FOR UPDATE`,
    [transactionIds, userId],
  );
  await manager.query(
    `SELECT id FROM transaction_splits
      WHERE transaction_id = ANY($1)
      ORDER BY id FOR UPDATE`,
    [transactionIds],
  );
}

export interface KmySyncKeyInsert {
  readonly kmyTransactionId: string;
  readonly hashVersion: number;
  readonly sourceHash: string;
  readonly fingerprint: string;
  readonly rows: KmySyncRowIds;
}

/**
 * Inserts the keys of the groups this import wrote, and their rows (6.1). A
 * plain INSERT: a key that already exists aborts the import's transaction on
 * `uq_kmy_sync_transactions_key`, which is what keeps a retry or a concurrent
 * writer from doubling a group (INV-IMPORT-005).
 */
export async function insertKmySyncKeys(
  manager: EntityManager,
  userId: string,
  syncFileId: string,
  keys: readonly KmySyncKeyInsert[],
): Promise<void> {
  for (const batch of chunk(keys, INSERT_CHUNK_SIZE)) {
    const values = batch
      .map(
        (_, index) =>
          `($1::uuid, $2::uuid, $${index * 5 + 3}, $${index * 5 + 4}::smallint, $${index * 5 + 5}, $${index * 5 + 6}, $${index * 5 + 7}::smallint, CURRENT_TIMESTAMP)`,
      )
      .join(", ");
    const inserted = (await manager.query(
      `INSERT INTO kmy_sync_transactions
         (user_id, sync_file_id, kmy_transaction_id, hash_version, source_hash,
          monize_fingerprint, row_count, synced_at)
       VALUES ${values}
       RETURNING id, kmy_transaction_id`,
      [
        userId,
        syncFileId,
        ...batch.flatMap((key) => [
          key.kmyTransactionId,
          key.hashVersion,
          key.sourceHash,
          key.fingerprint,
          key.rows.transactionIds.length + key.rows.investmentIds.length,
        ]),
      ],
    )) as { id: string; kmy_transaction_id: string }[];
    const idByKey = new Map(
      inserted.map((row) => [row.kmy_transaction_id, row.id]),
    );
    const links = batch.flatMap((key) => {
      const keyId = idByKey.get(key.kmyTransactionId) as string;
      return [
        ...key.rows.transactionIds.map((id) => [keyId, id, null] as const),
        ...key.rows.investmentIds.map((id) => [keyId, null, id] as const),
      ];
    });
    await insertKeyRows(manager, userId, links);
  }
}

async function insertKeyRows(
  manager: EntityManager,
  userId: string,
  links: readonly (readonly [string, string | null, string | null])[],
): Promise<void> {
  for (const batch of chunk(links, INSERT_CHUNK_SIZE)) {
    const values = batch
      .map(
        (_, index) =>
          `($1::uuid, $${index * 3 + 2}::uuid, $${index * 3 + 3}::uuid, $${index * 3 + 4}::uuid)`,
      )
      .join(", ");
    await manager.query(
      `INSERT INTO kmy_sync_transaction_rows
         (user_id, sync_transaction_id, transaction_id, investment_transaction_id)
       VALUES ${values}`,
      [userId, ...batch.flat()],
    );
  }
}

export interface KmySyncKeyRefresh {
  readonly keyId: string;
  readonly hashVersion: number;
  readonly sourceHash: string;
  readonly fingerprint: string;
  readonly rowCount: number;
}

/**
 * Refreshes an updated key or acknowledges a conflict (5.4): the file's source
 * hash, the fingerprint and row count of the rows as they now are, and the
 * sync time. Clears a deletion mark (5.2 row 2).
 */
export async function refreshKmySyncKeys(
  manager: EntityManager,
  refreshes: readonly KmySyncKeyRefresh[],
): Promise<void> {
  for (const refresh of refreshes) {
    await manager.query(
      `UPDATE kmy_sync_transactions
          SET hash_version = $2, source_hash = $3, monize_fingerprint = $4,
              row_count = $5, source_deleted_at = NULL,
              synced_at = CURRENT_TIMESTAMP
        WHERE id = $1`,
      [
        refresh.keyId,
        refresh.hashVersion,
        refresh.sourceHash,
        refresh.fingerprint,
        refresh.rowCount,
      ],
    );
  }
}

/** Sets (row 10) or clears (row 2) the deletion mark of the keys named. */
export async function markKmySyncKeysDeleted(
  manager: EntityManager,
  keyIds: readonly string[],
  deleted: boolean,
): Promise<void> {
  for (const batch of chunk([...keyIds], IDS_PER_QUERY)) {
    await manager.query(
      deleted
        ? `UPDATE kmy_sync_transactions SET source_deleted_at = CURRENT_TIMESTAMP
            WHERE id = ANY($1) AND source_deleted_at IS NULL`
        : `UPDATE kmy_sync_transactions SET source_deleted_at = NULL
            WHERE id = ANY($1)`,
      [batch],
    );
  }
}
