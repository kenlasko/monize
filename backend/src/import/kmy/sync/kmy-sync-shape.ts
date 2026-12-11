import { SplitKind } from "../../../transactions/entities/split-kind.enum";
import type {
  MappedInvestmentTransaction,
  MappedSplit,
  MappedTransaction,
} from "../../mny/model/mny-import-model";
import type {
  KmySyncDbGroup,
  KmySyncDbRow,
  KmySyncDbSplit,
} from "./kmy-sync-fingerprint";

/**
 * Groups and shapes (docs/specs/kmymoney-sync.md 3, 5.3): which mapped rows one
 * KMyMoney transaction produced, and whether a changed transaction's new
 * mapping has the same shape as the Monize rows it wrote, so it can be
 * updated in place. Pure.
 */

/** The rows one KMyMoney transaction produced, in the mapper's order. */
export interface KmyMappedGroup {
  readonly key: string;
  readonly transactions: readonly MappedTransaction[];
  readonly investments: readonly MappedInvestmentTransaction[];
}

/** Every non-empty group of the mapped file, by sync key (`sourceId`). */
export function kmyMappedGroups(
  transactions: readonly MappedTransaction[],
  investments: readonly MappedInvestmentTransaction[],
): Map<string, KmyMappedGroup> {
  const groups = new Map<
    string,
    {
      transactions: MappedTransaction[];
      investments: MappedInvestmentTransaction[];
    }
  >();
  const groupOf = (key: string) => {
    const group = groups.get(key) ?? { transactions: [], investments: [] };
    groups.set(key, group);
    return group;
  };
  for (const row of transactions) {
    if (row.sourceId !== undefined) {
      groupOf(row.sourceId).transactions.push(row);
    }
  }
  for (const row of investments) {
    if (row.sourceId !== undefined) {
      groupOf(row.sourceId).investments.push(row);
    }
  }
  return new Map([...groups].map(([key, group]) => [key, { key, ...group }]));
}

/** One split of a row being updated, paired with its new version. */
export interface KmySyncSplitPair {
  readonly db: KmySyncDbSplit;
  readonly mapped: MappedSplit;
}

/** One top-level row being updated in place, paired with its new version. */
export interface KmySyncRowPair {
  readonly db: KmySyncDbRow;
  readonly mapped: MappedTransaction;
  readonly splits: readonly KmySyncSplitPair[];
}

/** How a same-shape group is updated: every row and split, paired. */
export interface KmySyncUpdatePlan {
  readonly rows: readonly KmySyncRowPair[];
}

/** The account a mapped row lands in, or a marker no Monize id can equal. */
function accountOf(
  key: string | null,
  accountIdByKey: ReadonlyMap<string, string>,
): string | null {
  if (key === null) {
    return null;
  }
  return accountIdByKey.get(key) ?? `new:${key}`;
}

/**
 * A mapped split's kind as the writer stores it: a transfer leg whose account
 * did not import is written as a category leg (`writeSplits`).
 */
function mappedSplitSignature(
  split: MappedSplit,
  accountIdByKey: ReadonlyMap<string, string>,
): string {
  const target = accountOf(split.transferAccountKey, accountIdByKey);
  if (split.kind === SplitKind.TRANSFER && target !== null) {
    return `${SplitKind.TRANSFER}:${target}`;
  }
  return `${split.kind === SplitKind.TRANSFER ? SplitKind.CATEGORY : split.kind}:`;
}

function dbSplitSignature(split: KmySyncDbSplit): string {
  return `${split.kind}:${split.transferAccountId ?? ""}`;
}

function rowKey(
  accountId: string,
  isTransfer: boolean,
  signatures: readonly string[],
): string {
  return `${accountId}|${isTransfer}|${[...signatures].sort().join(",")}`;
}

/**
 * Pairs a group's Monize rows with the new mapping (spec 5.3), or null when
 * the shape differs: a different number of rows, a row on another account, a
 * different `isTransfer`, a split added or removed, a split of another kind or
 * transferring to another account. Amounts, dates, payees, categories, memos,
 * descriptions, references, statuses, reconciled dates, rates and tags may all
 * differ.
 *
 * A row a transfer split created in the other account follows its split. Two
 * top-level rows of one shape in one group cannot be told apart, so such a
 * group is treated as a changed shape: a conflict, never a guess.
 */
