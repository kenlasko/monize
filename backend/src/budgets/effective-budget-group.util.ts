import { EntityManager } from "typeorm";
import {
  loadCategoryEffectiveSources,
  resolveEffectiveCategoryValues,
} from "../categories/category-effective.util";
import type { BudgetMark } from "../categories/category-tax.types";
import { CategoryGroup } from "./entities/budget-category.entity";

/**
 * A budget line's effective group (docs/future-plans/category-tax-groups.md
 * section 4, CT-6): its own `category_group` when set, else its category's
 * effective budget mark when that is NEED, WANT or SAVING, else none. An
 * income mark never gives a group. Every reader of a line's group (the Health
 * Score, the budget reports, the wizard, the budget API) goes through this
 * file; none compares the raw column.
 */

/** What the rule reads of a line. */
export interface BudgetLineGroupSource {
  readonly id: string;
  readonly categoryId: string | null;
  readonly categoryGroup: CategoryGroup | null;
}

/** The marks that name a budget group, by the group they name. */
const GROUP_OF_MARK: Readonly<Partial<Record<BudgetMark, CategoryGroup>>> = {
  NEED: CategoryGroup.NEED,
  WANT: CategoryGroup.WANT,
  SAVING: CategoryGroup.SAVING,
};

/** The group a category's effective mark names; none for an income mark. */
export function groupOfMark(
  mark: BudgetMark | null | undefined,
): CategoryGroup | null {
  return (mark ? GROUP_OF_MARK[mark] : undefined) ?? null;
}

/** The one rule: the line's own group, else the group its category's mark names. */
export function effectiveBudgetGroup(
  lineGroup: CategoryGroup | null | undefined,
  categoryMark: BudgetMark | null | undefined,
): CategoryGroup | null {
  return lineGroup ?? groupOfMark(categoryMark);
}

/**
 * `category id -> effective budget mark` for the categories of `categoryIds`,
 * read once through the categories helper. No query when `categoryIds` is
 * empty.
 */
export async function loadEffectiveBudgetMarks(
  m: EntityManager,
  userId: string,
  categoryIds: Iterable<string>,
): Promise<Map<string, BudgetMark | null>> {
  const wanted = [...new Set(categoryIds)];
  if (wanted.length === 0) return new Map();
  const { sources, groupNames } = await loadCategoryEffectiveSources(m, userId);
  const effective = resolveEffectiveCategoryValues(sources, groupNames);
  return new Map(
    wanted.map((id) => [id, effective.get(id)?.effectiveBudgetMark ?? null]),
  );
}

/**
 * `line id -> effective group` for `lines`, in at most one query: none when
 * every line names its own group or has no category.
 */
export async function resolveLineGroups(
  m: EntityManager,
  userId: string,
  lines: readonly BudgetLineGroupSource[],
): Promise<Map<string, CategoryGroup | null>> {
  const inheriting = lines.filter((l) => !l.categoryGroup && l.categoryId);
  const marks = await loadEffectiveBudgetMarks(
    m,
    userId,
    inheriting.map((l) => l.categoryId as string),
  );
  return new Map(
    lines.map((l) => [
      l.id,
      effectiveBudgetGroup(
        l.categoryGroup,
        l.categoryId ? marks.get(l.categoryId) : null,
      ),
    ]),
  );
}
