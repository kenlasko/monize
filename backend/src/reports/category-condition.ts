import type { FilterCondition } from "./entities/custom-report.entity";

/** A custom report's `category` condition, its pseudo-ids read apart. */
export interface CategoryCondition {
  /** The real category ids the condition names. */
  ids: string[];
  /** It names `uncategorized`: ordinary postings with no category. */
  uncategorized: boolean;
  /** It names `transfer`: transfer legs, whatever category they hold. */
  transfers: boolean;
}

/**
 * Splits a `category` condition's values into real ids and the two pseudo-ids
 * the filter builder offers, `uncategorized` and `transfer`. Neither is a
 * uuid, so neither may be bound against a category column: PostgreSQL refuses
 * the whole report (issue #3320).
 */
export function readCategoryCondition(
  condition: Pick<FilterCondition, "value">,
): CategoryCondition {
  const values = [condition.value].flat().filter(Boolean);
  return {
    ids: values.filter((id) => id !== "uncategorized" && id !== "transfer"),
    uncategorized: values.includes("uncategorized"),
    transfers: values.includes("transfer"),
  };
}
