import type { EntityManager } from "typeorm";

/**
 * Which budget line a category's rows count on, when lines may include their
 * subcategories (`docs/specs/budget-subcategory-rollup.md` section 2,
 * INV-BUDGET-004).
 *
 * A row of category `c` counts on `c`'s own line when the budget has one;
 * otherwise on the nearest ancestor whose line includes its subcategories;
 * otherwise on no line. Each row therefore has at most one owner, so the
 * lines' actuals are disjoint and any total over them counts a row once.
 */

/** One category of the person's tree: its id and its parent's. */
export interface CategoryTreeNode {
  id: string;
  parentId: string | null;
}

/**
 * Maps every category whose rows count on ANOTHER category's line to that
 * line's category. A lined category (it owns itself) and a category no line
 * covers are absent, so an empty map means "no roll-up anywhere".
 *
 * @param linedCategoryIds every category the budget has a line on (the whole
 *   budget's lines, never a caller's subset: spec section 2)
 * @param rollupCategoryIds the lined categories whose line includes its
 *   subcategories
 * @param tree the person's categories
 */
export function budgetCategoryOwners(
  linedCategoryIds: Iterable<string>,
  rollupCategoryIds: Iterable<string>,
  tree: readonly CategoryTreeNode[],
): Map<string, string> {
  const owners = new Map<string, string>();
  const rollup = new Set(rollupCategoryIds);
  if (rollup.size === 0) return owners;
  const lined = new Set(linedCategoryIds);
  const parentOf = new Map<string, string | null>();
  for (const node of tree) parentOf.set(node.id, node.parentId);

  for (const node of tree) {
    if (lined.has(node.id)) continue;
    // Walk upwards to the nearest ancestor whose line rolls up. A lined
    // ancestor with the switch off covers only itself and is passed over.
    const seen = new Set<string>([node.id]);
    let current = parentOf.get(node.id) ?? null;
    while (current !== null && !seen.has(current)) {
      if (rollup.has(current) && lined.has(current)) {
        owners.set(node.id, current);
        break;
      }
      seen.add(current);
      current = parentOf.get(current) ?? null;
    }
  }
  return owners;
}

/**
 * `budgetCategoryOwners` over the person's category tree, read only when a
 * line includes its subcategories: an empty map otherwise, with no query.
 * `manager` is the caller's scoped transaction's.
 */
export async function readCategoryOwners(
  manager: Pick<EntityManager, "query">,
  userId: string,
  linedCategoryIds: readonly string[],
  rollupCategoryIds: readonly string[],
): Promise<Map<string, string>> {
  if (rollupCategoryIds.length === 0) return new Map();
  const tree: CategoryTreeNode[] = await manager.query(
    `SELECT id::text AS id, parent_id::text AS "parentId"
       FROM categories WHERE user_id = $1`,
    [userId],
  );
  return budgetCategoryOwners(linedCategoryIds, rollupCategoryIds, tree);
}
