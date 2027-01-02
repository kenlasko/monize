import {
  isCategoryPartnerRecord,
  lockRowsWithCategoryPartners,
  undoCategoryPartner,
} from "../transactions/transfer-category-partner";
import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
  LockedTransactionRow,
  lockCategoryOwnerShared,
  lockTransactionRows,
} from "../common/db/locks";
import { tr } from "../i18n/translate";
import {
  ScheduleCursorChange,
  rewindScheduleCursor,
} from "../scheduled-transactions/schedule-cursor";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { assertReconciledRowsMutable } from "../transactions/reconciled-lock.util";
import {
  LegBalanceWriter,
  removeLockedTransactionLeg,
} from "../transactions/remove-transaction-leg";
import { ActionHistory } from "./entities/action-history.entity";

/** The entity type a manual rule run is recorded under. */
export const RULE_RUN_ENTITY_TYPE = "transaction_rule_run";

interface SplitTagDelta {
  id: string;
  tagIds: string[];
  leg?: { id: string; tagIds: string[] };
}

interface RuleRunRowSnapshot {
  id: string;
  categoryId?: string | null;
  payeeId?: string | null;
  payeeName?: string | null;
  description?: string | null;
  tagIds?: string[];
  splitTagRemoves?: SplitTagDelta[];
  splitTagAdds?: SplitTagDelta[];
  isTransfer?: boolean;
  isSplit?: boolean;
  linkedTransactionId?: string | null;
  /** Present on a row a structural action converted or split. */
  structure?: {
    kind: "transfer" | "split";
    counterpartIds: string[];
    /** A split's lines the run created; absent on a transfer. */
    lineIds?: string[];
    /**
     * A settlement's claim (`docs/specs/loan-installment-settlement.md`
     * section 12.4), absent on a transfer or a plain split: the claim to
     * release, its schedule and slot, and the cursor advance to rewind.
     */
    claimId?: string;
    scheduledTransactionId?: string;
    dueDate?: string;
    cursorAdvanced?: boolean;
    cursor?: ScheduleCursorChange;
  };
}

/** A settled row of a run: its structure records the claim. */
type SettledRowSnapshot = RuleRunRowSnapshot & {
  structure: {
    claimId: string;
    scheduledTransactionId: string;
    dueDate: string;
  };
};

/** What the undo of a run moved and released, for the caller's after-commit work. */
export interface RuleRunUndoResult {
  /** The accounts whose balance a removed leg moved. */
  readonly affectedAccountIds: Set<string>;
  /** The schedules whose claim the undo released; their templates are repriced after the commit. */
  readonly settledScheduleIds: Set<string>;
}

/**
 * Redo replays the after side, and a structural run's after side is a set of
 * counterpart legs and split lines that the undo deleted: recreating them is
 * the rule's job, through a fresh run, not a replay of stored ids. So a run
 * that restructured a row is not redoable (spec section 6).
 */
export function assertRuleRunRedoable(action: ActionHistory): void {
  const rows = action.beforeData?.transactions;
  if (
    Array.isArray(rows) &&
    (rows as RuleRunRowSnapshot[]).some((row) => row.structure !== undefined)
  ) {
    throw new ConflictException({
      message: tr(
        "errors.transactionRules.runRedoStructural",
        "This run restructured transactions (transfers or splits), so it cannot be redone. Run the rule again instead",
      ),
      errorCode: "RULE_RUN_REDO_STRUCTURAL",
    });
  }
}

