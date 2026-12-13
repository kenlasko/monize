import { EntityManager } from "typeorm";
import {
  RecordInUseEntry,
  CountedReference,
  REPORTS_JSON,
  RULES_JSON,
  countReferences,
  countReferencesById,
  jsonIdListSql,
  recordInUseException,
  recordInUseSummary,
} from "../common/helpers/record-in-use";
import { tr } from "../i18n/translate";

/** What still uses a tag: one entry per kind of row carrying it. */
export type TagReferenceKind =
  | "transactions"
  | "scheduledTransactions"
  | "securities"
  | "categoryTaxLines"
  | "rules"
  | "customReports";

/**
 * How a tag's removal treats each column with a foreign key to `tags(id)`.
 * Deleting a tag removes it from these rows on purpose (PR #2378), so every
 * one is `clear` (ON DELETE CASCADE); a delete is refused only for the JSON
 * references (`findTagBlockers`). This map serves the undo of creating a tag,
 * which refuses while any row carries it (`findTagReferences`).
 *
 * Keyed `table.column`; `tag-references.spec.ts` parses `database/schema.sql`
 * and fails when this and the foreign keys disagree in either direction.
 */
export const TAG_REFERENCES = {
  "transaction_tags.tag_id": {
    policy: "clear",
    kind: "transactions",
    sql: "SELECT count(*)::int AS count FROM transaction_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 AND x.tag_id = $2",
    listSql:
      "SELECT g.id, count(*)::int AS count FROM transaction_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 GROUP BY g.id",
  },
  "transaction_split_tags.tag_id": {
    policy: "clear",
    kind: "transactions",
    sql: "SELECT count(*)::int AS count FROM transaction_split_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 AND x.tag_id = $2",
    listSql:
      "SELECT g.id, count(*)::int AS count FROM transaction_split_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 GROUP BY g.id",
  },
  "scheduled_transaction_split_tags.tag_id": {
    policy: "clear",
    kind: "scheduledTransactions",
    sql: "SELECT count(*)::int AS count FROM scheduled_transaction_split_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 AND x.tag_id = $2",
    listSql:
      "SELECT g.id, count(*)::int AS count FROM scheduled_transaction_split_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 GROUP BY g.id",
  },
  "security_tags.tag_id": {
    policy: "clear",
    kind: "securities",
    sql: "SELECT count(*)::int AS count FROM security_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 AND x.tag_id = $2",
    listSql:
      "SELECT g.id, count(*)::int AS count FROM security_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 GROUP BY g.id",
  },
  // A category tax form line that requires the tag (issue #3021).
  "category_tax_line_tags.tag_id": {
    policy: "clear",
    kind: "categoryTaxLines",
    sql: "SELECT count(*)::int AS count FROM category_tax_line_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 AND x.tag_id = $2",
    listSql:
      "SELECT g.id, count(*)::int AS count FROM category_tax_line_tags x JOIN tags g ON g.id = x.tag_id WHERE g.user_id = $1 GROUP BY g.id",
  },
  // A KMyMoney sync's mapping of its tag id (docs/specs/kmymoney-sync.md
  // 4.3): the tag's own bookkeeping, not a row that carries it, so it goes
  // with the tag and is not counted.
  "kmy_sync_entities.tag_id": { policy: "part" },
} as const satisfies Record<
  string,
  | { policy: "clear"; kind: TagReferenceKind; sql: string; listSql: string }
  | { policy: "part" }
>;

/**
 * Tag ids kept in JSON have no foreign key. shortcut: the per-record count
 * matches the lowercased id anywhere in the lowercased JSON text (as the list does); fine for UUIDs. `$2` is the LIKE
 * pattern.
 */
const JSON_REFERENCES: readonly CountedReference[] = [
  {
    kind: "scheduledTransactions",
    like: true,
    sql: "SELECT count(*)::int AS count FROM scheduled_transactions WHERE user_id = $1 AND lower(tag_ids::text) LIKE $2",
    listSql: jsonIdListSql({
      from: "scheduled_transactions s",
      rowId: "s.id",
      userColumn: "s.user_id",
      text: "s.tag_ids::text",
      target: "tags",
    }),
  },
  {
    kind: "rules",
    like: true,
    sql: "SELECT count(*)::int AS count FROM transaction_rules WHERE user_id = $1 AND (lower(condition::text) LIKE $2 OR lower(actions::text) LIKE $2)",
    listSql: jsonIdListSql({ ...RULES_JSON, target: "tags" }),
  },
  {
    kind: "customReports",
    like: true,
    sql: "SELECT count(*)::int AS count FROM custom_reports WHERE user_id = $1 AND lower(filters::text) LIKE $2",
    listSql: jsonIdListSql({ ...REPORTS_JSON, target: "tags" }),
  },
];

