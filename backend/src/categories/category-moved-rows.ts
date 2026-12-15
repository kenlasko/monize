import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { NotFoundException } from "@nestjs/common";
import { returnedRows } from "../common/db/query-result";
import { moveInvestmentCategories } from "../securities/investment-charge-lines";

/**
 * The rows a delete with `reassignTo` moved, kept in the delete's history entry
 * so its undo can move them back and its redo can move them again.
 *
 * An entry over `MAX_JSONB_SIZE_BYTES` is not recorded at all: no undo is better
 * than an undo that restores a category and leaves its rows elsewhere.
 */
export interface MovedCategoryRows {
  /** The category the rows moved to; null is uncategorized. */
  to: string | null;
  transactions: string[];
  transactionSplits: string[];
  scheduled: string[];
  scheduledSplits: string[];
  overrides: string[];
  overrideSplits: { id: string; before: unknown; after: unknown }[];
  /**
   * Investment charge lines and distributions whose category moved
   * (`docs/specs/investment-charges.md` section 8). Absent from an entry
   * recorded before a delete moved them.
   */
  investmentCharges?: string[];
  investmentIncome?: string[];
  /**
   * Retirement plan kinds whose category matcher moved to `to`: to the
   * target when it took them (`targetTakesPlanKinds`), or cleared (null) by
   * a plain delete or `uncategorized` (`docs/specs/retirement-accounts.md`
   * 6.4). Absent from an entry recorded before a delete moved them.
   */
  retirementPlanKinds?: string[];
  /**
   * Retirement plan kinds a delete with a reassign target cleared instead of
   * moving, because the target had rows or descendants of its own and moving
   * the kind would have widened what it counts (`targetTakesPlanKinds`).
   * Their undo puts them back from null, not from `to`. Absent from an entry
   * recorded before a reassign could clear one.
   */
  retirementPlanKindsCleared?: string[];
}

export function hasMovedRows(moved: MovedCategoryRows): boolean {
  return (
    moved.transactions.length +
      moved.transactionSplits.length +
      moved.scheduled.length +
      moved.scheduledSplits.length +
      moved.overrides.length +
      moved.overrideSplits.length +
      (moved.investmentCharges?.length ?? 0) +
      (moved.investmentIncome?.length ?? 0) +
      (moved.retirementPlanKinds?.length ?? 0) +
      (moved.retirementPlanKindsCleared?.length ?? 0) >
    0
  );
}

/** The `movedRows` of a category delete's snapshot, when it carries one. */
export function movedRowsOf(
  snapshot: Record<string, any> | null | undefined,
): MovedCategoryRows | null {
  const moved = snapshot?.movedRows;
  return moved && typeof moved === "object" ? moved : null;
}

/**
 * Move the listed rows from category `from` to `to`, only where they still
 * point at `from` (a compare-and-set per row: a row changed since is left
 * alone). `IS NOT DISTINCT FROM` makes null (uncategorized) match null.
 * A row whose target was deleted since reads NULL, not the target's id, so it
 * is not pulled back: a later delete changed it.
 * `reverse` swaps the override JSON: undo writes `before` where it still reads
 * `after`; redo writes `after` where it still reads `before`.
 * Retirement plan kinds are not moved here: an undo restores the listed ones
 * (`restorePlanKindCategories`) and a redo decides again for the kinds on the
 * category now (`redoMovedRows`).
 */