/**
 * Put every row of a rule run back to the snapshot in `beforeData` (undo), or
 * to the one in `afterData` (redo, which swaps the two before it gets here).
 *
 * The snapshot holds only the fields the run changed: category, payee with its
 * name, description, and the tag set. A payee the run created stays: it is
 * reference data, as when a form creates one. The rows are locked in ascending id order and checked
 * against the strict reconciled lock first (INV-RECONCILE-001: an undo alters
 * the row like the edit did), so a refusal leaves every row as it was. Every
 * write is scoped to the action's user.
 *
 * A structural row (`structure`) also had counterpart legs created in another
 * account, and for a split its lines. The legs are locked with the rows
 * (a transfer's counterpart with its row, ascending; a split's legs after the
 * parent, the order `common/db/locks.ts` requires), checked against the
 * reconciled lock with them, then each is deleted conditionally and its balance
 * contribution reversed by `removeLockedTransactionLeg` (`deletionBalanceEffect`
 * of the locked row), so a leg already gone, or relinked elsewhere, is skipped
 * and moves nothing. The split lines are deleted and the row's category and
 * structural flags come back from the snapshot.
 *
 * A settled row (`structure.claimId`) also has its occurrence claim released
 * and, when the claim advanced the schedule's cursor, the advance rewound
 * (`docs/specs/loan-installment-settlement.md` section 12.6): under the
 * schedule row lock, the undo first refuses when the schedule holds a later
 * claim the run did not write (`RULE_RUN_UNDO_LATER_SETTLEMENT`, so a
 * settlement priced on this run's principal is never left standing on a debt
 * that no longer exists), then walks the settled rows in reverse run order,
 * so a schedule the run advanced twice is put back one advance at a time.
 * Returns the accounts whose balance moved and the schedules released.
 */
