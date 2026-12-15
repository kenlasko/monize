import { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";

/**
 * Move retirement plan kinds' payee matcher from `from` to `to` (null clears
 * it), returning the ids moved (docs/specs/retirement-accounts.md 6.4). With
 * `ids`, only those kinds and only where they still read `from` (the
 * compare-and-set an undo or redo needs); without, every kind of the owner on
 * `from` (the delete itself). The payee counterpart of
 * `moveRetirementPlanKinds` (`categories/category-moved-rows.ts`).
 */
export async function movePlanKindPayees(
  m: EntityManager,
  userId: string,
  from: string | null,
  to: string | null,
  ids?: readonly string[],
): Promise<string[]> {
  if (ids !== undefined && ids.length === 0) return [];
  const params: unknown[] = [to, userId, from];
  if (ids !== undefined) params.push([...ids]);
  const result = await m.query(
    `UPDATE retirement_plan_kinds SET payee_id = $1
      WHERE user_id = $2 AND payee_id IS NOT DISTINCT FROM $3::uuid
        ${ids !== undefined ? "AND id = ANY($4::uuid[])" : ""}
      RETURNING id`,
    params,
  );
  return returnedRows<{ id: string }>(result).map((row) => row.id);
}

/**
 * The kinds a payee delete cleared, as its history snapshot records them
 * (`retirementPlanKinds`); empty for a snapshot recorded before a delete
 * cleared them itself, or one that cleared none.
 */
export function clearedPlanKindsOf(
  snapshot: Record<string, unknown> | null | undefined,
): string[] {
  const ids = snapshot?.retirementPlanKinds;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string")
    : [];
}
