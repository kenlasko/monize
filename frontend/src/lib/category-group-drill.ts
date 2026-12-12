import type { Category } from '@/types/category';

/**
 * The category ids a drill-down from a category-group row may send to the
 * register, or `null` when no id list matches the row exactly.
 *
 * The register expands every category id to its descendants, so a listed
 * category with a child in another group would pull that group's rows in, and
 * an Uncategorized row (a `null` id) has no id to send. Either case, or a
 * category the tree does not know, makes the drill unavailable rather than
 * wrong.
 */
export function groupDrillCategoryIds(
  group: { categoryGroupId: string | null; categoryIds: readonly (string | null)[] },
  categories: readonly Category[] | null,
): string[] | null {
  if (!categories || group.categoryIds.length === 0) return null;
  const ids: string[] = [];
  for (const id of group.categoryIds) {
    if (id === null) return null;
    ids.push(id);
  }
  const listed = new Set(ids);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const childrenOf = new Map<string, Category[]>();
  for (const c of categories) {
    if (c.parentId) childrenOf.set(c.parentId, [...(childrenOf.get(c.parentId) ?? []), c]);
  }
  for (const id of ids) {
    if (!byId.has(id)) return null;
    const pending = [...(childrenOf.get(id) ?? [])];
    while (pending.length > 0) {
      const child = pending.pop()!;
      pending.push(...(childrenOf.get(child.id) ?? []));
      if (listed.has(child.id)) continue;
      // Unknown effective group: not provably this group's.
      if (child.effectiveCategoryGroupId === undefined) return null;
      if (child.effectiveCategoryGroupId !== group.categoryGroupId) return null;
    }
  }
  return ids;
}