export async function undoRuleRun(
  action: ActionHistory,
  manager: EntityManager,
  balances: LegBalanceWriter,
): Promise<RuleRunUndoResult> {
  const affectedAccountIds = new Set<string>();
  const settledScheduleIds = new Set<string>();
  const result: RuleRunUndoResult = { affectedAccountIds, settledScheduleIds };
  const rows = action.beforeData?.transactions;
  if (!Array.isArray(rows) || rows.length === 0) return result;
  const snapshots = rows as RuleRunRowSnapshot[];

  const counterpartIdsOf = (kind: "transfer" | "split"): string[] =>
    snapshots.flatMap((row) =>
      row.structure?.kind === kind ? row.structure.counterpartIds : [],
    );
  // A category the undo restores is written under the shared category-owner
  // lock, before every row lock (`common/db/locks.ts`).
  if (
    snapshots.some(
      (row) =>
        "categoryId" in row ||
        (row as { categoryPartner?: unknown }).categoryPartner !== undefined,
    )
  ) {
    await lockCategoryOwnerShared(manager, action.userId);
  }
  // The other sides of transfers the run's category reached are locked with
  // the rows, in the order the run took them (a partner line's split parent
  // first, the other legs ascending with the rows), before any write.
  const partners = snapshots
    .map((row) => (row as { categoryPartner?: unknown }).categoryPartner)
    .filter(isCategoryPartnerRecord);
  const locked = await lockRowsWithCategoryPartners(
    manager,
    action.userId,
    [...snapshots.map((row) => row.id), ...counterpartIdsOf("transfer")],
    partners,
  );
  const splitLegIds = [
    ...counterpartIdsOf("split"),
    ...snapshots.flatMap((row) =>
      [...(row.splitTagAdds ?? []), ...(row.splitTagRemoves ?? [])].flatMap(
        (line) => (line.leg ? [line.leg.id] : []),
      ),
    ),
  ];
  // After the parents: a split parent is locked before any of its legs.
  const lockedSplitLegs =
    splitLegIds.length > 0
      ? await lockTransactionRows(manager, splitLegIds, action.userId)
      : new Map<string, LockedTransactionRow>();
  await assertReconciledRowsMutable(manager, action.userId, [
    ...locked.values(),
    ...lockedSplitLegs.values(),
  ]);

  // Before the first write: a settlement a later one was priced on, or a row
  // whose structure is no longer the run's, refuses the whole undo.
  await assertNoLaterSettlement(manager, action.userId, snapshots);
  await assertStructureUnchanged(manager, action.userId, snapshots, locked);

  const tagRows: { transactionId: string; tagId: string }[] = [];
  const tagOwners: string[] = [];
  for (const row of snapshots) {
    // A row deleted since the run has nothing to restore.
    if (!locked.has(row.id)) continue;
    if (row.structure) {
      for (const accountId of await removeCounterparts(
        manager,
        action.userId,
        row,
        new Map([...locked, ...lockedSplitLegs]),
        balances,
      )) {
        affectedAccountIds.add(accountId);
      }
    }
    const fields: Partial<
      Pick<
        Transaction,
        | "categoryId"
        | "payeeId"
        | "payeeName"
        | "description"
        | "isTransfer"
        | "isSplit"
        | "linkedTransactionId"
      >
    > = {};
    if ("isTransfer" in row) fields.isTransfer = row.isTransfer ?? false;
    if ("isSplit" in row) fields.isSplit = row.isSplit ?? false;
    if ("linkedTransactionId" in row) {
      fields.linkedTransactionId = row.linkedTransactionId ?? null;
    }
    // category-fit-ok: the undo restores the value the run recorded
    if ("categoryId" in row) fields.categoryId = row.categoryId ?? null;
    if ("payeeId" in row) fields.payeeId = row.payeeId ?? null;
    if ("payeeName" in row) fields.payeeName = row.payeeName ?? null;
    if ("description" in row) fields.description = row.description ?? null;
    if (Object.keys(fields).length > 0) {
      await manager.update(
        Transaction,
        { id: row.id, userId: action.userId },
        fields,
      );
    }
    // The other side of a transfer the run's category reached returns to the
    // value it held (INV-CATEGORY-002).
    const partner = (row as { categoryPartner?: unknown }).categoryPartner;
    if (isCategoryPartnerRecord(partner)) {
      await undoCategoryPartner(manager, action.userId, partner);
    }
    for (const line of row.splitTagAdds ?? []) {
      if (line.leg && lockedSplitLegs.has(line.leg.id)) {
        await manager.query(
          `INSERT INTO transaction_tags (transaction_id, tag_id)
           SELECT l.id, g.id FROM transaction_splits s
           JOIN transactions l ON l.id=s.linked_transaction_id AND l.user_id=$1
           JOIN tags g ON g.user_id=$1 AND g.id=ANY($5::uuid[])
           WHERE s.transaction_id=$2 AND s.id=$3 AND l.id=$4 ON CONFLICT DO NOTHING`,
          [action.userId, row.id, line.id, line.leg.id, line.leg.tagIds],
        );
      }
      if (!line.tagIds.length) continue;
      await manager.query(
        `INSERT INTO transaction_split_tags (transaction_split_id, tag_id)
         SELECT s.id, g.id FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id AND t.user_id = $1
         JOIN tags g ON g.user_id = $1 AND g.id = ANY($4::uuid[])
         WHERE t.id = $2 AND s.id = $3 ON CONFLICT DO NOTHING`,
        [action.userId, row.id, line.id, line.tagIds],
      );
    }
    for (const line of row.splitTagRemoves ?? []) {
      if (line.leg && lockedSplitLegs.has(line.leg.id)) {
        await manager.query(
          `DELETE FROM transaction_tags tt USING transaction_splits s, transactions l
           WHERE tt.transaction_id=l.id AND l.user_id=$1 AND l.id=s.linked_transaction_id
             AND s.transaction_id=$2 AND s.id=$3 AND l.id=$4 AND tt.tag_id=ANY($5::uuid[])`,
          [action.userId, row.id, line.id, line.leg.id, line.leg.tagIds],
        );
      }
      if (!line.tagIds.length) continue;
      await manager.query(
        `DELETE FROM transaction_split_tags st USING transaction_splits s, transactions t
         WHERE st.transaction_split_id=s.id AND s.transaction_id=t.id AND t.user_id=$1
           AND t.id=$2 AND s.id=$3 AND st.tag_id=ANY($4::uuid[])`,
        [action.userId, row.id, line.id, line.tagIds],
      );
    }
    if (Array.isArray(row.tagIds)) {
      tagOwners.push(row.id);
      for (const tagId of row.tagIds) {
        tagRows.push({ transactionId: row.id, tagId });
      }
    }
  }

  for (const scheduleId of await releaseSettlementClaims(
    manager,
    action.userId,
    snapshots,
    locked,
  )) {
    settledScheduleIds.add(scheduleId);
  }

  if (tagOwners.length === 0) return result;
  // Two statements for the whole run: replace the tag set of every row that
  // recorded one. A tag deleted since is skipped by the join.
  await manager.query(
    `DELETE FROM transaction_tags tt
      USING transactions t
      WHERE tt.transaction_id = t.id
        AND t.user_id = $1
        AND t.id = ANY($2::uuid[])`,
    [action.userId, tagOwners],
  );
  if (tagRows.length > 0) {
    await manager.query(
      `INSERT INTO transaction_tags (transaction_id, tag_id)
       SELECT p.transaction_id, p.tag_id
         FROM unnest($2::uuid[], $3::uuid[]) AS p(transaction_id, tag_id)
         JOIN transactions t ON t.id = p.transaction_id AND t.user_id = $1
         JOIN tags g ON g.id = p.tag_id AND g.user_id = $1
       ON CONFLICT DO NOTHING`,
      [
        action.userId,
        tagRows.map((row) => row.transactionId),
        tagRows.map((row) => row.tagId),
      ],
    );
  }
  return result;
}