export function planKmySyncUpdate(
  db: KmySyncDbGroup,
  mapped: KmyMappedGroup | undefined,
  accountIdByKey: ReadonlyMap<string, string>,
): KmySyncUpdatePlan | null {
  if (
    mapped === undefined ||
    db.investments.length > 0 ||
    mapped.investments.length > 0 ||
    db.transactions.length !== mapped.transactions.length ||
    db.transactions.length === 0
  ) {
    return null;
  }

  const mappedIds = new Set(mapped.transactions.map((row) => row.id));
  const mappedFar = new Set(
    mapped.transactions.flatMap((row) =>
      row.splits
        .map((split) => split.linkedTransactionId)
        .filter((id): id is string => id !== null && mappedIds.has(id)),
    ),
  );
  const dbIds = new Set(db.transactions.map((row) => row.id));
  const dbFar = new Set(
    db.transactions.flatMap((row) =>
      row.splits
        .map((split) => split.linkedTransactionId)
        .filter((id): id is string => id !== null && dbIds.has(id)),
    ),
  );

  const mappedById = new Map(mapped.transactions.map((row) => [row.id, row]));
  const dbById = new Map(db.transactions.map((row) => [row.id, row]));

  const mappedPrimary = new Map<string, MappedTransaction[]>();
  for (const row of mapped.transactions) {
    if (mappedFar.has(row.id)) continue;
    const isTransfer =
      row.isTransfer ||
      (row.linkedTransactionId !== null &&
        mappedIds.has(row.linkedTransactionId));
    const key = rowKey(
      accountOf(row.accountKey, accountIdByKey) as string,
      isTransfer,
      row.splits.map((split) => mappedSplitSignature(split, accountIdByKey)),
    );
    mappedPrimary.set(key, [...(mappedPrimary.get(key) ?? []), row]);
  }
  const dbPrimary = new Map<string, KmySyncDbRow[]>();
  for (const row of db.transactions) {
    if (dbFar.has(row.id)) continue;
    const key = rowKey(
      row.accountId,
      row.isTransfer,
      row.splits.map(dbSplitSignature),
    );
    dbPrimary.set(key, [...(dbPrimary.get(key) ?? []), row]);
  }
  if (mappedPrimary.size !== dbPrimary.size) {
    return null;
  }

  const pairs: KmySyncRowPair[] = [];
  const usedDb = new Set<string>();
  for (const [key, mappedRows] of mappedPrimary) {
    const dbRows = dbPrimary.get(key);
    if (!dbRows || dbRows.length !== 1 || mappedRows.length !== 1) {
      return null;
    }
    const pair = pairRow(dbRows[0], mappedRows[0], accountIdByKey);
    if (pair === null) {
      return null;
    }
    pairs.push(pair);
    usedDb.add(pair.db.id);

    // The far rows follow their transfer splits.
    for (const split of pair.splits) {
      if (split.mapped.kind !== SplitKind.TRANSFER) continue;
      const farDbId = split.db.linkedTransactionId;
      const farMappedId = split.mapped.linkedTransactionId;
      const farDb = farDbId === null ? undefined : dbById.get(farDbId);
      const farMapped =
        farMappedId === null ? undefined : mappedById.get(farMappedId);
      if (!farDb !== !farMapped) {
        return null;
      }
      if (!farDb || !farMapped) continue;
      const farPair = pairRow(farDb, farMapped, accountIdByKey);
      if (
        farPair === null ||
        farDb.accountId !== accountOf(farMapped.accountKey, accountIdByKey) ||
        farDb.isTransfer !==
          (farMapped.isTransfer || farMapped.linkedTransactionId !== null)
      ) {
        return null;
      }
      pairs.push(farPair);
      usedDb.add(farDb.id);
    }
  }

  return pairs.length === db.transactions.length &&
    usedDb.size === db.transactions.length
    ? { rows: pairs }
    : null;
}

/** One row and its splits, bucketed by kind and transfer account, in order. */
function pairRow(
  db: KmySyncDbRow,
  mapped: MappedTransaction,
  accountIdByKey: ReadonlyMap<string, string>,
): KmySyncRowPair | null {
  if (db.splits.length !== mapped.splits.length) {
    return null;
  }
  const buckets = new Map<string, MappedSplit[]>();
  for (const split of mapped.splits) {
    const signature = mappedSplitSignature(split, accountIdByKey);
    buckets.set(signature, [...(buckets.get(signature) ?? []), split]);
  }
  const splits: KmySyncSplitPair[] = [];
  for (const split of db.splits) {
    const bucket = buckets.get(dbSplitSignature(split));
    const next = bucket?.shift();
    if (!next) {
      return null;
    }
    splits.push({ db: split, mapped: next });
  }
  return { db, mapped, splits };
}
