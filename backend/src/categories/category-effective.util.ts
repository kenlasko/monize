import { EntityManager } from "typeorm";
import type { BudgetMark } from "./category-tax.types";

/**
 * A category's effective group and effective budget mark
 * (docs/specs/category-tax-groups.md section 4): its own value, else
 * that of its nearest ancestor that has one, else none. Written once, here;
 * the category list, the category detail and every later reader (budgets,
 * reports, search) take these values from this file rather than walking the
 * tree again.
 */

/** What a category must expose for its effective values to be resolved. */
export interface CategoryEffectiveSource {
  readonly id: string;
  readonly parentId: string | null;
  readonly categoryGroupId: string | null;
  readonly budgetMark: BudgetMark | null;
}

export interface EffectiveCategoryValues {
  readonly effectiveCategoryGroupId: string | null;
  /** The effective group's name; null with no group, or one not in the map. */
  readonly effectiveCategoryGroupName: string | null;
  readonly effectiveBudgetMark: BudgetMark | null;
}

/**
 * The effective values of every category in `categories`, by id. Each walk
 * stops at the first ancestor setting the value, at a parent that is not in
 * the list, or at a category already visited (a cycle the service refuses to
 * write but a list must still survive). Memoized per id and attribute, so a
 * whole tree costs one visit per category.
 */
export function resolveEffectiveCategoryValues(
  categories: readonly CategoryEffectiveSource[],
  groupNames: ReadonlyMap<string, string>,
): Map<string, EffectiveCategoryValues> {
  const byId = new Map(categories.map((c) => [c.id, c]));

  const nearest = <K extends "categoryGroupId" | "budgetMark">(
    attribute: K,
  ): Map<string, CategoryEffectiveSource[K]> => {
    const resolved = new Map<string, CategoryEffectiveSource[K]>();
    const resolve = (
      start: CategoryEffectiveSource,
    ): CategoryEffectiveSource[K] => {
      const path: string[] = [];
      const visited = new Set<string>();
      let current: CategoryEffectiveSource | undefined = start;
      let value = null as CategoryEffectiveSource[K];
      while (current && !visited.has(current.id)) {
        const known = resolved.get(current.id);
        if (known !== undefined) {
          value = known;
          break;
        }
        visited.add(current.id);
        path.push(current.id);
        if (current[attribute] !== null) {
          value = current[attribute];
          break;
        }
        current = current.parentId ? byId.get(current.parentId) : undefined;
      }
      for (const id of path) resolved.set(id, value);
      return value;
    };
    for (const category of categories) resolve(category);
    return resolved;
  };

  const groups = nearest("categoryGroupId");
  const marks = nearest("budgetMark");
  return new Map(
    categories.map((c) => {
      const groupId = groups.get(c.id) ?? null;
      return [
        c.id,
        {
          effectiveCategoryGroupId: groupId,
          effectiveCategoryGroupName:
            groupId === null ? null : (groupNames.get(groupId) ?? null),
          effectiveBudgetMark: marks.get(c.id) ?? null,
        },
      ];
    }),
  );
}

/**
 * `group id -> name` for the groups `categories` name, in one query, and none
 * at all when no category has a group of its own (every effective group is
 * then null). Read on the caller's manager and as `userId`, the owner of the
 * categories.
 */
export async function loadCategoryGroupNames(
  m: EntityManager,
  userId: string,
  categories: readonly Pick<CategoryEffectiveSource, "categoryGroupId">[],
): Promise<Map<string, string>> {
  if (!categories.some((c) => c.categoryGroupId !== null)) return new Map();
  const rows: { id: string; name: string }[] = await m.query(
    `SELECT id, name FROM category_groups WHERE user_id = $1`,
    [userId],
  );
  return new Map((rows ?? []).map((r) => [r.id, r.name]));
}

/**
 * Every category of `userId` as an effective-value source, with the names of
 * the groups they name, in one query: for a list that holds only part of the
 * tree (one type), whose ancestors may lie outside it.
 *
 * `everyGroup` adds to `groupNames` the user's groups no category names, in
 * the same statement, so the map lists every live group: what a filter by
 * group id needs to tell an empty group from one deleted since.
 */
export async function loadCategoryEffectiveSources(
  m: EntityManager,
  userId: string,
  options: { everyGroup?: boolean } = {},
): Promise<{
  readonly sources: CategoryEffectiveSource[];
  readonly groupNames: Map<string, string>;
}> {
  const groupRows = options.everyGroup
    ? ` UNION ALL
       SELECT NULL, NULL, g.id, NULL, g.name
         FROM category_groups g
        WHERE g.user_id = $1`
    : "";
  const rows: SourceRow[] =
    (await m.query(
      `SELECT c.id, c.parent_id, c.category_group_id, c.budget_mark,
              g.name AS group_name
         FROM categories c
         LEFT JOIN category_groups g ON g.id = c.category_group_id
        WHERE c.user_id = $1${groupRows}`,
      [userId],
    )) ?? [];
  return toSources(rows);
}

type SourceRow = {
  /** Null on a group-only row (`everyGroup`), which is no category. */
  id: string | null;
  parent_id: string | null;
  category_group_id: string | null;
  budget_mark: BudgetMark | null;
  group_name: string | null;
};

function toSources(rows: readonly SourceRow[]): {
  sources: CategoryEffectiveSource[];
  groupNames: Map<string, string>;
} {
  const groupNames = new Map<string, string>();
  for (const row of rows) {
    if (row.category_group_id !== null && row.group_name !== null) {
      groupNames.set(row.category_group_id, row.group_name);
    }
  }
  return {
    sources: rows
      .filter((row): row is SourceRow & { id: string } => row.id !== null)
      .map((row) => ({
        id: row.id,
        parentId: row.parent_id,
        categoryGroupId: row.category_group_id,
        budgetMark: row.budget_mark,
      })),
    groupNames,
  };
}

/** The depth bound on an ancestry walk; a real tree is a few levels deep. */
const MAX_ANCESTRY_DEPTH = 64;

/**
 * A category and its ancestors, nearest first, with the name of each one's
 * own group: everything `resolveEffectiveCategoryValues` needs for a single
 * category, in one query.
 */
export async function loadCategoryAncestry(
  m: EntityManager,
  userId: string,
  categoryId: string,
): Promise<{
  readonly chain: CategoryEffectiveSource[];
  readonly groupNames: Map<string, string>;
}> {
  const rows: SourceRow[] =
    (await m.query(
      `WITH RECURSIVE chain AS (
         SELECT c.id, c.parent_id, c.category_group_id, c.budget_mark, 0 AS depth
           FROM categories c
          WHERE c.id = $1 AND c.user_id = $2
         UNION ALL
         SELECT p.id, p.parent_id, p.category_group_id, p.budget_mark, chain.depth + 1
           FROM categories p
           JOIN chain ON p.id = chain.parent_id
          WHERE p.user_id = $2 AND chain.depth < $3
       )
       SELECT chain.id, chain.parent_id, chain.category_group_id,
              chain.budget_mark, g.name AS group_name
         FROM chain
         LEFT JOIN category_groups g ON g.id = chain.category_group_id
        ORDER BY chain.depth`,
      [categoryId, userId, MAX_ANCESTRY_DEPTH],
    )) ?? [];
  const { sources, groupNames } = toSources(rows);
  return { chain: sources, groupNames };
}
