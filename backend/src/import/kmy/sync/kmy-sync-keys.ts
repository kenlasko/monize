import type { KmyAccount, KmyTransaction } from "../model/kmy-raw";
import type { KmySyncSource } from "../../mny/model/import-source";
import { KMY_SYNC_HASH_VERSION, kmySourceHash } from "./kmy-sync-source-hash";

/**
 * The sync key of every transaction in the file, by ordinal (sync spec 4.3).
 *
 * A key is the KMyMoney transaction id. The reader keeps two transactions
 * that share an id under different post dates (its collapse is by post date
 * and id, as KMyMoney's own map is), so an id the file repeats is suffixed
 * with its post date: the key stays unique and deterministic, and neither copy
 * claims the other's rows.
 */
export function kmySyncKeys(
  transactions: readonly KmyTransaction[],
): ReadonlyMap<number, string> {
  const uses = new Map<string, number>();
  for (const transaction of transactions) {
    uses.set(transaction.id, (uses.get(transaction.id) ?? 0) + 1);
  }
  return new Map(
    transactions.map((transaction) => [
      transaction.ordinal,
      (uses.get(transaction.id) ?? 0) > 1
        ? `${transaction.id}@${transaction.postDate ?? ""}`
        : transaction.id,
    ]),
  );
}

/** The file's sync identity and every transaction's source hash (4.1, 4.4). */
export function kmySyncSource(
  fileId: string | null,
  transactions: readonly KmyTransaction[],
  keys: ReadonlyMap<number, string>,
  accounts: readonly KmyAccount[] = [],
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
