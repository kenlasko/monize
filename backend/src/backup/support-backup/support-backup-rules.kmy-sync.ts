import { keep, konst } from "./support-backup-rule-kinds";
import type { TableRules } from "./support-backup-rule-kinds";

/**
 * The KMyMoney sync keys (docs/specs/kmymoney-sync.md section 9). Ids, kinds,
 * dates and counts are structure. The KMyMoney identifiers (`kmm_file_id`,
 * `kmy_id`, `kmy_transaction_id`) are opaque values KMyMoney allocates and
 * carry no personal content, so they are kept: they are what a sync bug is
 * about. The two hashes are a digest of a person's transaction content, so
 * they never leave; both columns are NOT NULL, so they are replaced with a
 * constant of the column's width rather than dropped. A restored support
 * backup then sees every synced group as changed in Monize, which is the safe
 * reading: a conflict, never an overwrite.
 */
const NO_HASH = konst("0".repeat(64));

export const KMY_SYNC_RULES: Record<string, TableRules> = {
  kmy_sync_files: {
    id: keep,
    user_id: keep,
    kmm_file_id: keep,
    last_synced_at: keep,
    created_at: keep,
  },
  kmy_sync_entities: {
    id: keep,
    user_id: keep,
    sync_file_id: keep,
    kind: keep,
    kmy_id: keep,
    account_id: keep,
    category_id: keep,
    payee_id: keep,
    tag_id: keep,
    security_id: keep,
    scheduled_transaction_id: keep,
  },
  kmy_sync_transactions: {
    id: keep,
    user_id: keep,
    sync_file_id: keep,
    kmy_transaction_id: keep,
    hash_version: keep,
    source_hash: NO_HASH, // NOT NULL
    monize_fingerprint: NO_HASH, // NOT NULL
    row_count: keep,
    source_deleted_at: keep,
    synced_at: keep,
  },
  kmy_sync_transaction_rows: {
    id: keep,
    user_id: keep,
    sync_transaction_id: keep,
    transaction_id: keep,
    investment_transaction_id: keep,
  },
};
