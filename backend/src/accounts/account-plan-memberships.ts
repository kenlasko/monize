import { EntityManager } from "typeorm";
import { lockRetirementPlans } from "../common/db/locks";

/**
 * An account's retirement plan memberships across an account delete and its
 * undo (docs/specs/retirement-accounts.md 6.2). `retirement_plan_accounts`
 * rows go with the account (ON DELETE CASCADE, `part` in
 * `account-references.ts`), so the delete records them in its history
 * snapshot (`retirementPlanAccounts`) and the undo puts them back.
 */

/** One `retirement_plan_accounts` row as a delete's snapshot records it. */
export interface PlanMembership {
  id: string;
  planId: string;
  validFrom: string | null;
  validTo: string | null;
}

/**
 * The account's memberships, locked `FOR UPDATE` as the cascade that follows
 * would lock them, so a plan write that removed one and has not committed is
 * waited for and the removed row is not recorded. Called after the account row
 * is locked: a plan write adding the account holds it `FOR KEY SHARE`
 * (`resolvePlanAccounts`), so it committed before that lock (and is read
 * here) or waits for the delete and answers 404.
 */
export async function lockAccountPlanMemberships(
  m: EntityManager,
  userId: string,
  accountId: string,
): Promise<PlanMembership[]> {
  const rows: Array<{
    id: string;
    planId: string;
    validFrom: string | null;
    validTo: string | null;
  }> = await m.query(
    `SELECT id, plan_id AS "planId",
            TO_CHAR(valid_from, 'YYYY-MM-DD') AS "validFrom",
            TO_CHAR(valid_to, 'YYYY-MM-DD') AS "validTo"
       FROM retirement_plan_accounts
      WHERE user_id = $1 AND account_id = $2
      ORDER BY id
      FOR UPDATE`,
    [userId, accountId],
  );
  return rows.map((row) => ({
    id: row.id,
    planId: row.planId,
    validFrom: row.validFrom,
    validTo: row.validTo,
  }));
}

/**
 * The memberships a delete's snapshot records; empty for a snapshot recorded
 * before deletes recorded them, or an account in no plan.
 */
export function planMembershipsOf(
  snapshot: Record<string, unknown> | null | undefined,
): PlanMembership[] {
  const rows = snapshot?.retirementPlanAccounts;
  if (!Array.isArray(rows)) return [];
  const isDate = (v: unknown): v is string | null =>
    v === null || typeof v === "string";
  return rows.filter(
    (row): row is PlanMembership =>
      typeof row?.id === "string" &&
      typeof row?.planId === "string" &&
      isDate(row?.validFrom) &&
      isDate(row?.validTo),
  );
}

/**
 * Re-insert a restored account's memberships, with their ids, in the plans
 * that still exist (a plan deleted since took its rows with it). Under the
 * owner's retirement plan lock (`lockRetirementPlans`), taken here before the
 * first plan row is written, so no plan write runs between the plan's
 * existence check and the insert (RA-2's lock discipline). No overlap check:
 * the account id did not exist while it was deleted, so no stored row can
 * name it, and these rows did not overlap each other when they were stored.
 */
export async function restoreAccountPlanMemberships(
  m: EntityManager,
  userId: string,
  accountId: string,
  rows: readonly PlanMembership[],
): Promise<void> {
  if (rows.length === 0) return;
  await lockRetirementPlans(m, userId);
  await m.query(
    `INSERT INTO retirement_plan_accounts (id, user_id, plan_id, account_id, valid_from, valid_to)
     SELECT r.id, $1, r.plan_id, $2, r.valid_from, r.valid_to
       FROM unnest($3::uuid[], $4::uuid[], $5::date[], $6::date[])
            AS r(id, plan_id, valid_from, valid_to)
      WHERE EXISTS (
        SELECT 1 FROM retirement_plans p WHERE p.id = r.plan_id AND p.user_id = $1
      )`,
    [
      userId,
      accountId,
      rows.map((row) => row.id),
      rows.map((row) => row.planId),
      rows.map((row) => row.validFrom),
      rows.map((row) => row.validTo),
    ],
  );
}
