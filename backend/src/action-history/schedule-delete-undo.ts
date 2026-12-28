import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import {
  RemovedScheduleSnapshot,
  restoreRemovedSchedule,
  snapshotDeletedSchedule,
} from "../scheduled-transactions/scheduled-posting-history";
import { ActionHistory } from "./entities/action-history.entity";

function removedScheduleOf(
  action: ActionHistory,
): RemovedScheduleSnapshot | undefined {
  return action.beforeData?.removedSchedule as
    RemovedScheduleSnapshot | undefined;
}

function referenceGone(): ConflictException {
  return new ConflictException({
    message: tr(
      "errors.actionHistory.scheduleDeleteUndoReferenceGone",
      "Something this scheduled transaction used (an account, a security or a currency) has been deleted since, so it cannot be restored. Create it again instead",
    ),
    errorCode: "SCHEDULE_DELETE_UNDO_REFERENCE_GONE",
  });
}

/**
 * Undo a schedule's delete, in the undo's transaction: the schedule with
 * everything its delete cascaded away or unlinked, as the undo of a posting
 * restores a one-time bill (`restoreRemovedSchedule`).
 *
 * Returns false, writing nothing, for an entry recorded before the delete kept
 * those rows: the caller re-inserts the schedule's own row, all it holds.
 */
export async function undoScheduleDelete(
  action: ActionHistory,
  manager: EntityManager,
): Promise<boolean> {
  const removed = removedScheduleOf(action);
  if (action.action !== "delete" || !removed) return false;
  await restoreRemovedSchedule(manager, action.userId, removed, referenceGone);
  return true;
}

/**
 * The entry's `beforeData` for a schedule delete about to be redone, holding
 * the rows as they stand now: editing one occurrence records no history, so
 * the redo can take an override the first delete never saw. Null for any other
 * entry, and for a schedule that is already gone.
 */
export async function redoneScheduleDelete(
  action: ActionHistory,
  manager: EntityManager,
): Promise<Record<string, unknown> | null> {
  if (
    action.entityType !== "scheduled_transaction" ||
    action.action !== "delete" ||
    !action.entityId
  ) {
    return null;
  }
  const [held] = await manager.query(
    `SELECT id FROM scheduled_transactions
      WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [action.entityId, action.userId],
  );
  if (!held) return null;
  return {
    ...action.beforeData,
    removedSchedule: await snapshotDeletedSchedule(manager, action.entityId),
  };
}