export async function moveListedRows(
  m: EntityManager,
  userId: string,
  moved: MovedCategoryRows,
  from: string | null,
  to: string | null,
  reverse: boolean,
): Promise<void> {
  const move = async (table: string, ids: string[], scope: string) => {
    if (ids.length === 0) return;
    // `table` and `scope` are literals below, never request values.
    await m.query(
      `UPDATE ${table} x SET category_id = $1${
        table === "transactions" || table === "scheduled_transactions"
          ? ", updated_at = CURRENT_TIMESTAMP"
          : ""
      }
        WHERE x.id = ANY($3::uuid[]) AND x.category_id IS NOT DISTINCT FROM $4::uuid
          AND ${scope}`,
      [to, userId, ids, from],
    );
  };
  await move("transactions", moved.transactions, "x.user_id = $2");
  await move(
    "transaction_splits",
    moved.transactionSplits,
    "EXISTS (SELECT 1 FROM transactions t WHERE t.id = x.transaction_id AND t.user_id = $2)",
  );
  await move("scheduled_transactions", moved.scheduled, "x.user_id = $2");
  await move(
    "scheduled_transaction_splits",
    moved.scheduledSplits,
    "EXISTS (SELECT 1 FROM scheduled_transactions t WHERE t.id = x.scheduled_transaction_id AND t.user_id = $2)",
  );
  await move(
    "scheduled_transaction_overrides",
    moved.overrides,
    "EXISTS (SELECT 1 FROM scheduled_transactions t WHERE t.id = x.scheduled_transaction_id AND t.user_id = $2)",
  );
  await moveInvestmentCategories(m, userId, from, to, {
    charges: moved.investmentCharges ?? [],
    income: moved.investmentIncome ?? [],
  });
  if (moved.overrideSplits.length > 0) {
    const rows = moved.overrideSplits.map((r) =>
      reverse
        ? { id: r.id, set: r.before, expect: r.after }
        : { id: r.id, set: r.after, expect: r.before },
    );
    // jsonb equality: key order and whitespace do not matter.
    await m.query(
      `UPDATE scheduled_transaction_overrides o SET splits = r.set
         FROM jsonb_to_recordset($1::jsonb) AS r(id uuid, "set" jsonb, expect jsonb),
              scheduled_transactions t
        WHERE o.id = r.id AND o.splits = r.expect
          AND t.id = o.scheduled_transaction_id AND t.user_id = $2`,
      [JSON.stringify(rows), userId],
    );
  }
}

/**
 * Move retirement plan kinds' category matcher from `from` to `to` (null
 * clears it), returning the ids moved. With `ids`, only those kinds and only
 * where they still read `from` (the compare-and-set an undo or redo needs);
 * without, every kind of the owner on `from` (the delete itself).
 */
export async function moveRetirementPlanKinds(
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
    `UPDATE retirement_plan_kinds SET category_id = $1
      WHERE user_id = $2 AND category_id IS NOT DISTINCT FROM $3::uuid
        ${ids !== undefined ? "AND id = ANY($4::uuid[])" : ""}
      RETURNING id`,
    params,
  );
  return returnedRows<{ id: string }>(result).map((row) => row.id);
}

/** A delete's moved rows with nothing in them yet, moving to `to`. */
export function noMovedRows(to: string | null): MovedCategoryRows {
  return {
    to,
    transactions: [],
    transactionSplits: [],
    scheduled: [],
    scheduledSplits: [],
    overrides: [],
    overrideSplits: [],
  };
}

/**
 * Whether a delete with a reassign target may move a retirement plan kind's
 * category matcher onto the target (docs/specs/retirement-accounts.md 6.4).
 * A matcher counts its category and every descendant, so the kind moves only
 * when, before the delete's rows move, the target has no subcategory but the
 * category being deleted and no row of its own: then the kind counts exactly
 * the rows that moved. Otherwise moving it would widen what it counts, and
 * the delete clears it instead.
 *
 * "Of its own" is every `transactions` row and `transaction_splits` line whose
 * category is the target: the two row kinds a kind's matcher reads (spec
 * decision 8; a transfer leg is a `transactions` row). VOID rows and rows in
 * accounts outside every plan are counted too: the status and the plan's
 * accounts are filters applied when the kind is read, so an un-voided row, or
 * one whose account joins the plan, would be counted from then on. Scheduled
 * rows are not: a matcher never reads one, and the row it posts is a new row
 * on the category, as any row entered later is.
 *
 * Read in the delete's transaction under the row locks it holds (the deleted
 * category FOR UPDATE, the target FOR SHARE) and before its rows move.
 */
export async function targetTakesPlanKinds(
  m: EntityManager,
  userId: string,
  targetId: string,
  deletedId: string,
): Promise<boolean> {
  const result = await m.query(
    `SELECT NOT EXISTS (
              SELECT 1 FROM categories c
               WHERE c.user_id = $1 AND c.parent_id = $2 AND c.id <> $3)
        AND NOT EXISTS (
              SELECT 1 FROM transactions t
               WHERE t.user_id = $1 AND t.category_id = $2)
        AND NOT EXISTS (
              SELECT 1 FROM transaction_splits s
                JOIN transactions t ON t.id = s.transaction_id
               WHERE t.user_id = $1 AND s.category_id = $2) AS "takes"`,
    [userId, targetId, deletedId],
  );
  return returnedRows<{ takes: boolean }>(result)[0]?.takes === true;
}

