import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { containsLikePattern } from "./transaction-search.util";
import { boundCodePoints } from "../oauth/client-identity";

/**
 * Filtering transactions by a KEY:VALUE tag key (see
 * `tags/tag-key-value.util.ts` for the naming convention).
 *
 * A transaction matches when the transaction itself OR any of its splits
 * carries a tag under the given key that satisfies the operator:
 * - `hasValue`     -- has a `key:<non-empty>` tag.
 * - `noValue`      -- has NO `key:<non-empty>` tag (the key is unset for it).
 * - `contains`     -- has a `key:<value>` tag whose value contains the term.
 * - `notContains`  -- has NO `key:<value>` tag whose value contains the term.
 *
 * The clause is fully parameterized -- the key and the (LIKE-escaped) term are
 * bound, never interpolated. Values are parsed in SQL to match the JS parser:
 * key = text before the first colon (trimmed, non-empty), value = text after
 * (trimmed). Split subqueries key on `transaction.id` only, so the clause is
 * safe to reuse in aggregating queries without inflating row counts.
 */
export type TagKeyFilterOp =
  "hasValue" | "noValue" | "contains" | "notContains";

export interface TagKeyFilter {
  /** The tag key to filter on (e.g. "country"). */
  key: string;
  op: TagKeyFilterOp;
  /** Substring term, required for `contains` / `notContains`. */
  value?: string;
}

export function buildTagKeyFilterClause(
  transactionAlias: string,
  filter: TagKeyFilter,
  paramPrefix = "tkf",
): { clause: string; params: Record<string, unknown> } {
  const t = transactionAlias;
  const p = paramPrefix;
  const params: Record<string, unknown> = { [`${p}Key`]: filter.key.trim() };

  // Text after the first colon, trimmed -- the KEY:VALUE "value".
  const valueExpr = (n: string) =>
    `TRIM(SUBSTRING(${n} FROM POSITION(':' IN ${n}) + 1))`;
  // The tag's key (text before the first colon, trimmed) equals the filter key.
  // POSITION(':' ...) > 1 guarantees a non-empty key before the colon.
  const keyMatch = (n: string) =>
    `POSITION(':' IN ${n}) > 1 AND LOWER(TRIM(SPLIT_PART(${n}, ':', 1))) = LOWER(:${p}Key)`;

  let valueCond: (n: string) => string;
  if (tagKeyOpNeedsValue(filter.op)) {
    const term = (filter.value ?? "").trim();
    // LIKE '%%' would match (or, negated, exclude) every row carrying the
    // key. An unfinished condition is no condition, decided once in
    // parseTagKeyFilter; reaching here without a term is a caller bug.
    if (term === "") {
      throw new Error(
        `buildTagKeyFilterClause: "${filter.op}" needs a non-empty term; build the filter with parseTagKeyFilter`,
      );
    }
    params[`${p}Val`] = containsLikePattern(term);
    valueCond = (n) => `LOWER(${valueExpr(n)}) LIKE LOWER(:${p}Val)`;
  } else {
    // hasValue / noValue -> the key carries a non-empty value.
    valueCond = (n) => `${valueExpr(n)} <> ''`;
  }

  const txExists =
    `EXISTS (SELECT 1 FROM transaction_tags ${p}_tt ` +
    `JOIN tags ${p}_tg ON ${p}_tg.id = ${p}_tt.tag_id ` +
    `WHERE ${p}_tt.transaction_id = ${t}.id ` +
    `AND ${keyMatch(`${p}_tg.name`)} AND ${valueCond(`${p}_tg.name`)})`;

  const splitExists =
    `EXISTS (SELECT 1 FROM transaction_splits ${p}_ts ` +
    `JOIN transaction_split_tags ${p}_tst ON ${p}_tst.transaction_split_id = ${p}_ts.id ` +
    `JOIN tags ${p}_stg ON ${p}_stg.id = ${p}_tst.tag_id ` +
    `WHERE ${p}_ts.transaction_id = ${t}.id ` +
    `AND ${keyMatch(`${p}_stg.name`)} AND ${valueCond(`${p}_stg.name`)})`;

  const anyMatch = `(${txExists} OR ${splitExists})`;
  const negate = filter.op === "noValue" || filter.op === "notContains";
  return { clause: negate ? `NOT ${anyMatch}` : anyMatch, params };
}

/**
 * A row (line grain: a split line when `splitAlias.id` is not null, else the
 * whole transaction) matches when its parent carries a selected tag or the
 * line itself does. EXISTS, never a join per tag: a join multiplies the row
 * and SUM then counts it once per matching tag. The subquery aliases derive
 * from `transactionAlias`, so each call site stays unique.
 */
export function tagFilterExistsSql(
  transactionAlias: string,
  splitAlias: string,
  paramName: string,
): string {
  const t = transactionAlias;
  const s = splitAlias;
  return (
    `(EXISTS (SELECT 1 FROM transaction_tags ${t}_ftt WHERE ${t}_ftt.transaction_id = ${t}.id ` +
    `AND ${t}_ftt.tag_id IN (:...${paramName})) ` +
    `OR (${s}.id IS NOT NULL AND EXISTS (SELECT 1 FROM transaction_split_tags ${t}_fst ` +
    `WHERE ${t}_fst.transaction_split_id = ${s}.id AND ${t}_fst.tag_id IN (:...${paramName}))))`
  );
}

/** True when the op requires a `value` term. */
export function tagKeyOpNeedsValue(op: TagKeyFilterOp): boolean {
  return op === "contains" || op === "notContains";
}

export const TAG_KEY_FILTER_OPS: readonly TagKeyFilterOp[] = [
  "hasValue",
  "noValue",
  "contains",
  "notContains",
];

/**
 * Build a KEY:VALUE tag filter from the `tagKey` / `tagKeyOp` / `tagKeyValue`
 * query params. Returns undefined when no key is given. Validates the key's
 * length and the operator.
 *
 * A contains / notContains with an empty or whitespace-only term is NO
 * condition (undefined), not an error: the register shows the term box only
 * once that operator is picked and reloads on the pick, so the first request
 * of every such filter carries no term. This is the one place that decision
 * is made; every REST entry point (the register list, its export, the bulk
 * selection) parses through here, so the register's rows, its balance regime
 * and a bulk edit all see the same absence.
 */
export function parseTagKeyFilter(
  tagKey?: string,
  tagKeyOp?: string,
  tagKeyValue?: string,
): TagKeyFilter | undefined {
  const key = (tagKey ?? "").trim();
  if (key === "") return undefined;
  if (Array.from(key).length > 100) {
    throw new BadRequestException(
      tr(
        "errors.params.maxLength",
        'The value of "tagKey" must not exceed 100 characters',
        { param: "tagKey", max: "100" },
      ),
    );
  }

  const op = (tagKeyOp ?? "hasValue").trim() as TagKeyFilterOp;
  if (!TAG_KEY_FILTER_OPS.includes(op)) {
    throw new BadRequestException(
      tr("errors.transactions.invalidTagKeyOp", `Invalid tagKeyOp: ${op}`, {
        op,
      }),
    );
  }

  let value: string | undefined;
  if (tagKeyOpNeedsValue(op)) {
    value = (tagKeyValue ?? "").trim();
    if (value === "") return undefined;
    // Code points, not UTF-16 units: a unit slice can split an emoji into a
    // lone surrogate that matches nothing.
    value = boundCodePoints(value, 200).trim();
  }

  return { key, op, value };
}
