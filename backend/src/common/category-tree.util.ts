import { Repository } from "typeorm";
import { categoryTypeOf } from "../categories/category-type.util";
import { Category } from "../categories/entities/category.entity";

/**
 * The category-filter pseudo-ids that name a whole category type. A filter
 * carrying one of them selects every category of that type, so
 * a client never enumerates a type's ids (a few hundred UUIDs overflow the
 * request line and the page URL). Resolved here, in the one helper every
 * category predicate expands its ids through, so no predicate site knows
 * about them.
 */
export const CATEGORY_TYPE_FILTER_IDS = ["income", "expense"] as const;
export type CategoryTypeFilterId = (typeof CATEGORY_TYPE_FILTER_IDS)[number];

function isCategoryTypeFilterId(id: string): id is CategoryTypeFilterId {
  return (CATEGORY_TYPE_FILTER_IDS as readonly string[]).includes(id);
}

/**
 * Resolves a list of category IDs to include all their descendant categories.
 * Used by transaction filtering to include sub-categories when filtering by
 * parent. A type pseudo-id ("income" / "expense") resolves to every category
 * of that type.
 *
 * Only the user's own categories come back: a seed that is not one of them
 * (another user's id, a deleted one, a stray pseudo-id) is dropped, so the
 * result can be EMPTY for a non-empty seed list. A caller must read that as
 * "the filter matches no category" and select no row by it, never as "no
 * category filter" -- bind the result as one array (`= ANY(:ids)`), which
 * matches nothing when empty, and key the predicate on the seeds being
 * present, not on the result.
 *
 * Linear in the user's categories plus the seeds: the children are indexed
 * once and walked with an explicit stack, each category visited at most once.
 * (The old recursive version rescanned every category per visit, so a request
 * carrying many seeds cost seeds x categories.)
 */
export async function getAllCategoryIdsWithChildren(
  categoriesRepository: Repository<Category>,
  userId: string,
  categoryIds: string[],
): Promise<string[]> {
  const categories = await categoriesRepository.find({
    where: { userId },
    select: ["id", "parentId", "categoryType"],
  });

  const ownIds = new Set<string>();
  const childrenByParent = new Map<string, string[]>();
  for (const cat of categories) {
    ownIds.add(cat.id);
    if (cat.parentId) {
      const siblings = childrenByParent.get(cat.parentId);
      if (siblings) siblings.push(cat.id);
      else childrenByParent.set(cat.parentId, [cat.id]);
    }
  }

  const result = new Set<string>();
  const stack: string[] = [];
  const seed = (id: string) => {
    if (ownIds.has(id) && !result.has(id)) {
      result.add(id);
      stack.push(id);
    }
  };

  for (const id of categoryIds) {
    if (isCategoryTypeFilterId(id)) {
      // `income` and `expense` are types, not a flag and its negation: a
      // Transfer category is in neither.
      for (const cat of categories) {
        if (categoryTypeOf(cat) === id) seed(cat.id);
      }
    } else {
      seed(id);
    }
  }

  while (stack.length > 0) {
    const parentId = stack.pop() as string;
    for (const childId of childrenByParent.get(parentId) ?? []) {
      seed(childId);
    }
  }

  return [...result];
}