/**
 * Move or clear the retirement plan kinds on a category being deleted, and
 * say which, for the delete's entry: onto `target` when it takes them
 * (`targetTakesPlanKinds`), otherwise cleared. A plain delete or
 * `uncategorized` (`target` null) lists its cleared kinds as
 * `retirementPlanKinds`, `to` being null; a reassign that clears lists them as
 * `retirementPlanKindsCleared`.
 */
export async function moveDeletedCategoryPlanKinds(
  m: EntityManager,
  userId: string,
  categoryId: string,
  target: string | null,
  targetTakes: boolean,
): Promise<
  Required<
    Pick<
      MovedCategoryRows,
      "retirementPlanKinds" | "retirementPlanKindsCleared"
    >
  >
> {
  if (target !== null && targetTakes) {
    return {
      retirementPlanKinds: await moveRetirementPlanKinds(
        m,
        userId,
        categoryId,
        target,
      ),
      retirementPlanKindsCleared: [],
    };
  }
  const cleared = await moveRetirementPlanKinds(m, userId, categoryId, null);
  return target === null
    ? { retirementPlanKinds: cleared, retirementPlanKindsCleared: [] }
    : { retirementPlanKinds: [], retirementPlanKindsCleared: cleared };
}

/**
 * Undo of a category delete: put each retirement plan kind it moved or
 * cleared back on the restored category, only where the kind still reads what
 * the delete wrote (`to` for a moved kind, null for a cleared one), so a kind
 * changed or deleted since is left alone.
 */
export async function restorePlanKindCategories(
  m: EntityManager,
  userId: string,
  moved: MovedCategoryRows,
  categoryId: string,
): Promise<void> {
  await moveRetirementPlanKinds(
    m,
    userId,
    moved.to,
    categoryId,
    moved.retirementPlanKinds ?? [],
  );
  await moveRetirementPlanKinds(
    m,
    userId,
    null,
    categoryId,
    moved.retirementPlanKindsCleared ?? [],
  );
}

/**
 * Redo of a category delete, before its reference check: lock the category
 * and its target in id order (as `CategoriesService.remove` does), refuse if
 * the target is gone, then move the same ledger rows to it again so the
 * reference check finds nothing and the delete matches the original.
 *
 * Retirement plan kinds are not replayed from the entry. The kinds on the
 * category now, a kind linked to it after the undo included, are moved or
 * cleared by the rule the delete applies (`targetTakesPlanKinds`, decided
 * again now, before the rows move), and the result is returned for the caller
 * to write into the entry: the next undo restores what this redo changed, and
 * the delete's ON DELETE SET NULL clears nothing unrecorded. An entry with no
 * `movedRows` (a delete that moved and cleared nothing, its target, if any,
 * unrecorded) clears them, as a plain delete does, which never widens a kind.
 *
 * Returns the entry's `movedRows` as this redo left them, or null when there
 * is nothing to record: the category is already gone, or the entry had none
 * and no kind names the category.
 */
export async function redoMovedRows(
  m: EntityManager,
  userId: string,
  categoryId: string,
  moved: MovedCategoryRows | null,
): Promise<MovedCategoryRows | null> {
  const lock = (id: string, mode: "UPDATE" | "SHARE") =>
    m.query(
      `SELECT id FROM categories WHERE id = $1 AND user_id = $2 FOR ${mode}`,
      [id, userId],
    );
  const target = moved?.to ?? null;
  let targetRows: unknown[] | null = null;
  if (target && target < categoryId) {
    targetRows = await lock(target, "SHARE");
  }
  const own = await lock(categoryId, "UPDATE");
  if (target && targetRows === null) {
    targetRows = await lock(target, "SHARE");
  }
  if (target && !targetRows?.length) {
    throw new NotFoundException(
      tr(
        "errors.actionHistory.redoDeleteTargetGone",
        "Cannot redo this delete: the category its rows moved to no longer exists.",
      ),
    );
  }
  if (!own?.length) return null;
  const takes =
    target !== null &&
    (await targetTakesPlanKinds(m, userId, target, categoryId));
  if (moved) {
    await moveListedRows(m, userId, moved, categoryId, target, false);
  }
  const kinds = await moveDeletedCategoryPlanKinds(
    m,
    userId,
    categoryId,
    target,
    takes,
  );
  const refreshed: MovedCategoryRows = {
    ...(moved ?? noMovedRows(null)),
    ...kinds,
  };
  return moved || hasMovedRows(refreshed) ? refreshed : null;
}
