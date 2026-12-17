import type { EntityManager } from "typeorm";
import type { Tag } from "../tags/entities/tag.entity";
import type { Transaction } from "../transactions/entities/transaction.entity";
import type { FilterGroup } from "./entities/custom-report.entity";
import type { LineTagIndex } from "./report-pivot-axes";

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
 * Every tag of each transaction in `transactions` and of each of its split
 * lines, read apart from the report's own filter. A tag condition is a WHERE
 * on the joined tags, so the rows it returns carry only the tags it named; a
 * Tag key axis needs the others (`Project:Trip A` on a row a "Vacation"
 * filter chose), or every line lands under "No value". The loaded rows are
 * left as they are, so a Tag axis still shows the filter's tags.
 */
export async function loadAllLineTags(
  manager: EntityManager,
  transactions: readonly Transaction[],
): Promise<LineTagIndex> {
  if (transactions.length === 0) {
    return { byTransaction: new Map(), bySplit: new Map() };
  }
  const transactionIds = transactions.map((tx) => tx.id);
  const splitIds = transactions.flatMap((tx) =>
    (tx.splits ?? []).map((split) => split.id),
  );
  const byTransaction = byOwner(
    await manager.query(
      `SELECT tt.transaction_id AS owner, t.id, t.name, t.color
         FROM transaction_tags tt
         JOIN tags t ON t.id = tt.tag_id
        WHERE tt.transaction_id = ANY($1::uuid[])`,
      [transactionIds],
    ),
  );
  const bySplit = byOwner(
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
  return { byTransaction, bySplit };
}
