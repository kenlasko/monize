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