/** The settled rows of a run, in run order: those whose structure records a claim. */
function settledRows(
  snapshots: readonly RuleRunRowSnapshot[],
): SettledRowSnapshot[] {
  return snapshots.filter(
    (row): row is SettledRowSnapshot =>
      row.structure?.claimId !== undefined &&
      row.structure.scheduledTransactionId !== undefined &&
      row.structure.dueDate !== undefined,
  );
}

/**
 * Refuse the undo, before any write, when a schedule this run settled on
 * holds a claim on a slot later than any slot the run claimed on it (so later
 * than the earliest), whoever wrote that claim (a later rule run, a bill
 * post): it was priced on a debt that included this run's principal, and
 * removing the principal underneath would leave its interest priced on a debt
 * that never existed (`docs/specs/loan-installment-settlement.md` section
 * 4.1). A foreign claim between two of the run's slots is the same harm: a
 * run that settled January and March, then a February settled by a later
 * create, is priced on January's principal. The schedule rows are locked
 * first (`FOR UPDATE`, ascending, after the transaction rows: the order the
 * run and `post()` take), so the claims read are the ones the release acts
 * on. A claim the run wrote itself is never "later".
 */
async function assertNoLaterSettlement(
  manager: EntityManager,
  userId: string,
  snapshots: readonly RuleRunRowSnapshot[],
): Promise<void> {
  const settled = settledRows(snapshots);
  if (settled.length === 0) return;
  const earliestBySchedule = new Map<string, string>();
  const runClaimIds = new Set<string>();
  for (const row of settled) {
    runClaimIds.add(row.structure.claimId);
    const earliest = earliestBySchedule.get(
      row.structure.scheduledTransactionId,
    );
    if (earliest === undefined || row.structure.dueDate < earliest) {
      earliestBySchedule.set(
        row.structure.scheduledTransactionId,
        row.structure.dueDate,
      );
    }
  }
  const scheduleIds = [...earliestBySchedule.keys()].sort();
  await manager.query(
    `SELECT id FROM scheduled_transactions
      WHERE id = ANY($1::uuid[]) AND user_id = $2
      ORDER BY id FOR UPDATE`,
    [scheduleIds, userId],
  );
  const claims: {
    id: string;
    scheduled_transaction_id: string;
    original_due_date: string;
  }[] = await manager.query(
    `SELECT stp.id, stp.scheduled_transaction_id,
            TO_CHAR(stp.original_due_date, 'YYYY-MM-DD') AS original_due_date
       FROM scheduled_transaction_postings stp
       JOIN scheduled_transactions s
         ON s.id = stp.scheduled_transaction_id AND s.user_id = $2
      WHERE stp.scheduled_transaction_id = ANY($1::uuid[])`,
    [scheduleIds, userId],
  );
  for (const claim of claims) {
    if (runClaimIds.has(claim.id)) continue;
    const earliest = earliestBySchedule.get(claim.scheduled_transaction_id);
    if (earliest !== undefined && claim.original_due_date > earliest) {
      throw new ConflictException({
        message: tr(
          "errors.transactionRules.runUndoLaterSettlement",
          "A later installment of this loan was settled after this run, so the run cannot be undone. Undo the later settlement first",
        ),
        errorCode: "RULE_RUN_UNDO_LATER_SETTLEMENT",
        scheduledTransactionId: claim.scheduled_transaction_id,
        dueDate: claim.original_due_date,
      });
    }
  }
}

/**
 * Release the claims the run wrote and rewind the cursor advances it
 * recorded, over the settled rows in reverse run order (a schedule advanced
 * X to Y then Y to Z goes back Z to Y, then Y to X; each rewind is
 * conditional on the cursor still standing where that advance left it). A
 * claim already gone (its transaction deleted, which cascades) is skipped,
 * not a change; a row deleted since the run has nothing to release. Returns
 * the schedules a claim was released on.
 */
