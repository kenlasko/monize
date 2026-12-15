import { EntityManager } from "typeorm";
import { Tag } from "../tags/entities/tag.entity";
import {
  activeTagMatchRules,
  matchingTagIds,
} from "../tags/tag-name-match.util";
import type {
  FilterCondition,
  FilterGroup,
} from "./entities/custom-report.entity";

/**
 * A custom report's `tagPattern` conditions (issue #3059), read for one run.
 *
 * A pattern names tags by their names, never by id, so the ids are worked out
 * here, inside the report's own transaction, from the tags the user has NOW: a
 * tag created after the report was saved and fitting the rules is read.
 */

/** Whether a `tagPattern` condition holds a rule with a term. */
export function isFinishedTagPattern(condition: FilterCondition): boolean {
  return (
    condition.field === "tagPattern" &&
    activeTagMatchRules(condition.tagRules).length > 0
  );
}

/** Whether a condition adds nothing: a `tagPattern` without a finished rule. */
export function isUnfinishedTagPattern(condition: FilterCondition): boolean {
  return condition.field === "tagPattern" && !isFinishedTagPattern(condition);
}

/**
 * The tag ids each finished `tagPattern` condition matches, keyed
 * `group:condition`. An unfinished one has no entry (no condition); one whose
 * rules fit no tag maps to an empty list, which matches no row. The user's
 * tags are read once, and only when there is a pattern to resolve.
 */
export async function resolveTagPatternIds(
  m: EntityManager,
  userId: string,
  filterGroups: ReadonlyArray<FilterGroup>,
): Promise<Map<string, string[]>> {
  const resolved = new Map<string, string[]>();
  const patterns: Array<[string, FilterCondition]> = [];
  for (const [gi, group] of filterGroups.entries()) {
    for (const [ci, condition] of (group.conditions ?? []).entries()) {
      if (isFinishedTagPattern(condition)) {
        patterns.push([`${gi}:${ci}`, condition]);
      }
    }
  }
  if (patterns.length === 0) return resolved;
  const tags = await m
    .getRepository(Tag)
    .find({ where: { userId }, select: { id: true, name: true } });
  for (const [key, condition] of patterns) {
    resolved.set(key, matchingTagIds(tags, condition.tagRules));
  }
  return resolved;
}