/**
 * Every kind of row that still carries the tag, with a count above zero. For
 * the undo of a create, after locking the tag row; a delete does not use it.
 * Each count is scoped through the tag's owner (`$1` the user, `$2` the tag).
 */
export function findTagReferences(
  m: EntityManager,
  userId: string,
  tagId: string,
): Promise<RecordInUseEntry[]> {
  // A UUID is valid in either case; JSON keeps it lowercase and LIKE is exact.
  return countReferences(m, userId, tagId.toLowerCase(), [
    ...Object.values(TAG_REFERENCES).flatMap((ref) =>
      ref.policy === "clear" ? [ref] : [],
    ),
    ...JSON_REFERENCES,
  ]);
}

/**
 * What blocks deleting a tag (409 RECORD_IN_USE): a rule or a saved report that
 * names it, since neither has a foreign key and the delete would leave their
 * JSON pointing at a tag that is gone. The link tables cascade and a schedule's
 * `tag_ids` is stripped by `TagsService.remove`, on purpose (PR #2378), so
 * neither is counted. Run inside the delete's transaction, after locking the tag.
 */
export function findTagBlockers(
  m: EntityManager,
  userId: string,
  tagId: string,
): Promise<RecordInUseEntry[]> {
  return countReferences(
    m,
    userId,
    tagId.toLowerCase(),
    JSON_REFERENCES.filter((r) => r.kind !== "scheduledTransactions"),
  );
}

/**
 * Take a tag's id out of the owner's schedules (`scheduled_transactions.tag_ids`
 * is JSONB with no foreign key, so a delete would leave a dead id that makes
 * posting the schedule fail with "One or more tags not found"). The one
 * mechanism both `TagsService.remove` and the action-history redo of a delete
 * (or undo of a create) use, in the caller's transaction; `tagId` is matched
 * in lowercase, as JSON keeps it.
 */
export async function stripTagFromSchedules(
  m: EntityManager,
  userId: string,
  tagId: string,
): Promise<void> {
  await m.query(
    `UPDATE scheduled_transactions
        SET tag_ids = tag_ids - $1::text
      WHERE user_id = $2 AND tag_ids @> to_jsonb($1::text)`,
    [tagId.toLowerCase(), userId],
  );
}

/**
 * The category tax form lines that require a tag (issue #3021), read before
 * the tag is deleted so the delete's undo can require it of them again.
 */
export async function taxLinesRequiringTag(
  m: EntityManager,
  userId: string,
  tagId: string,
): Promise<string[]> {
  const rows = (await m.query(
    `SELECT category_tax_line_id FROM category_tax_line_tags
      WHERE user_id = $1 AND tag_id = $2
      ORDER BY category_tax_line_id`,
    [userId, tagId],
  )) as { category_tax_line_id: string }[] | undefined;
  return (rows ?? []).map((row) => row.category_tax_line_id);
}

/**
 * Require a restored tag again of the category tax form lines its delete took
 * it from (the undo of a delete, issue #3021), so a line that required only
 * it does not keep counting every row. A line replaced since (a category save
 * writes its lines anew) is no longer there and is left as it is.
 */
export async function restoreTaxLinesRequiringTag(
  m: EntityManager,
  userId: string,
  tagId: string,
  taxLineIds: unknown,
): Promise<void> {
  if (!Array.isArray(taxLineIds) || taxLineIds.length === 0) return;
  const ids = taxLineIds.filter((id): id is string => typeof id === "string");
  await m.query(
    `INSERT INTO category_tax_line_tags (user_id, category_tax_line_id, tag_id)
     SELECT $1, l.id, $2 FROM category_tax_lines l
      WHERE l.user_id = $1 AND l.id = ANY($3::uuid[])
     ON CONFLICT DO NOTHING`,
    [userId, tagId, ids],
  );
}

/** Throw the 409 for a delete (or its preview) while a rule or a saved report names the tag. */
export function refuseWhileNamed(
  name: string,
  references: RecordInUseEntry[],
): void {
  if (references.length === 0) return;
  const summary = recordInUseSummary(references);
  throw recordInUseException(
    tr(
      "errors.tags.inUse",
      `Tag "${name}" cannot be deleted: it is still named by ${summary}. Remove it from these first.`,
      { name, summary },
    ),
    references,
  );
}

/**
 * How many rows carry each of the user's tags, by the same references
 * `findTagReferences` counts (link tables, schedules' `tag_ids`, rules,
 * reports), so the list's count includes a tag used only on a schedule.
 */
export function countTagUsage(
  m: EntityManager,
  userId: string,
): Promise<Map<string, number>> {
  return countReferencesById(m, userId, [
    ...Object.values(TAG_REFERENCES).flatMap((r) =>
      r.policy === "clear" ? [r.listSql] : [],
    ),
    ...JSON_REFERENCES.map((r) => r.listSql),
  ]);
}
