import type { EntityManager } from "typeorm";
import type { Tag } from "../tags/entities/tag.entity";
import type { Transaction } from "../transactions/entities/transaction.entity";
import type { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import type { FilterGroup } from "./entities/custom-report.entity";

interface TagRow {
  owner: string;
  id: string;
  name: string;
  color: string | null;
}

/** Whether any filter group holds a tag or tag pattern condition. */
export function filtersByTag(filterGroups: readonly FilterGroup[]): boolean {
  return filterGroups.some((group) =>
    (group.conditions ?? []).some(
      (condition) =>
        condition.field === "tag" || condition.field === "tagPattern",
    ),
  );
}

/** A copy of `entity` with `changes`, its class (and its getters) kept. */
function withChanges<T extends object>(entity: T, changes: Partial<T>): T {
  return Object.assign(
    Object.create(Object.getPrototypeOf(entity) as object) as T,
    entity,
    changes,
  );
}

function byOwner(rows: readonly TagRow[]): Map<string, Tag[]> {
  const map = new Map<string, Tag[]>();
  for (const row of rows) {
    const tags = map.get(row.owner) ?? [];
    tags.push({ id: row.id, name: row.name, color: row.color } as Tag);
    map.set(row.owner, tags);
  }
  return map;
}

/**
 * `transactions` with every tag of each transaction and of each split line,
 * read apart from the report's own filter. A tag condition is a WHERE on the
 * joined tags, so the rows it returns carry only the tags it named; a Tag
 * key axis needs the others (`Project:Trip A` on a row a "Vacation" filter
 * chose), or every row lands under "No value". Copies, never the loaded
 * entities changed in place.
 */
export async function withAllLineTags(
  manager: EntityManager,
  transactions: readonly Transaction[],
): Promise<Transaction[]> {
  if (transactions.length === 0) return [];
  const transactionIds = transactions.map((tx) => tx.id);
  const splitIds = transactions.flatMap((tx) =>
    (tx.splits ?? []).map((split) => split.id),
  );
  const ownTags = byOwner(
    await manager.query(
      `SELECT tt.transaction_id AS owner, t.id, t.name, t.color
         FROM transaction_tags tt
         JOIN tags t ON t.id = tt.tag_id
        WHERE tt.transaction_id = ANY($1::uuid[])`,
      [transactionIds],
    ),
  );
  const splitTags = byOwner(
    splitIds.length > 0
      ? await manager.query(
          `SELECT st.transaction_split_id AS owner, t.id, t.name, t.color
             FROM transaction_split_tags st
             JOIN tags t ON t.id = st.tag_id
            WHERE st.transaction_split_id = ANY($1::uuid[])`,
          [splitIds],
        )
      : [],
  );
  return transactions.map((tx) =>
    withChanges(tx, {
      tags: ownTags.get(tx.id) ?? [],
      ...(tx.splits
        ? {
            splits: tx.splits.map((split) =>
              withChanges<TransactionSplit>(split, {
                tags: splitTags.get(split.id) ?? [],
              }),
            ),
          }
        : {}),
    }),
  );
}
