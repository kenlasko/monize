import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { EntityManager, QueryFailedError } from "typeorm";
import { tr } from "../i18n/translate";
import { returnedRows } from "../common/db/query-result";
import { CategoryGroup } from "./entities/category-group.entity";
import { CategoryType } from "./category-type.util";
import {
  BUDGET_MARKS_BY_CATEGORY_TYPE,
  BudgetMark,
  budgetMarkFits,
} from "./category-tax.types";

/**
 * The checks every write of a category's group, budget mark and abbreviation
 * goes through (docs/future-plans/category-tax-groups.md sections 6 and 7:
 * CT-1, CT-5). Each takes the write's own manager, so a refusal runs inside
 * the transaction that would have written and nothing is written before it.
 */

/** The partial unique index on `(user_id, lower(abbreviation))` (CT-5). */
export const ABBREVIATION_UNIQUE_INDEX = "uq_categories_user_abbreviation";

/** The case-insensitive unique index on a group's name. */
export const CATEGORY_GROUP_NAME_UNIQUE_INDEX = "uq_category_groups_user_name";

/** A value a type change or a move cleared because it no longer fit (CT-1). */
export interface ClearedCategoryValue {
  readonly categoryId: string;
  readonly name: string;
  readonly field: "budgetMark";
  readonly previous: string;
}

/**
 * An abbreviation as stored: trimmed, and null when nothing is left.
 * `undefined` (not in the request) stays `undefined`.
 */
export function normalizeAbbreviation(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined || value === null) return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Whether `error` is a unique violation of the named index. */
export function isUniqueViolationOf(error: unknown, index: string): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as
    { code?: string; constraint?: string } | undefined;
  return driver?.code === "23505" && driver.constraint === index;
}

export function categoryGroupNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr("errors.categoryGroups.notFound", `Category group ${id} not found`, {
      id,
    }),
  );
}

export function categoryGroupNameConflict(name: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.categoryGroups.nameConflict",
      `A category group named "${name}" already exists`,
      { name },
    ),
  );
}

export function abbreviationConflict(
  abbreviation: string,
  holderName?: string,
): ConflictException {
  return holderName
    ? new ConflictException(
        tr(
          "errors.categories.abbreviationTaken",
          `The abbreviation "${abbreviation}" is already used by ${holderName}`,
          { abbreviation, name: holderName },
        ),
      )
    : new ConflictException(
        tr(
          "errors.categories.abbreviationTakenGeneric",
          `The abbreviation "${abbreviation}" is already used by another category`,
          { abbreviation },
        ),
      );
}

/**
 * The group is one of `userId`'s, read on the write's manager. The composite
 * foreign key refuses another owner's group too; this refuses it first, with
 * a 404 rather than a constraint error.
 */
export async function assertCategoryGroupOwned(
  m: EntityManager,
  userId: string,
  groupId: string,
): Promise<void> {
  const found = await m.getRepository(CategoryGroup).findOne({
    where: { id: groupId, userId },
    select: ["id"],
  });
  if (!found) throw categoryGroupNotFound(groupId);
}

/**
 * No other category of `userId` holds `abbreviation`, compared as the unique
 * index compares it (case-insensitively). The index still decides a race;
 * the write maps its violation to the same 409.
 */
export async function assertAbbreviationFree(
  m: EntityManager,
  userId: string,
  abbreviation: string,
  excludeCategoryId?: string,
): Promise<void> {
  const rows = returnedRows<{ name: string }>(
    await m.query(
      `SELECT name FROM categories
        WHERE user_id = $1 AND lower(abbreviation) = lower($2)
          AND ($3::uuid IS NULL OR id <> $3::uuid)
        LIMIT 1`,
      [userId, abbreviation, excludeCategoryId ?? null],
    ),
  );
  if (rows.length > 0) throw abbreviationConflict(abbreviation, rows[0].name);
}

/** Refuses a budget mark the category's type does not take (CT-1). */
export function assertBudgetMarkFits(
  mark: BudgetMark,
  type: CategoryType,
): void {
  if (budgetMarkFits(mark, type)) return;
  throw new BadRequestException(
    tr(
      "errors.categories.budgetMarkMismatch",
      `${mark} is not a budget mark for a ${type} category; use one of ${BUDGET_MARKS_BY_CATEGORY_TYPE[type].join(", ")}`,
      {
        mark,
        type,
        allowed: BUDGET_MARKS_BY_CATEGORY_TYPE[type].join(", "),
      },
    ),
  );
}

/**
 * Clear, on `rootId` and every descendant, a budget mark its (possibly new)
 * type does not take, and return what was cleared (CT-1). Run after a move
 * or a type change has re-typed the subtree, in the same transaction, so the
 * stored marks never disagree with the types. The rows are locked before they
 * are read, and the clear is keyed on the mark that was read.
 */
export async function clearUnfitBudgetMarks(
  m: EntityManager,
  userId: string,
  rootId: string,
): Promise<ClearedCategoryValue[]> {
  const candidates = returnedRows<{
    id: string;
    name: string;
    category_type: CategoryType;
    budget_mark: BudgetMark;
  }>(
    await m.query(
      `WITH RECURSIVE sub AS (
         SELECT id, 0 AS depth FROM categories WHERE id = $2 AND user_id = $1
         UNION ALL
         SELECT c.id, sub.depth + 1 FROM categories c
           JOIN sub ON c.parent_id = sub.id
          WHERE c.user_id = $1 AND sub.depth < 64
       )
       SELECT c.id, c.name, c.category_type, c.budget_mark
         FROM categories c
        WHERE c.id IN (SELECT id FROM sub) AND c.budget_mark IS NOT NULL
        ORDER BY c.id
          FOR UPDATE OF c`,
      [userId, rootId],
    ),
  );
  const unfit = candidates.filter(
    (row) =>
      row.budget_mark != null &&
      !budgetMarkFits(row.budget_mark, row.category_type),
  );
  for (const row of unfit) {
    await m.query(
      `UPDATE categories SET budget_mark = NULL
        WHERE id = $1 AND user_id = $2 AND budget_mark = $3`,
      [row.id, userId, row.budget_mark],
    );
  }
  return unfit.map((row) => ({
    categoryId: row.id,
    name: row.name,
    field: "budgetMark",
    previous: row.budget_mark,
  }));
}
