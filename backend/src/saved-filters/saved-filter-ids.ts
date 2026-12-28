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

/** The same for a whole `saved_filters` row of a backup file. */
export function savedFilterRowIdLists(row: unknown): unknown {
  return isRecord(row) && "filters" in row
    ? { ...row, filters: savedFilterIdLists(row.filters) }
    : row;
}