async function releaseSettlementClaims(
  manager: EntityManager,
  userId: string,
  snapshots: readonly RuleRunRowSnapshot[],
  locked: ReadonlyMap<string, LockedTransactionRow>,
): Promise<string[]> {
  const released: string[] = [];
  for (const row of settledRows(snapshots).reverse()) {
    if (!locked.has(row.id)) continue;
    const { claimId, scheduledTransactionId, cursorAdvanced, cursor } =
      row.structure;
    await manager.query(
      `DELETE FROM scheduled_transaction_postings stp
        USING scheduled_transactions s
        WHERE stp.id = $1
          AND stp.scheduled_transaction_id = s.id
          AND s.user_id = $2`,
      [claimId, userId],
    );
    if (cursorAdvanced === true && cursor !== undefined) {
      await rewindScheduleCursor(
        manager,
        scheduledTransactionId,
        userId,
        cursor,
      );
    }
    released.push(scheduledTransactionId);
  }
  return released;
}

/**
 * Refuse the undo when a structural row now carries structure the run did not
 * write (spec section 6). The undo deletes the row's split lines and the legs
 * it recorded; a line a person added or replaced since (`PUT /splits` records
 * no history) has its own counterpart leg, which that delete would orphan with
 * its balance, and a transfer relinked to another leg is no longer the run's
 * to unpick. Something the run wrote that is GONE is fine (nothing is left to
 * orphan, and the removal is skipped as before); something present that the
 * run did not write is not. Runs after the row locks, before any write.
 */
async function assertStructureUnchanged(
  manager: EntityManager,
  userId: string,
  snapshots: readonly RuleRunRowSnapshot[],
  locked: ReadonlyMap<string, LockedTransactionRow>,
): Promise<void> {
  const splitIds = snapshots
    .filter((row) => row.structure?.kind === "split" && locked.has(row.id))
    .map((row) => row.id);
  const lines: {
    id: string;
    transaction_id: string;
    linked_transaction_id: string | null;
  }[] =
    splitIds.length === 0
      ? []
      : await manager.query(
          `SELECT s.id, s.transaction_id, s.linked_transaction_id
             FROM transaction_splits s
             JOIN transactions t ON t.id = s.transaction_id AND t.user_id = $1
            WHERE s.transaction_id = ANY($2::uuid[])`,
          [userId, splitIds],
        );
  for (const row of snapshots) {
    const structure = row.structure;
    const current = locked.get(row.id);
    if (!structure || !current) continue;
    const recordedLegs = new Set(structure.counterpartIds);
    let changed: boolean;
    if (structure.kind === "transfer") {
      const link = current.linkedTransactionId ?? null;
      changed = link !== null && !recordedLegs.has(link);
    } else {
      const recordedLines =
        structure.lineIds === undefined ? null : new Set(structure.lineIds);
      changed = lines
        .filter((line) => line.transaction_id === row.id)
        .some(
          (line) =>
            (recordedLines !== null && !recordedLines.has(line.id)) ||
            (line.linked_transaction_id !== null &&
              !recordedLegs.has(line.linked_transaction_id)),
        );
    }
    if (changed) {
      throw new ConflictException({
        message: tr(
          "errors.transactionRules.runUndoStructureChanged",
          "A transaction this run restructured has been changed since (its split lines or its transfer), so the run cannot be undone safely. Restore it by hand",
        ),
        errorCode: "RULE_RUN_UNDO_STRUCTURE_CHANGED",
        transactionId: row.id,
      });
    }
  }
}

/**
 * Delete the counterpart legs a structural row created, reversing each one's
 * balance contribution, and for a split the split lines. A leg that is gone or
 * no longer linked to this row is left alone (it is not this run's to remove).
 * Returns the accounts whose balance moved.
 */
async function removeCounterparts(
  manager: EntityManager,
  userId: string,
  row: RuleRunRowSnapshot,
  lockedLegs: ReadonlyMap<string, LockedTransactionRow>,
  balances: LegBalanceWriter,
): Promise<string[]> {
  const moved: string[] = [];
  for (const legId of row.structure?.counterpartIds ?? []) {
    const leg = lockedLegs.get(legId);
    if (!leg || leg.linkedTransactionId !== row.id) continue;
    if (await removeLockedTransactionLeg(manager, leg, userId, balances)) {
      moved.push(leg.accountId);
    }
  }
  if (row.structure?.kind === "split") {
    await manager.delete(TransactionSplit, { transactionId: row.id });
  }
  return moved;
}
