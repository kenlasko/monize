import { BadRequestException } from "@nestjs/common";

/**
 * The `generate_report` arguments that scope a report to category groups, for
 * the AI Assistant and the MCP tool alike (docs/future-plans/
 * category-tax-groups.md section 8.4). Only these two reports take them.
 */
export const CATEGORY_GROUP_REPORT_TYPES: readonly string[] = [
  "spending_by_category",
  "income_vs_expenses",
];

export interface CategoryGroupReportOptions {
  categoryGroupIds?: string[];
  groupBy?: "categoryGroup";
}

/** Name resolution, as `CategoriesService.resolveCategoryGroupNames`. */
export interface CategoryGroupNameResolver {
  resolveCategoryGroupNames(
    userId: string,
    names: readonly string[],
  ): Promise<string[]>;
}

/**
 * The report options for `categoryGroups` (names) and `groupBy`, or an error
 * message to hand the model: a type that cannot take them is refused rather
 * than answered unfiltered, and an unknown group name is refused by name.
 */
export async function resolveCategoryGroupReportOptions(
  resolver: CategoryGroupNameResolver,
  userId: string,
  type: string,
  input: { categoryGroups?: string[]; groupBy?: string },
): Promise<
  { options: CategoryGroupReportOptions | undefined } | { error: string }
> {
  const names = input.categoryGroups ?? [];
  const byGroup = input.groupBy === "categoryGroup";
  if (names.length === 0 && !byGroup) return { options: undefined };
  if (!CATEGORY_GROUP_REPORT_TYPES.includes(type)) {
    return {
      error: `categoryGroups and groupBy apply only to ${CATEGORY_GROUP_REPORT_TYPES.join(" and ")}, not ${type}.`,
    };
  }
  try {
    const ids = names.length
      ? await resolver.resolveCategoryGroupNames(userId, names)
      : undefined;
    return {
      options: {
        ...(ids ? { categoryGroupIds: ids } : {}),
        ...(byGroup ? { groupBy: "categoryGroup" as const } : {}),
      },
    };
  } catch (err) {
    if (err instanceof BadRequestException) return { error: err.message };
    throw err;
  }
}

interface CategoryGroupRow {
  categoryGroupName?: string | null;
  total?: number | null;
  missingCurrencies?: readonly string[];
  excludedCount?: number;
}

function isPartialGroup(group: CategoryGroupRow): boolean {
  return (
    (group.excludedCount ?? 0) > 0 || (group.missingCurrencies?.length ?? 0) > 0
  );
}

/**
 * The model's view of a report's `categoryGroups` (Spending by Category with
 * `groupBy: categoryGroup`): a group some of whose rows had no rate reads
 * `total: null` with the converted part as `knownTotal`, the convention every
 * tool follows (a null total is never zero, and its partial sum travels under
 * its own name). The group's `missingCurrencies` and `excludedCount` stay
 * beside it. A response without `categoryGroups` passes through unchanged.
 */
export function withheldPartialCategoryGroups<T>(data: T): T {
  const groups = (data as { categoryGroups?: unknown } | null | undefined)
    ?.categoryGroups;
  if (!Array.isArray(groups) || !groups.some(isPartialGroup)) return data;
  return {
    ...data,
    categoryGroups: groups.map((group: CategoryGroupRow) =>
      isPartialGroup(group)
        ? { ...group, total: null, knownTotal: group.total }
        : group,
    ),
  };
}

/**
 * A sentence naming the groups whose totals are partial, for the assistant's
 * summary; empty when none is.
 */
export function partialCategoryGroupsNote(data: unknown): string {
  const groups = (data as { categoryGroups?: unknown } | null | undefined)
    ?.categoryGroups;
  if (!Array.isArray(groups)) return "";
  const partial = (groups as CategoryGroupRow[]).filter(isPartialGroup);
  if (partial.length === 0) return "";
  const names = partial.map((group) => group.categoryGroupName ?? "No group");
  return ` Group totals withheld for ${names.join(", ")}: some of their rows had no exchange rate, and knownTotal is only the converted part.`;
}
