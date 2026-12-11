import { createHash } from "node:crypto";
import type { KmyAccount, KmyTransaction } from "../model/kmy-raw";
import type { KmySyncSource } from "../../mny/model/import-source";
import { KMY_SYNC_HASH_VERSION, kmySourceHash } from "./kmy-sync-source-hash";

/** `kmy_sync_entities.kmy_id` and `kmy_sync_transactions.kmy_transaction_id`. */
export const KMY_SYNC_ID_MAX_LENGTH = 100;

/**
 * A KMyMoney id as the key tables store it. The reader bounds an attribute
 * only by its megabyte cap, so an id longer than the column (a converter's
 * own scheme, a repeated id with its date, a `#cash` suffix) is stored as its
 * SHA-256 instead: still deterministic, still unique, and never a failure at
 * the end of an import that wrote everything else.
 */
export function kmySyncStoredId(id: string): string {
  return id.length <= KMY_SYNC_ID_MAX_LENGTH
    ? id
    : `sha256:${createHash("sha256").update(id, "utf8").digest("hex")}`;
}

/**
 * The sync key of every transaction in the file, by ordinal (sync spec 4.3).
 *
 * A key is the KMyMoney transaction id. The reader keeps two transactions
 * that share an id under different post dates (its collapse is by post date
 * and id, as KMyMoney's own map is), so a copy after the first in the file is
 * suffixed with its post date: the key stays unique and deterministic, and
 * the first copy keeps the bare id whether or not a later one comes or goes.
 */
export function kmySyncKeys(
  transactions: readonly KmyTransaction[],
): ReadonlyMap<number, string> {
  const first = new Map<string, number>();
  for (const transaction of transactions) {
    const seen = first.get(transaction.id);
    if (seen === undefined || transaction.ordinal < seen) {
      first.set(transaction.id, transaction.ordinal);
    }
  }
  return new Map(
    transactions.map((transaction) => [
      transaction.ordinal,
      kmySyncStoredId(
        first.get(transaction.id) === transaction.ordinal
          ? transaction.id
          : `${transaction.id}@${transaction.postDate ?? ""}`,
      ),
    ]),
  );
}

/** The file's sync identity and every transaction's source hash (4.1, 4.4). */
export function kmySyncSource(
  fileId: string | null,
  transactions: readonly KmyTransaction[],
  keys: ReadonlyMap<number, string>,
  accounts: readonly KmyAccount[] = [],
  folded: ReadonlySet<number> = new Set(),
): KmySyncSource {
  const sourceHashes = new Map<string, string>();
  for (const transaction of transactions) {
    const key = keys.get(transaction.ordinal);
    const hash = kmySourceHash(transaction, KMY_SYNC_HASH_VERSION);
    if (key !== undefined && hash !== null) {
      sourceHashes.set(key, hash);
    }
  }
  return {
    fileId,
    hashVersion: KMY_SYNC_HASH_VERSION,
    sourceHashes,
    accountIdByHandle: new Map(
      accounts.map((account) => [account.ordinal, account.id]),
    ),
    foldedKeys: new Set(
      [...folded]
        .map((ordinal) => keys.get(ordinal))
        .filter((key): key is string => key !== undefined),
    ),
  };
}

/**
 * Every row with its transaction's sync key as `sourceId`. Every row the
 * KMyMoney mappers produce carries its transaction's ordinal as `handle`.
 */
export function withSourceIds<T extends { readonly handle: number | null }>(
  rows: readonly T[],
  keys: ReadonlyMap<number, string>,
): T[] {
  return rows.map((row) => {
    const sourceId = row.handle === null ? undefined : keys.get(row.handle);
    return sourceId === undefined ? row : { ...row, sourceId };
  });
}
