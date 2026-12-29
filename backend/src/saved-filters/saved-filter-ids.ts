import { canonicalUuid } from "../backup/backup-id-remap.util";
import { isRecord } from "../common/helpers/is-record";

/**
 * A page's URL parameters name every record they hold in a key ending in `Id`
 * or `Ids` (`payeeIds`, `excludePayeeIds`, `accountId`;
 * `frontend/src/lib/transaction-filters.ts`).
 */
export function isSavedFilterIdKey(key: string): boolean {
  return /Ids?$/.test(key);
}

/**
 * `saved_filters.filters` with every comma-joined list of ids as a real list,
 * and every id in the spelling PostgreSQL gives it.
 *
 * A client may send `payeeIds` as a link does ("a,b") or as a list, and an id
 * in capitals or without hyphens. Whatever rewrites ids (a payee merge, a
 * restore's id remap, the support backup) compares whole strings, so it would
 * pass over either and leave the old id in place: in a support backup, the
 * person's own. The page reads both forms the same way.
 */
export function savedFilterIdLists(filters: unknown): unknown {
  if (!isRecord(filters)) return filters;
  return Object.fromEntries(
    Object.entries(filters).map(([key, value]) => [
      key,
      isSavedFilterIdKey(key) ? canonicalIds(value) : value,
    ]),
  );
}

function canonicalIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalId);
  if (typeof value !== "string" || !value.includes(",")) {
    return canonicalId(value);
  }
  return value
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .map(canonicalId);
}

const canonicalId = (id: unknown): unknown => canonicalUuid(id) ?? id;

const ACCOUNT_NODE = "account:";

/**
 * A `saved_filters` row through whatever gives every id in it a new value (a
 * restore's remap). Lists are split first, and `flowNode` is opened: a Cash
 * Flow Sankey account is `account:<id>`, the one parameter whose id sits inside
 * a longer text, where a comparison of whole strings does not find it.
 */
export function rewriteSavedFilterRow(
  row: unknown,
  rewrite: (row: unknown) => unknown,
): unknown {
  const listed = savedFilterRowIdLists(row);
  const filters = filtersOf(listed);
  const accountId = accountOfNode(filters?.flowNode);
  if (!filters || accountId === null) return rewrite(listed);

  const next = rewrite({
    ...(listed as Record<string, unknown>),
    filters: { ...filters, flowNode: accountId },
  });
  const nextFilters = filtersOf(next);
  return {
    ...(next as Record<string, unknown>),
    filters: {
      ...nextFilters,
      flowNode: `${ACCOUNT_NODE}${String(nextFilters?.flowNode)}`,
    },
  };
}

const filtersOf = (row: unknown): Record<string, unknown> | undefined =>
  isRecord(row) && isRecord(row.filters) ? row.filters : undefined;

const accountOfNode = (node: unknown): string | null =>
  typeof node === "string" && node.startsWith(ACCOUNT_NODE)
    ? canonicalUuid(node.slice(ACCOUNT_NODE.length))
    : null;

/** The same for a whole `saved_filters` row of a backup file. */
export function savedFilterRowIdLists(row: unknown): unknown {
  return isRecord(row) && "filters" in row
    ? { ...row, filters: savedFilterIdLists(row.filters) }
    : row;
}
