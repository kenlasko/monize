import { EntityManager } from "typeorm";

/**
 * One split line a bulk tag change writes, with the tags it held before, for
 * the Action History snapshot.
 */
export interface TaggedSplitLine {
  splitId: string;
  transactionId: string;
  previousTagIds: string[];
}

/**
 * The split lines of these parents that a bulk tag change writes in place of
 * the parent (issue #3031): the category lines the register drew the split by,
 * the restriction `resolveLineRestriction` (or an income/expense view's
 * postings) names. A restriction that is a list of category ids matches the
 * lines in those categories; `{ splitIds }` names the lines themselves.
 *
 * Only category lines are written, as bulk recategorization writes only them
 * (docs/specs/split-bulk-update.md I2). The caller holds the parent row locks
 * (I6) and reads the lines before its first write. `transaction_splits` has no
 * `user_id`, so the read is scoped through the parent (I3).
 */
export async function readShownSplitLineTags(
  m: EntityManager,
  userId: string,
  parentIds: readonly string[],
  restriction: string[] | { splitIds: string[] },
): Promise<TaggedSplitLine[]> {
  const ids = Array.isArray(restriction) ? restriction : restriction.splitIds;
  if (parentIds.length === 0 || ids.length === 0) return [];
  const restrictClause = Array.isArray(restriction)
    ? "s.category_id = ANY($3::uuid[])"
    : "s.id = ANY($3::uuid[])";
  const rows: {
    id: string;
    transaction_id: string;
    tag_ids: string[] | null;
  }[] =
    (await m.query(
      `SELECT s.id,
              s.transaction_id,
              ARRAY(SELECT stt.tag_id::text
                      FROM transaction_split_tags stt
                     WHERE stt.transaction_split_id = s.id
                     ORDER BY stt.tag_id) AS tag_ids
         FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id
        WHERE t.user_id = $1
          AND s.transaction_id = ANY($2::uuid[])
          AND s.kind = 'category'
          AND ${restrictClause}
        ORDER BY s.id`,
      [userId, [...parentIds], ids],
    )) ?? [];
  return rows.map((row) => ({
    splitId: row.id,
    transactionId: row.transaction_id,
    previousTagIds: row.tag_ids ?? [],
  }));
}
