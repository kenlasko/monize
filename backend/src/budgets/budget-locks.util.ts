import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";

/**
 * Locks every budget of a person and returns their ids. First in the
 * recalculation of closed periods and in a whole-account wipe, before either
 * touches a period: in the other order the two deadlock.
 *
 * `NO KEY`, because a period close inserts the next period while it holds the
 * open one, and the insert's foreign-key check must not wait for this lock.
 */
export async function lockOwnedBudgets(
  manager: EntityManager,
  userId: string,
): Promise<string[]> {
  return returnedRows<{ id: string }>(
    await manager.query(
      "SELECT id FROM budgets WHERE user_id = $1 ORDER BY id FOR NO KEY UPDATE",
      [userId],
    ),
  ).map((row) => row.id);
}
