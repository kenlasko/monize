import { isRecord } from "../../common/helpers/is-record";
import {
  isSavedFilterIdKey,
  savedFilterIdLists,
} from "../../saved-filters/saved-filter-ids";
import type { UniqueTextKey } from "./support-backup-integrity";
import type { TableMap } from "./support-backup-scope";

/** Parameters that hold a fixed vocabulary or a date, never a person's words. */
const STRUCTURE_KEYS: ReadonlySet<string> = new Set([
  "timePeriod",
  "startDate",
  "endDate",
  "accountTypes",
  "accountStatus",
  "taxAdvantaged",
  "categoryType",
  "amountDirection",
  "statuses",
  "tagKeyOp",
  "hasAttachments",
  // Bills & Deposits
  "type",
  // Investments
  "action",
  "needsChargeReview",
]);

/**
 * `saved_filters.filters`: the lists of ids and the structural parameters. The
 * rest is dropped: a search, a tag key and its value are the person's words, an
 * amount is theirs, and a currency code may be one they made up. A parameter a
 * page adds later is dropped until it is named above.
 */
export function savedFilterParams(value: unknown): Record<string, unknown> {
  const params = savedFilterIdLists(value);
  if (!isRecord(params)) return {};
  return Object.fromEntries(
    Object.entries(params).filter(
      ([key]) => isSavedFilterIdKey(key) || STRUCTURE_KEYS.has(key),
    ),
  );
}

/** The records a page's filters can name. */
const NAMED_TABLES = [
  "accounts",
  "institutions",
  "categories",
  "payees",
  "tags",
  "securities",
  "budgets",
] as const;

/** The category filter's stand-ins for "no category" and for a whole type. */
const PSEUDO_IDS: ReadonlySet<string> = new Set([
  "uncategorized",
  "transfer",
  "income",
  "expense",
]);

/**
 * Keep only the ids of records in the file. Runs on every support backup, not
 * only a trimmed one: deleting a record leaves its id in a saved filter, so
 * even a full export holds ids the remap does not know and would write out as
 * they are, the same in every file this person shares.
 */
export function scrubSavedFilterIds(tables: TableMap): TableMap {
  const rows = tables.saved_filters;
  if (!rows?.length) return tables;

  const known = new Set<unknown>(PSEUDO_IDS);
  for (const table of NAMED_TABLES) {
    for (const row of tables[table] ?? []) known.add(row.id);
  }
  // `savedFilterIdLists` has put each id in the spelling the remap looks up.
  const keep = (id: unknown) => known.has(id);
  const scrub = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.filter(keep);
    return keep(value) ? value : [];
  };

  return {
    ...tables,
    saved_filters: rows.map((row) => {
      const params = savedFilterIdLists(row.filters);
      if (!isRecord(params)) return row;
      return {
        ...row,
        filters: Object.fromEntries(
          Object.entries(params).map(([key, value]) => [
            key,
            isSavedFilterIdKey(key) ? scrub(value) : value,
          ]),
        ),
      };
    }),
  };
}

/** The settings that keep a widget on a saved account filter, or on criteria. */
const WIDGET_FILTER_ID_KEY = "accountFilterId";
const WIDGET_INSTITUTION_IDS_KEY = "accountInstitutionIds";

/**
 * The same for the account filters dashboard widgets follow: deleting a saved
 * filter or an institution leaves its id in `dashboard_widget_config`, where
 * only account ids are taken out (`widget-config-merge.ts`).
 */
export function scrubWidgetFilterIds(tables: TableMap): TableMap {
  const rows = tables.user_preferences;
  if (!rows?.length) return tables;

  const idsOf = (table: string) =>
    new Set<unknown>((tables[table] ?? []).map((row) => row.id));
  const filters = idsOf("saved_filters");
  const institutions = idsOf("institutions");

  const scrubSettings = (settings: unknown): unknown => {
    if (!isRecord(settings)) return settings;
    return Object.fromEntries(
      Object.entries(settings).flatMap(([key, value]) => {
        if (key === WIDGET_FILTER_ID_KEY) {
          return filters.has(value) ? [[key, value]] : [];
        }
        if (key === WIDGET_INSTITUTION_IDS_KEY) {
          return Array.isArray(value)
            ? [[key, value.filter((id) => institutions.has(id))]]
            : [];
        }
        return [[key, value]];
      }),
    );
  };

  return {
    ...tables,
    user_preferences: rows.map((row) => {
      const widgets = row.dashboard_widget_config;
      if (!isRecord(widgets)) return row;
      return {
        ...row,
        dashboard_widget_config: Object.fromEntries(
          Object.entries(widgets).map(([id, settings]) => [
            id,
            scrubSettings(settings),
          ]),
        ),
      };
    }),
  };
}

/** `uq_saved_filters_user_surface_name`, for `dedupeMaskedText`. */
export const SAVED_FILTER_UNIQUE_MASKED_TEXT: Record<string, UniqueTextKey[]> =
  {
    saved_filters: [
      {
        column: "name",
        groupBy: ["surface"],
        caseInsensitive: true,
        maxLen: 100,
      },
    ],
  };
