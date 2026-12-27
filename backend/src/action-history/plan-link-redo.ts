import { EntityManager } from "typeorm";
import { lockAccountsForBalanceWrite } from "../common/db/locks";
import { lockAccountPlanMemberships } from "../accounts/account-plan-memberships";
import { movedRowsOf, redoMovedRows } from "../categories/category-moved-rows";
import { movePlanKindPayees } from "../payees/payee-plan-kinds";
import { withCurrentSplitHistory } from "../securities/security-split-undo";
import { ActionHistory } from "./entities/action-history.entity";

/**
 * The redo of a payee, category or account delete refreshes the entry's
 * snapshot of the retirement plan links the delete records
 * (docs/specs/retirement-accounts.md 6.2 and 6.4), so the next undo restores
 * what was there at redo time, not at the original delete:
 *
 * - payee: `retirementPlanKinds`, the kinds whose payee is the payee now,
 *   cleared here;
 * - category: `movedRows.retirementPlanKinds` and
 *   `movedRows.retirementPlanKindsCleared`, the kinds whose category is the
 *   category now, moved or cleared by the delete's rule decided again
 *   (`redoMovedRows`, which also moves the entry's ledger rows again);
 * - account: `retirementPlanAccounts`, the account's memberships now, with
 *   their current dates, which the delete's cascade then removes.
 *
 * A security's delete is refreshed the same way for the split history its
 * cascade removes (`splitHistory`, `withCurrentSplitHistory`).
 *
 * Without it, a link made after the undo (a kind given the restored payee, a
 * membership's dates changed) was removed by the redo's foreign key with
 * nothing recorded, and the next undo put back the original snapshot instead.
 *
 * Each runs in the redo's transaction, after the action-history lock, under
 * the row locks the delete itself takes, in its order: the payee `FOR UPDATE`;
 * the category `FOR UPDATE` and its target `FOR SHARE`, by id; the account as
 * a balance writer locks it (`lockAccountsForBalanceWrite`), then its
 * memberships `FOR UPDATE` (`lockAccountPlanMemberships`). A plan write
 * holding one of those rows `FOR KEY SHARE` has committed, and is read, or
 * waits for the redo. `lockRetirementPlans` is not taken: the redo writes plan
 * rows only as the delete does (a kind's matcher, the cascade), and the plan
 * write takes that lock before the row locks, so taking it after them here
 * could meet the plan write in a cycle.
 *
 * Returns the entry's `beforeData` with only those keys replaced, for
 * `ActionHistoryService.redo` to write with the entry's `isUndone` flag in the
 * same transaction; null when nothing changed or the row is already gone (the
 * redo then deletes nothing, and the entry keeps what it holds). This is the
 * one place a redo rewrites its entry; every other key, and every other entry
 * type, keeps the snapshot it was recorded with.
 */
export async function redoPlanLinks(
  action: ActionHistory,
  manager: EntityManager,
): Promise<Record<string, any> | null> {
  if (action.action !== "delete" || !action.entityId) return null;
  const before = action.beforeData ?? {};
  switch (action.entityType) {
    case "payee":
      return redoPayeeKinds(manager, action.userId, action.entityId, before);
    case "category": {
      const moved = await redoMovedRows(
        manager,
        action.userId,
        action.entityId,
        movedRowsOf(before),
      );
      return moved ? { ...before, movedRows: moved } : null;
    }
    case "account":
      return redoAccountMemberships(
        manager,
        action.userId,
        action.entityId,
        before,
      );
    case "security":
      return withCurrentSplitHistory(
        manager,
        action.userId,
        action.entityId,
        before,
      );
    default:
      return null;
  }
}

/** `key` set to `value`, or dropped when `value` is empty; null if unchanged. */
function withLinks(
  before: Record<string, any>,
  key: string,
  value: readonly unknown[],
): Record<string, any> | null {
  const { [key]: _old, ...rest } = before;
  if (value.length > 0) return { ...rest, [key]: value };
  return key in before ? rest : null;
}

async function redoPayeeKinds(
  m: EntityManager,
  userId: string,
  payeeId: string,
  before: Record<string, any>,
): Promise<Record<string, any> | null> {
  const locked = (await m.query(
    `SELECT id FROM payees WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [payeeId, userId],
  )) as unknown[] | undefined;
  if (!locked?.length) return null;
  const kinds = await movePlanKindPayees(m, userId, payeeId, null);
  return withLinks(before, "retirementPlanKinds", kinds);
}

async function redoAccountMemberships(
  m: EntityManager,
  userId: string,
  accountId: string,
  before: Record<string, any>,
): Promise<Record<string, any> | null> {
  await lockAccountsForBalanceWrite(m, [accountId], userId);
  const exists = (await m.query(
    `SELECT id FROM accounts WHERE id = $1 AND user_id = $2`,
    [accountId, userId],
  )) as unknown[] | undefined;
  if (!exists?.length) return null;
  const memberships = await lockAccountPlanMemberships(m, userId, accountId);
  return withLinks(before, "retirementPlanAccounts", memberships);
}
