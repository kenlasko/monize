import { EntityManager } from "typeorm";
import {
  CategoryEffectiveSource,
  loadCategoryEffectiveSources,
  resolveEffectiveCategoryValues,
} from "../categories/category-effective.util";

/**
 * The "No group" key of a category-group report and filter
 * (docs/specs/category-tax-groups.md section 8.4): a line whose
 * category has no effective group, or that has no category at all. A pseudo-id
 * beside the group UUIDs, as `"uncategorized"` is beside category ids.
 */
export const NO_CATEGORY_GROUP = "none";

/** The label of the {@link NO_CATEGORY_GROUP} row of a custom report. */
export const NO_CATEGORY_GROUP_LABEL = "No group";

/** The most group ids one filter names: more than any user defines. */
export const MAX_CATEGORY_GROUP_FILTER_IDS = 200;

/** A group UUID or the {@link NO_CATEGORY_GROUP} pseudo-id. */
export const CATEGORY_GROUP_FILTER_ID =
  /^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Which category ids a `categoryGroupIds` filter admits, for a query to match
 * a line's category against: every category whose EFFECTIVE group is named,
 * and, when the filter names {@link NO_CATEGORY_GROUP}, every category with no
 * effective group plus the lines that have no category (`includeUncategorized`).
 */
export interface CategoryGroupFilter {
  readonly categoryIds: string[];
  readonly includeUncategorized: boolean;
}

/**
 * One report execution's view of the user's category groups, resolved once
 * from the whole tree (section 4: a category with no group of its own takes
 * its nearest ancestor's) and then read per line by category id.
 */
export interface CategoryGroupScope {
  /**
   * The effective group id of a category, {@link NO_CATEGORY_GROUP} for a
   * category with none, for no category, and for an id not in the tree.
   */
  keyOf(categoryId: string | null | undefined): string;
  /** A group key's name; `null` for {@link NO_CATEGORY_GROUP} or an unknown id. */
  nameOf(key: string): string | null;
  /**
   * The category ids a filter naming `keys` admits; `undefined` when no key
   * names a live group or {@link NO_CATEGORY_GROUP}.
   *
   * An unknown id is ignored rather than narrowing the report to nothing: a
   * saved report's `categoryGroupIds` has no foreign key, so it can still
   * hold a group deleted since (the group delete scrubs the ids it finds,
   * `CategoryGroupsService.remove`, but a report saved after it is not
   * found). Ignored ids leave the live ones to filter; when every id is dead,
   * the answer is `undefined`, read by every caller as no group filter at
   * all. A live group no category names still filters, to nothing.
   */
  filterFor(keys: readonly string[]): CategoryGroupFilter | undefined;
}

/**
 * `groupNames` names the live groups: every group of the user for the
 * filter's tolerance to tell an empty group from a deleted one
 * (`loadCategoryEffectiveSources` with `everyGroup`).
 */
export function categoryGroupScope(
  sources: readonly CategoryEffectiveSource[],
  groupNames: ReadonlyMap<string, string>,
): CategoryGroupScope {
  const effective = resolveEffectiveCategoryValues(sources, groupNames);
  const live = new Set([...groupNames.keys()].map((id) => id.toLowerCase()));
  const keyOf = (categoryId: string | null | undefined): string =>
    (categoryId ? effective.get(categoryId)?.effectiveCategoryGroupId : null) ??
    NO_CATEGORY_GROUP;
  return {
    keyOf,
    nameOf: (key) =>
      key === NO_CATEGORY_GROUP ? null : (groupNames.get(key) ?? null),
    filterFor(keys) {
      const wanted = new Set(
        keys
          .map((key) => key.toLowerCase())
          .filter((key) => key === NO_CATEGORY_GROUP || live.has(key)),
      );
      if (wanted.size === 0) return undefined;
      return {
        categoryIds: sources
          .filter((source) => wanted.has(keyOf(source.id).toLowerCase()))
          .map((source) => source.id),
        includeUncategorized: wanted.has(NO_CATEGORY_GROUP),
      };
    },
  };
}

/**
 * The filter a report's saved `categoryGroupIds` puts on its lines, or
 * `undefined` when it puts none: no ids, no scope resolved, or only ids of
 * groups deleted since (`CategoryGroupScope.filterFor` ignores those). The one
 * answer to "is this report group-filtered?": a caller that narrows anything
 * else on it (the budget variance's rows, say) asks here and never tests the
 * raw list's length, which a dead id still makes non-empty.
 */
export function categoryGroupFilterOf(
  keys: readonly string[] | null | undefined,
  scope: CategoryGroupScope | undefined,
): CategoryGroupFilter | undefined {
  if (!keys || keys.length === 0 || !scope) return undefined;
  return scope.filterFor(keys);
}

/** {@link categoryGroupScope} over every category of `userId`, in one query. */
export async function loadCategoryGroupScope(
  m: EntityManager,
  userId: string,
): Promise<CategoryGroupScope> {
  const { sources, groupNames } = await loadCategoryEffectiveSources(
    m,
    userId,
    { everyGroup: true },
  );
  return categoryGroupScope(sources, groupNames);
}

/**
 * The SQL predicate a {@link CategoryGroupFilter} puts on a line's category
 * expression, `idsParam` being the placeholder bound to `filter.categoryIds`
 * as a `uuid[]`. An empty list matches no category; the uncategorized half
 * still matches when the filter names "No group".
 */
export function categoryGroupFilterSql(
  categoryExpr: string,
  idsParam: string,
  filter: CategoryGroupFilter,
): string {
  const named = `${categoryExpr} = ANY(${idsParam}::uuid[])`;
  return filter.includeUncategorized
    ? `(${named} OR ${categoryExpr} IS NULL)`
    : named;
}
