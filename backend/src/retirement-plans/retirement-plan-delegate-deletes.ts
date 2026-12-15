import { ForbiddenException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";

/**
 * A column of `retirement_plan_kinds` naming a row a delegate may otherwise
 * delete: a tax form, a tax form line, a category or a payee.
 */
export type PlanKindReferenceColumn =
  "tax_form_id" | "tax_form_line_id" | "category_id" | "payee_id";

/**
 * A delegate's delete of something the owner's retirement plans use
 * (docs/specs/retirement-accounts.md decision 13 and section 6.4). Plans are
 * owner-only, so the message says only that the owner's plans use it, never
 * which plans or how many kinds.
 */
export function delegateDeleteUsedByRetirementPlans(): ForbiddenException {
  return new ForbiddenException(
    tr(
      "errors.retirementPlans.delegateDeleteInUse",
      "The owner's retirement plans use this, so only the owner can delete it",
    ),
  );
}

/** The owner's retirement plan contribution kinds naming `id` in `column`. */
export async function countPlanKindsNaming(
  m: EntityManager,
  userId: string,
  column: PlanKindReferenceColumn,
  id: string,
): Promise<number> {
  const [row] =
    ((await m.query(
      `SELECT COUNT(*)::int AS count FROM retirement_plan_kinds
        WHERE user_id = $1 AND ${column} = $2`,
      [userId, id],
    )) as { count: number }[] | undefined) ?? [];
  return Number(row?.count ?? 0);
}

/**
 * Refuse a delegate's delete of a category or payee while any retirement plan
 * kind names it. Called inside the delete's own transaction, after it has
 * locked the row (`FOR UPDATE`) and before its first write: a plan write
 * naming the row holds `FOR KEY SHARE` on it until its commit, so a kind added
 * concurrently is either counted here or waits for the delete and then fails
 * its foreign key. A no-op for the owner, whose delete clears or moves the
 * kind and records it for undo.
 */
export async function refuseDelegateDeleteOfPlanReference(
  m: EntityManager,
  userId: string,
  column: PlanKindReferenceColumn,
  id: string,
  byDelegate: boolean,
): Promise<void> {
  if (!byDelegate) return;
  if ((await countPlanKindsNaming(m, userId, column, id)) > 0) {
    throw delegateDeleteUsedByRetirementPlans();
  }
}
